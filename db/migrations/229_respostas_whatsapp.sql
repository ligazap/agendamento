-- =====================================================================================
-- 229 · Respostas do WhatsApp aos convites (ADR-348)
--  - whatsapp_replies: a resposta do paciente a um convite do hospital (rastreamento, reativação, mutirão, valor crítico,
--    encaixe recusado e laudo pronto), trazida pelo LigaZap (operação pedidoConversa, tipo resposta).
--  - A equipe trata na aba Respostas do WhatsApp e encerra com uma nota.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS whatsapp_replies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  subject            text NOT NULL CHECK (subject IN ('rastreamento','reativacao','mutirao','valor_critico','encaixe_recusado','laudo')),
  reference          text CHECK (reference IS NULL OR length(reference) BETWEEN 1 AND 100),
  patient_id         uuid,
  phone              text NOT NULL CHECK (phone ~ '^\+?[0-9]{10,15}$'),
  message            text NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 1000),
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','resolvida')),
  received_at        timestamptz NOT NULL DEFAULT now(),
  resolved_by        text,
  resolved_at        timestamptz,
  resolution_note    text CHECK (resolution_note IS NULL OR length(btrim(resolution_note)) BETWEEN 3 AND 500),
  CHECK ((status = 'resolvida') = (resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND resolution_note IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS whatsapp_replies_pend_ix ON whatsapp_replies (tenant_id, received_at) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS whatsapp_replies_patient_ix ON whatsapp_replies (patient_id);

ALTER TABLE whatsapp_replies ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'whatsapp_replies' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON whatsapp_replies USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON whatsapp_replies TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON whatsapp_replies FROM %I', r);
    END IF;
  END LOOP;
END $$;
