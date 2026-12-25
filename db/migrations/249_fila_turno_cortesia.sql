-- =====================================================================================
-- 249 · Fila, turno da recepção e cortesia (ADR-578 a 585)
--  - queue_tickets: transferência de sala (ADR-579) e aviso de vez pelo WhatsApp (ADR-581).
--  - panel_notices: avisos do hospital no letreiro da TV (ADR-580).
--  - queue_turn_notice_settings: quantas senhas antes avisar (ADR-581).
--  - reception_handovers: passagem de turno da recepção (ADR-582).
--  - courtesy_requests: pedido de cortesia (isenção) com aprovação do admin (ADR-585).
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS turn_notified_at timestamptz,
  ADD COLUMN IF NOT EXISTS transfer_count integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS panel_notices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  panel_id    uuid,
  text        text NOT NULL CHECK (length(btrim(text)) BETWEEN 3 AND 160),
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on AND ends_on - starts_on <= 366),
  FOREIGN KEY (tenant_id, panel_id) REFERENCES call_panels (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS panel_notices_idx ON panel_notices (tenant_id, ends_on) WHERE active;

CREATE TABLE IF NOT EXISTS queue_turn_notice_settings (
  tenant_id   uuid PRIMARY KEY REFERENCES tenants(id),
  enabled     boolean NOT NULL DEFAULT false,
  ahead       smallint NOT NULL DEFAULT 3 CHECK (ahead BETWEEN 1 AND 10),
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reception_handovers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  notes       text NOT NULL CHECK (length(btrim(notes)) BETWEEN 5 AND 2000),
  snapshot    jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  ack_by      text,
  ack_at      timestamptz,
  ack_note    text CHECK (ack_note IS NULL OR length(btrim(ack_note)) BETWEEN 2 AND 500),
  CHECK ((ack_by IS NULL) = (ack_at IS NULL)),
  CHECK (ack_note IS NULL OR ack_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS reception_handovers_idx ON reception_handovers (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS courtesy_requests (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  appointment_id      uuid NOT NULL,
  financial_record_id uuid NOT NULL,
  patient_id          uuid NOT NULL,
  amount              numeric(12,2) NOT NULL CHECK (amount > 0),
  reason              text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 300),
  status              text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovada','negada')),
  requested_by        text NOT NULL,
  requested_at        timestamptz NOT NULL DEFAULT now(),
  decided_by          text,
  decided_at          timestamptz,
  decision_note       text CHECK (decision_note IS NULL OR length(btrim(decision_note)) BETWEEN 3 AND 300),
  CHECK ((status = 'pendente') = (decided_at IS NULL)),
  CHECK ((decided_at IS NULL) = (decided_by IS NULL)),
  CHECK (status <> 'negada' OR decision_note IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS courtesy_requests_pendente_ux ON courtesy_requests (tenant_id, financial_record_id) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS courtesy_requests_idx ON courtesy_requests (tenant_id, status, requested_at DESC);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['panel_notices','queue_turn_notice_settings','reception_handovers','courtesy_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
