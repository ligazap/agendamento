-- =====================================================================================
-- 203 · Diabético no jejum (ADR-232), anticoagulante no procedimento invasivo (ADR-233), dose de radiação acumulada
-- (ADR-234) e lotação da sala de espera (ADR-235)
--  - diabetic_fasting_settings: hora-limite de início do exame com jejum para o paciente diabético (problema ativo
--    CID E10 a E14). Uma ativa por hospital; só desativada.
--  - procedures.bleeding_risk e anticoagulation_checks: o procedimento com risco de sangramento abre a checagem do
--    anticoagulante na marcação; o check-in exige o registro (e o INR, na varfarina) ou a liberação médica.
--  - radiation_settings e radiation_justifications: exames com radiação (TC, PET-CT) acima do limite na janela pedem a
--    justificativa médica antes do check-in.
--  - waiting_areas e rooms.waiting_area_id: capacidade da sala de espera por faixa de horário.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS diabetic_fasting_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  latest_start       time NOT NULL CHECK (latest_start BETWEEN '06:00' AND '14:00'),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS diabetic_fasting_settings_uma_ativa ON diabetic_fasting_settings (tenant_id) WHERE active;
CREATE INDEX IF NOT EXISTS patient_problems_diabetes_ix ON patient_problems (patient_id) WHERE status = 'ativo' AND cid10 ~ '^E1[0-4]';

ALTER TABLE procedures ADD COLUMN IF NOT EXISTS bleeding_risk boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS anticoagulation_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','sem_anticoagulante','suspenso','liberado')),
  drug_class         text CHECK (drug_class IN ('varfarina','doac','heparina','antiagregante','outro')),
  drug               text,
  last_dose_on       date,
  physician          text,                                   -- quem orientou a suspensão
  recorded_by        text,
  recorded_at        timestamptz,
  released_physician text,
  released_reason    text,
  released_by        text,
  released_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'pendente') = (recorded_at IS NULL AND released_at IS NULL)),
  CHECK (status <> 'suspenso' OR (drug_class IS NOT NULL AND drug IS NOT NULL AND last_dose_on IS NOT NULL AND physician IS NOT NULL)),
  CHECK (recorded_at IS NULL OR recorded_by IS NOT NULL),
  CHECK ((status = 'liberado') = (released_at IS NOT NULL)),
  CHECK (released_at IS NULL OR (released_physician IS NOT NULL AND released_reason IS NOT NULL AND released_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS anticoagulation_checks_pend_ix ON anticoagulation_checks (tenant_id) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS anticoagulation_checks_patient_ix ON anticoagulation_checks (patient_id);

CREATE TABLE IF NOT EXISTS radiation_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  max_exams          smallint NOT NULL CHECK (max_exams BETWEEN 2 AND 50),
  window_days        smallint NOT NULL CHECK (window_days BETWEEN 30 AND 730),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS radiation_settings_uma_ativa ON radiation_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS radiation_justifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  setting_id         uuid NOT NULL,
  exams_in_window    smallint NOT NULL,                      -- contando este, na marcação
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','justificado')),
  physician          text,
  reason             text,
  justified_by       text,
  justified_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, setting_id) REFERENCES radiation_settings(tenant_id, id),
  CHECK ((status = 'justificado') = (justified_at IS NOT NULL)),
  CHECK (justified_at IS NULL OR (physician IS NOT NULL AND reason IS NOT NULL AND justified_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS radiation_justifications_pend_ix ON radiation_justifications (tenant_id) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS radiation_justifications_patient_ix ON radiation_justifications (patient_id);

CREATE TABLE IF NOT EXISTS waiting_areas (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 80),
  capacity           smallint NOT NULL CHECK (capacity BETWEEN 1 AND 500),   -- lugares sentados
  seats_per_patient  smallint NOT NULL DEFAULT 2 CHECK (seats_per_patient BETWEEN 1 AND 3),   -- paciente e acompanhante
  block_minutes      smallint NOT NULL DEFAULT 30 CHECK (block_minutes IN (15, 30, 60)),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS waiting_areas_nome_ux ON waiting_areas (tenant_id, lower(name)) WHERE active;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS waiting_area_id uuid;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rooms_waiting_area_fk') THEN
    ALTER TABLE rooms ADD CONSTRAINT rooms_waiting_area_fk FOREIGN KEY (tenant_id, waiting_area_id) REFERENCES waiting_areas(tenant_id, id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS rooms_waiting_area_ix ON rooms (waiting_area_id) WHERE waiting_area_id IS NOT NULL;

-- configurações: só desativadas (função da migration 201)
DROP TRIGGER IF EXISTS diabetic_fasting_settings_guarda ON diabetic_fasting_settings;
CREATE TRIGGER diabetic_fasting_settings_guarda BEFORE UPDATE ON diabetic_fasting_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS radiation_settings_guarda ON radiation_settings;
CREATE TRIGGER radiation_settings_guarda BEFORE UPDATE ON radiation_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();

-- checagens: identidade imutável; registro e liberação uma vez
CREATE OR REPLACE FUNCTION anticoagulation_checks_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.appointment_id <> OLD.appointment_id OR NEW.patient_id <> OLD.patient_id
     OR NEW.created_at <> OLD.created_at OR OLD.status = 'liberado'
     OR (OLD.recorded_at IS NOT NULL AND (to_jsonb(NEW) - ARRAY['status','released_physician','released_reason','released_by','released_at'])
                                         <> (to_jsonb(OLD) - ARRAY['status','released_physician','released_reason','released_by','released_at'])) THEN
    RAISE EXCEPTION 'checagem do anticoagulante: o registro é feito uma vez, e a liberação médica é definitiva' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS anticoagulation_checks_guarda ON anticoagulation_checks;
CREATE TRIGGER anticoagulation_checks_guarda BEFORE UPDATE ON anticoagulation_checks FOR EACH ROW EXECUTE FUNCTION anticoagulation_checks_guarda();

CREATE OR REPLACE FUNCTION radiation_justifications_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.appointment_id <> OLD.appointment_id OR NEW.patient_id <> OLD.patient_id
     OR NEW.setting_id <> OLD.setting_id OR NEW.exams_in_window <> OLD.exams_in_window OR NEW.created_at <> OLD.created_at
     OR OLD.status <> 'pendente' THEN
    RAISE EXCEPTION 'justificativa de radiação: só a pendência é justificada, uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS radiation_justifications_guarda ON radiation_justifications;
CREATE TRIGGER radiation_justifications_guarda BEFORE UPDATE ON radiation_justifications FOR EACH ROW EXECUTE FUNCTION radiation_justifications_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['diabetic_fasting_settings', 'anticoagulation_checks', 'radiation_settings', 'radiation_justifications', 'waiting_areas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON diabetic_fasting_settings, anticoagulation_checks, radiation_settings, radiation_justifications, waiting_areas TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['diabetic_fasting_settings', 'anticoagulation_checks', 'radiation_settings', 'radiation_justifications', 'waiting_areas'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
