-- =====================================================================================
-- 154 · Pré-check-in (ADR-168)
-- Nas 72 h antes do atendimento, o paciente (bot, portal) ou a recepção confirma os dados cadastrais, o convênio e a
-- carteirinha e se tem os documentos; o que não confere vira pendência, que a recepção revisa antes da chegada. Um por
-- agendamento; só a revisão muda depois.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS prechecks (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id),
  appointment_id       uuid NOT NULL,
  patient_id           uuid NOT NULL,
  channel              text NOT NULL CHECK (channel IN ('recepcao','whatsapp','portal','sistema')),
  data_confirmed       boolean NOT NULL,
  insurance_confirmed  boolean NOT NULL,
  documents_ready      boolean NOT NULL,
  notes                text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 300),
  has_issues           boolean NOT NULL,
  created_by           text NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  reviewed_at          timestamptz,
  reviewed_by          text,
  review_notes         text CHECK (review_notes IS NULL OR length(review_notes) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (has_issues = (NOT data_confirmed OR NOT insurance_confirmed OR NOT documents_ready OR notes IS NOT NULL)),
  CHECK ((reviewed_at IS NULL) = (reviewed_by IS NULL) AND (reviewed_at IS NULL) = (review_notes IS NULL) AND (reviewed_at IS NULL OR has_issues))
);
CREATE INDEX IF NOT EXISTS prechecks_patient_idx ON prechecks (patient_id);
CREATE INDEX IF NOT EXISTS prechecks_pendentes_idx ON prechecks (created_at) WHERE has_issues AND reviewed_at IS NULL;

CREATE OR REPLACE FUNCTION prechecks_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['reviewed_at','reviewed_by','review_notes'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.reviewed_at IS NOT NULL THEN
    RAISE EXCEPTION 'pré-check-in não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prechecks_guarda ON prechecks;
CREATE TRIGGER prechecks_guarda BEFORE UPDATE ON prechecks FOR EACH ROW EXECUTE FUNCTION prechecks_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['prechecks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON prechecks TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON prechecks FROM %I', r);
    END IF;
  END LOOP;
END $$;
