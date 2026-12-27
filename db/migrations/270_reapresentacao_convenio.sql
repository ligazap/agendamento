-- =====================================================================================
-- 270 · Reapresentação de conta de convênio glosada (ADR-659)
-- Quando a operadora mantém a glosa (total ou parcial) no recurso (claim_denials 'mantida'/'parcial', ADR-014), o
-- faturamento pode reapresentar o valor glosado num novo lote TISS, dentro do prazo do contrato. Esta é uma camada de
-- acompanhamento: registra a reapresentação (valor, prazo, histórico) e, quando o valor sai num novo lote, guarda o
-- número do lote. Não mexe nos tiss_batch_items — o lote em si continua pelo fluxo normal (tissLotes).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS claim_resubmissions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  denial_id           uuid NOT NULL,
  financial_record_id uuid NOT NULL,
  insurer_id          uuid NOT NULL,
  amount              numeric(12,2) NOT NULL CHECK (amount > 0),
  deadline            date NOT NULL,
  status              text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','reapresentada','cancelada')),
  batch_number        text CHECK (batch_number IS NULL OR length(btrim(batch_number)) BETWEEN 1 AND 60),
  note                text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 500),
  created_by          text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  resolved_by         text,
  resolved_at         timestamptz,
  resolve_reason      text CHECK (resolve_reason IS NULL OR length(btrim(resolve_reason)) BETWEEN 1 AND 500),
  UNIQUE (tenant_id, id),
  CHECK ((status = 'pendente') = (resolved_at IS NULL)),
  CHECK (status <> 'reapresentada' OR batch_number IS NOT NULL),
  FOREIGN KEY (tenant_id, denial_id) REFERENCES claim_denials (tenant_id, id),
  FOREIGN KEY (tenant_id, financial_record_id) REFERENCES financial_records (tenant_id, id),
  FOREIGN KEY (tenant_id, insurer_id) REFERENCES insurers (tenant_id, id)
);
-- uma reapresentação pendente por glosa
CREATE UNIQUE INDEX IF NOT EXISTS claim_resubmissions_pendente_uq ON claim_resubmissions (tenant_id, denial_id) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS claim_resubmissions_open_idx ON claim_resubmissions (tenant_id, deadline) WHERE status = 'pendente';

ALTER TABLE claim_resubmissions ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'claim_resubmissions' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON claim_resubmissions USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON claim_resubmissions TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON claim_resubmissions FROM %I', r);
    END IF;
  END LOOP;
END $$;
