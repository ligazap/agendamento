-- =====================================================================================
-- 263 · Atualização de cadastro e contatos pelo portal (ADR-651)
-- O paciente, no portal, envia uma proposta de atualização dos seus dados de contato (WhatsApp, e-mail, 2º telefone,
-- endereço e contato de emergência). Nada é gravado direto no cadastro: vira uma SOLICITAÇÃO que a recepção confere e
-- aplica ou recusa (qualidade do cadastro e LGPD). Uma solicitação pendente por paciente de cada vez.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS patient_update_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  patient_id    uuid NOT NULL,
  fields        jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'object' AND fields <> '{}'::jsonb),
  status        text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aplicado','recusado')),
  source        text NOT NULL DEFAULT 'portal' CHECK (source IN ('portal')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  reviewed_by   text,
  reviewed_at   timestamptz,
  review_note   text CHECK (review_note IS NULL OR length(review_note) BETWEEN 1 AND 300),
  UNIQUE (tenant_id, id),
  CHECK ((status = 'pendente') = (reviewed_at IS NULL) AND (reviewed_at IS NULL) = (reviewed_by IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS patient_update_requests_fila_idx ON patient_update_requests (tenant_id, status, created_at);
-- uma solicitação pendente por paciente (a nova substitui a anterior pendente no serviço)
CREATE UNIQUE INDEX IF NOT EXISTS patient_update_requests_pendente_uq ON patient_update_requests (tenant_id, patient_id) WHERE status = 'pendente';

ALTER TABLE patient_update_requests ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON patient_update_requests USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON patient_update_requests TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON patient_update_requests FROM %I', r);
    END IF;
  END LOOP;
END $$;
