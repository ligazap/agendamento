-- =====================================================================================
-- 103 · Oncogenética (ADR-115)
-- Triagem de risco hereditário de câncer (critérios simplificados do NCCN para BRCA e Lynch), encaminhamento ao
-- aconselhamento genético, o aconselhamento, o resultado do teste e o aviso de variante patogênica no prontuário.
-- A história registrada na triagem não muda; resultado ou recusa encerram a avaliação.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS genetic_assessments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  code              text NOT NULL,
  patient_id        uuid NOT NULL,
  personal_history  jsonb NOT NULL DEFAULT '[]',
  family_history    jsonb NOT NULL DEFAULT '[]',
  ashkenazi         boolean NOT NULL DEFAULT false,
  familial_variant  text CHECK (familial_variant IS NULL OR length(familial_variant) BETWEEN 2 AND 120),
  criteria          text[] NOT NULL DEFAULT '{}',
  notes             text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 1000),
  status            text NOT NULL CHECK (status IN ('indicado','nao_indicado','encaminhado','aconselhado','resultado','recusado')),
  assessed_at       timestamptz NOT NULL DEFAULT now(),
  assessed_by       text NOT NULL,
  referral_service  text CHECK (referral_service IS NULL OR length(referral_service) BETWEEN 3 AND 120),
  referral_reason   text CHECK (referral_reason IS NULL OR length(referral_reason) BETWEEN 3 AND 500),
  referred_on       date,
  counseled_on      date,
  counselor         text CHECK (counselor IS NULL OR length(counselor) BETWEEN 3 AND 120),
  test_panel        text CHECK (test_panel IS NULL OR length(test_panel) BETWEEN 2 AND 300),
  result_on         date,
  lab               text CHECK (lab IS NULL OR length(lab) BETWEEN 2 AND 120),
  result            text CHECK (result IN ('patogenica','provavelmente_patogenica','vus','negativa')),
  gene              text CHECK (gene IS NULL OR gene ~ '^[A-Z0-9-]{2,12}$'),
  variant           text CHECK (variant IS NULL OR length(variant) BETWEEN 3 AND 120),
  relatives_to_test smallint CHECK (relatives_to_test BETWEEN 0 AND 50),
  decline_reason    text CHECK (decline_reason IS NULL OR length(decline_reason) BETWEEN 3 AND 500),
  updated_by        text,
  updated_at        timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (status NOT IN ('encaminhado','aconselhado','resultado') OR (referred_on IS NOT NULL AND referral_service IS NOT NULL)),
  CHECK (status NOT IN ('aconselhado') OR counseled_on IS NOT NULL),
  CHECK ((status = 'resultado') = (result IS NOT NULL AND result_on IS NOT NULL)),
  CHECK (result IS NULL OR result NOT IN ('patogenica','provavelmente_patogenica') OR (gene IS NOT NULL AND variant IS NOT NULL)),
  CHECK ((status = 'recusado') = (decline_reason IS NOT NULL)),
  CHECK (status <> 'indicado' OR cardinality(criteria) >= 1)
);
CREATE INDEX IF NOT EXISTS genetic_assessments_paciente_idx ON genetic_assessments (tenant_id, patient_id, assessed_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS genetic_assessments_aberta_uq ON genetic_assessments (tenant_id, patient_id) WHERE status IN ('indicado','encaminhado','aconselhado');

-- a história da triagem não muda; resultado, recusa e "não indicado" não mudam
CREATE OR REPLACE FUNCTION genetic_assessments_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status IN ('resultado','recusado') THEN
    RAISE EXCEPTION 'avaliação encerrada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.personal_history IS DISTINCT FROM OLD.personal_history
     OR NEW.family_history IS DISTINCT FROM OLD.family_history OR NEW.criteria IS DISTINCT FROM OLD.criteria OR NEW.ashkenazi IS DISTINCT FROM OLD.ashkenazi
     OR NEW.familial_variant IS DISTINCT FROM OLD.familial_variant OR NEW.assessed_at IS DISTINCT FROM OLD.assessed_at THEN
    RAISE EXCEPTION 'a história e os critérios da triagem não mudam' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS genetic_assessments_guarda ON genetic_assessments;
CREATE TRIGGER genetic_assessments_guarda BEFORE UPDATE ON genetic_assessments FOR EACH ROW EXECUTE FUNCTION genetic_assessments_guarda();

ALTER TABLE genetic_assessments ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON genetic_assessments USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON genetic_assessments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON genetic_assessments FROM %I', r);
    END IF;
  END LOOP;
END $$;
