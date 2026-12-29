-- Qualidade de vida do paciente (ADR-711): questionário curto, próprio do Croft, respondido no portal ou no consultório.
-- As respostas não mudam depois de gravadas; só a revisão da equipe é acrescentada, uma vez.
CREATE TABLE quality_of_life_answers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL CHECK (code ~ '^QDV-\d{4}-\d{6}$'),
  patient_id     uuid NOT NULL,
  form_version   smallint NOT NULL DEFAULT 1,
  channel        text NOT NULL CHECK (channel IN ('portal', 'equipe')),
  answers        jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
  note           text CHECK (length(note) BETWEEN 2 AND 1000),
  score          smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  domains        jsonb NOT NULL CHECK (jsonb_typeof(domains) = 'object'),
  previous_score smallint CHECK (previous_score BETWEEN 0 AND 100),
  worsened       boolean NOT NULL,
  reasons        text[] NOT NULL DEFAULT '{}',
  appointment_id uuid,
  cycle_number   integer,
  answered_at    timestamptz NOT NULL DEFAULT now(),
  recorded_by    text NOT NULL,
  reviewed_at    timestamptz,
  reviewed_by    text,
  review_note    text CHECK (length(btrim(review_note)) BETWEEN 3 AND 1000),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK (worsened = (cardinality(reasons) > 0)),
  CHECK ((reviewed_at IS NULL) = (reviewed_by IS NULL) AND (reviewed_at IS NULL) = (review_note IS NULL)),
  CHECK (reviewed_at IS NULL OR worsened)
);
CREATE INDEX quality_of_life_paciente_idx ON quality_of_life_answers (tenant_id, patient_id, answered_at DESC);
CREATE INDEX quality_of_life_revisar_idx ON quality_of_life_answers (tenant_id, answered_at) WHERE worsened AND reviewed_at IS NULL;

CREATE FUNCTION quality_of_life_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE muda text[] := ARRAY['patient_id', 'reviewed_at', 'reviewed_by', 'review_note'];
BEGIN
  IF (to_jsonb(NEW) - muda) IS DISTINCT FROM (to_jsonb(OLD) - muda)
     OR (OLD.reviewed_at IS NOT NULL AND (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id')) THEN
    RAISE EXCEPTION 'resposta de qualidade de vida não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER quality_of_life_guarda BEFORE UPDATE ON quality_of_life_answers FOR EACH ROW EXECUTE FUNCTION quality_of_life_guarda();

ALTER TABLE quality_of_life_answers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON quality_of_life_answers USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON quality_of_life_answers FROM %I', r); END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON quality_of_life_answers TO ligasystem_app;
