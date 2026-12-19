-- =====================================================================================
-- 202 · Segurança dos exames: alergia a contraste (ADR-228), segurança na ressonância (ADR-229), gestação e radiação
-- (ADR-230) e peso máximo do equipamento (ADR-231)
--  - contrast_allergy_premeds: exame com contraste para paciente com alergia a contraste ativa no prontuário; pendente
--    até a pré-medicação registrada (médico e esquema) ou a dispensa (admin). A pendência bloqueia o check-in.
--  - mri_safety_screenings: questionário de segurança da ressonância de cada agendamento (pendente, liberado, risco,
--    aprovado ou contraindicado pelo radiologista). Só liberado ou aprovado passa no check-in.
--  - pregnancy_checks: confirmação de gestação no check-in de exame com radiação ou contraste (mulheres de 12 a 50 anos).
--  - equipments.max_weight_kg e o peso informado do paciente (patients_data.weight_kg).
--  As três tabelas: identidade imutável e a decisão final definitiva (gatilhos). Só ligasystem_app.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS contrast_allergy_premeds (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  allergies          text NOT NULL,                          -- retrato das alergias a contraste na marcação
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','premedicado','dispensado')),
  physician          text,
  regimen            text,                                   -- esquema da pré-medicação
  reason             text,                                   -- motivo da dispensa
  resolved_by        text,
  resolved_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'pendente') = (resolved_at IS NULL)),
  CHECK (status <> 'premedicado' OR (physician IS NOT NULL AND regimen IS NOT NULL AND resolved_by IS NOT NULL)),
  CHECK (status <> 'dispensado' OR (physician IS NOT NULL AND reason IS NOT NULL AND resolved_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS contrast_allergy_premeds_pend_ix ON contrast_allergy_premeds (tenant_id) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS contrast_allergy_premeds_patient_ix ON contrast_allergy_premeds (patient_id);

CREATE TABLE IF NOT EXISTS mri_safety_screenings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','liberado','risco','aprovado','contraindicado')),
  answers            jsonb,
  risk_items         text[] NOT NULL DEFAULT '{}',
  answered_by        text,
  answered_at        timestamptz,
  reviewer           text,                                   -- radiologista
  review_reason      text,
  reviewed_by        text,
  reviewed_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'pendente') = (answers IS NULL)),
  CHECK (answers IS NULL OR (answered_by IS NOT NULL AND answered_at IS NOT NULL)),
  CHECK ((status IN ('aprovado','contraindicado')) = (reviewed_at IS NOT NULL)),
  CHECK (reviewed_at IS NULL OR (reviewer IS NOT NULL AND review_reason IS NOT NULL AND reviewed_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mri_safety_screenings_aberta_ix ON mri_safety_screenings (tenant_id, status) WHERE status IN ('pendente','risco');
CREATE INDEX IF NOT EXISTS mri_safety_screenings_patient_ix ON mri_safety_screenings (patient_id);

CREATE TABLE IF NOT EXISTS pregnancy_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  result             text NOT NULL CHECK (result IN ('nao_gestante','beta_hcg_negativo','nao_se_aplica','gestante')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  released_physician text,
  released_reason    text,
  released_by        text,
  released_at        timestamptz,
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (released_at IS NULL OR (result = 'gestante' AND released_physician IS NOT NULL AND released_reason IS NOT NULL AND released_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS pregnancy_checks_patient_ix ON pregnancy_checks (patient_id);

ALTER TABLE equipments ADD COLUMN IF NOT EXISTS max_weight_kg numeric(5,1) CHECK (max_weight_kg IS NULL OR max_weight_kg BETWEEN 30 AND 400);
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS weight_kg numeric(5,1) CHECK (weight_kg IS NULL OR weight_kg BETWEEN 2 AND 350);
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS weight_recorded_at timestamptz;
CREATE INDEX IF NOT EXISTS nutrition_assessments_peso_ix ON nutrition_assessments (patient_id, assessed_at DESC);
CREATE INDEX IF NOT EXISTS vital_signs_peso_ix ON vital_signs (patient_id, measured_at DESC) WHERE weight_kg IS NOT NULL;
CREATE INDEX IF NOT EXISTS chemo_prescriptions_peso_ix ON chemo_prescriptions (patient_id, created_at DESC);

-- identidade imutável; a decisão final é definitiva
CREATE OR REPLACE FUNCTION contrast_allergy_premeds_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.appointment_id <> OLD.appointment_id OR NEW.patient_id <> OLD.patient_id
     OR NEW.allergies <> OLD.allergies OR NEW.created_at <> OLD.created_at OR OLD.status <> 'pendente' THEN
    RAISE EXCEPTION 'pré-medicação do contraste: só a pendência é resolvida, uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS contrast_allergy_premeds_guarda ON contrast_allergy_premeds;
CREATE TRIGGER contrast_allergy_premeds_guarda BEFORE UPDATE ON contrast_allergy_premeds FOR EACH ROW EXECUTE FUNCTION contrast_allergy_premeds_guarda();

CREATE OR REPLACE FUNCTION mri_safety_screenings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.appointment_id <> OLD.appointment_id OR NEW.patient_id <> OLD.patient_id
     OR NEW.created_at <> OLD.created_at OR OLD.status IN ('aprovado','contraindicado') THEN
    RAISE EXCEPTION 'triagem da ressonância: a decisão do radiologista é definitiva' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mri_safety_screenings_guarda ON mri_safety_screenings;
CREATE TRIGGER mri_safety_screenings_guarda BEFORE UPDATE ON mri_safety_screenings FOR EACH ROW EXECUTE FUNCTION mri_safety_screenings_guarda();

CREATE OR REPLACE FUNCTION pregnancy_checks_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['released_physician','released_reason','released_by','released_at'])
       <> (to_jsonb(OLD) - ARRAY['released_physician','released_reason','released_by','released_at'])
     OR OLD.released_at IS NOT NULL THEN
    RAISE EXCEPTION 'confirmação de gestação: o registro não muda; só a liberação médica, uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pregnancy_checks_guarda ON pregnancy_checks;
CREATE TRIGGER pregnancy_checks_guarda BEFORE UPDATE ON pregnancy_checks FOR EACH ROW EXECUTE FUNCTION pregnancy_checks_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contrast_allergy_premeds', 'mri_safety_screenings', 'pregnancy_checks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON contrast_allergy_premeds, mri_safety_screenings, pregnancy_checks TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['contrast_allergy_premeds', 'mri_safety_screenings', 'pregnancy_checks'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
CREATE INDEX IF NOT EXISTS patient_allergies_contraste_ix ON patient_allergies (patient_id) WHERE category = 'contraste' AND status = 'ativa';
