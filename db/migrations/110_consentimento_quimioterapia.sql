-- =====================================================================================
-- 110 · Consentimento para quimioterapia (ADR-122)
-- Termo gerado do protocolo: drogas, intenção do tratamento, riscos (gerais e de cada classe de droga), alternativas e
-- o direito de revogar. Texto congelado (hash, gatilho), com o médico (nome e CRM) congelado. Assinatura eletrônica
-- pelo fluxo da ADR-091 (link pelo WhatsApp ou portal) ou em papel, registrada pela equipe com testemunha. Antes do 1º
-- ciclo do protocolo, a prescrição de QT exige o consentimento assinado; revogado, impede qualquer ciclo.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS chemo_consents (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id),
  code                 text NOT NULL CHECK (code ~ '^TCQ-\d{4}-\d{6}$'),
  patient_id           uuid NOT NULL,
  protocol_id          uuid NOT NULL,
  physician_id         uuid NOT NULL,
  physician_name       text NOT NULL,
  physician_council    text NOT NULL,
  intent               text NOT NULL CHECK (intent IN ('curativa','adjuvante','neoadjuvante','paliativa')),
  planned_cycles       int CHECK (planned_cycles BETWEEN 1 AND 99),
  drugs                text[] NOT NULL CHECK (cardinality(drugs) >= 1),
  risks                jsonb NOT NULL CHECK (jsonb_typeof(risks) = 'array'),
  alternatives         text NOT NULL CHECK (length(alternatives) BETWEEN 5 AND 1000),
  content              text NOT NULL CHECK (length(content) BETWEEN 100 AND 20000),
  content_sha256       text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  channel              text NOT NULL CHECK (channel IN ('eletronico','papel')),
  signature_request_id uuid,
  paper_signed_at      timestamptz,
  paper_signer_name    text CHECK (paper_signer_name IS NULL OR length(paper_signer_name) BETWEEN 3 AND 100),
  paper_signer_role    text CHECK (paper_signer_role IS NULL OR paper_signer_role IN ('titular','responsavel_legal')),
  paper_witness        text CHECK (paper_witness IS NULL OR length(paper_witness) BETWEEN 3 AND 100),
  paper_registered_by  text,
  revoked_at           timestamptz,
  revoked_by           text,
  revoke_reason        text CHECK (revoke_reason IS NULL OR length(revoke_reason) BETWEEN 5 AND 500),
  cancelled_at         timestamptz,
  cancelled_by         text,
  cancel_reason        text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 5 AND 300),
  issued_by            text NOT NULL,
  issued_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, protocol_id) REFERENCES therapy_protocols(tenant_id, id),
  FOREIGN KEY (tenant_id, physician_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, signature_request_id) REFERENCES signature_requests(tenant_id, id),
  CHECK ((channel = 'eletronico') = (signature_request_id IS NOT NULL)),
  CHECK (channel = 'papel' OR paper_signed_at IS NULL),
  CHECK ((paper_signed_at IS NULL) = (paper_signer_name IS NULL) AND (paper_signed_at IS NULL) = (paper_signer_role IS NULL)
         AND (paper_signed_at IS NULL) = (paper_witness IS NULL) AND (paper_signed_at IS NULL) = (paper_registered_by IS NULL)),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL) = (revoke_reason IS NULL)),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancelled_at IS NULL) = (cancel_reason IS NULL)),
  CHECK (revoked_at IS NULL OR cancelled_at IS NULL)
);
CREATE INDEX IF NOT EXISTS chemo_consents_patient_idx ON chemo_consents (tenant_id, patient_id, protocol_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS chemo_consents_protocol_idx ON chemo_consents (protocol_id);
CREATE INDEX IF NOT EXISTS chemo_consents_physician_idx ON chemo_consents (physician_id);
CREATE INDEX IF NOT EXISTS chemo_consents_signature_idx ON chemo_consents (signature_request_id);

-- o termo emitido não muda: só a assinatura em papel, a revogação e o cancelamento, cada um uma vez
CREATE OR REPLACE FUNCTION chemo_consents_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['paper_signed_at','paper_signer_name','paper_signer_role','paper_witness','paper_registered_by',
                                 'revoked_at','revoked_by','revoke_reason','cancelled_at','cancelled_by','cancel_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis)
     OR OLD.revoked_at IS NOT NULL OR OLD.cancelled_at IS NOT NULL
     OR (OLD.paper_signed_at IS NOT NULL AND (NEW.paper_signed_at, NEW.paper_signer_name, NEW.paper_signer_role, NEW.paper_witness, NEW.paper_registered_by)
         IS DISTINCT FROM (OLD.paper_signed_at, OLD.paper_signer_name, OLD.paper_signer_role, OLD.paper_witness, OLD.paper_registered_by)) THEN
    RAISE EXCEPTION 'consentimento de quimioterapia emitido não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chemo_consents_guarda ON chemo_consents;
CREATE TRIGGER chemo_consents_guarda BEFORE UPDATE ON chemo_consents FOR EACH ROW EXECUTE FUNCTION chemo_consents_guarda();

ALTER TABLE chemo_consents ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON chemo_consents USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON chemo_consents TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON chemo_consents FROM %I', r);
    END IF;
  END LOOP;
END $$;
