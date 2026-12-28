-- =====================================================================================
-- 280 · Transferência de dinheiro entre caixas (ADR-688)
-- cash_transfers: quem envia registra; o dinheiro só muda de gaveta quando o outro operador confirma que recebeu.
-- cash_movements.transfer_id: a sangria (origem) e o suprimento (destino) gerados pela confirmação.
-- =====================================================================================
CREATE TABLE cash_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  from_session_id uuid NOT NULL,
  to_session_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  note text NOT NULL CHECK (length(note) BETWEEN 5 AND 200),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','recebida','recusada','cancelada')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_by text,
  resolved_at timestamptz,
  resolution_note text,
  UNIQUE (tenant_id, id),
  CHECK (from_session_id <> to_session_id),
  CHECK ((status = 'pendente') = (resolved_at IS NULL) AND (resolved_at IS NULL) = (resolved_by IS NULL)),
  CHECK (status NOT IN ('recusada','cancelada') OR resolution_note IS NOT NULL),
  FOREIGN KEY (tenant_id, from_session_id) REFERENCES cash_sessions(tenant_id, id),
  FOREIGN KEY (tenant_id, to_session_id) REFERENCES cash_sessions(tenant_id, id)
);
CREATE INDEX cash_transfers_from_idx ON cash_transfers (tenant_id, from_session_id);
CREATE INDEX cash_transfers_to_idx ON cash_transfers (tenant_id, to_session_id);

ALTER TABLE cash_movements ADD COLUMN transfer_id uuid;
ALTER TABLE cash_movements
  ADD CONSTRAINT cash_movements_transfer_fk FOREIGN KEY (tenant_id, transfer_id) REFERENCES cash_transfers(tenant_id, id),
  ADD CONSTRAINT cm_transferencia CHECK (transfer_id IS NULL OR kind IN ('sangria','suprimento'));
CREATE UNIQUE INDEX cash_movements_transfer_uq ON cash_movements (tenant_id, transfer_id, kind) WHERE transfer_id IS NOT NULL;

ALTER TABLE cash_transfers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cash_transfers USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT, UPDATE ON cash_transfers TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON cash_transfers FROM %I', r); END IF;
  END LOOP;
END $$;
