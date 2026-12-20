-- =====================================================================================
-- 204 · Suspensão de medicamentos no preparo (ADR-236), glicemia antes do PET-CT (ADR-237), sedação no exame (ADR-238)
-- e sintomas respiratórios (ADR-239)
--  - medication_hold_rules / medication_hold_checks: remédios a suspender por preparo; a checagem do agendamento é
--    registrada antes do check-in (ou liberada pelo médico).
--  - pet_glucose_settings / pet_glucose_readings / pet_glucose_releases: glicemia capilar na chegada do PET-CT.
--  - procedures.requires_sedation e sedation_sessions: o exame com sedação só nos períodos com anestesista escalado.
--  - respiratory_screenings: sintomas respiratórios na confirmação ou no check-in, com a conduta.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS medication_hold_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  preparo_id         uuid NOT NULL,
  drug               text NOT NULL CHECK (length(btrim(drug)) BETWEEN 3 AND 120),
  timing             text NOT NULL CHECK (timing IN ('antes','depois')),
  hours              smallint NOT NULL CHECK (hours BETWEEN 1 AND 720),
  guidance           text CHECK (guidance IS NULL OR length(btrim(guidance)) BETWEEN 3 AND 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, preparo_id) REFERENCES preparos(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS medication_hold_rules_ux ON medication_hold_rules (tenant_id, preparo_id, lower(drug), timing) WHERE active;
CREATE TABLE IF NOT EXISTS medication_hold_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','ok','nao_suspenso','liberado')),
  items              jsonb,                                  -- [{regra_id, medicamento, usa, suspendeu}]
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
  CHECK ((items IS NULL) = (recorded_at IS NULL)),
  CHECK (recorded_at IS NULL OR recorded_by IS NOT NULL),
  CHECK (status <> 'pendente' OR (recorded_at IS NULL AND released_at IS NULL)),
  CHECK (status NOT IN ('ok','nao_suspenso') OR recorded_at IS NOT NULL),
  CHECK ((status = 'liberado') = (released_at IS NOT NULL)),
  CHECK (released_at IS NULL OR (released_physician IS NOT NULL AND released_reason IS NOT NULL AND released_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS medication_hold_checks_aberta_ix ON medication_hold_checks (tenant_id) WHERE status IN ('pendente','nao_suspenso');
CREATE INDEX IF NOT EXISTS medication_hold_checks_patient_ix ON medication_hold_checks (patient_id);

CREATE TABLE IF NOT EXISTS pet_glucose_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  max_mg_dl          smallint NOT NULL CHECK (max_mg_dl BETWEEN 120 AND 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pet_glucose_settings_uma_ativa ON pet_glucose_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS pet_glucose_readings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  mg_dl              smallint NOT NULL CHECK (mg_dl BETWEEN 20 AND 800),
  measured_by        text NOT NULL,
  measured_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS pet_glucose_readings_ap_ix ON pet_glucose_readings (appointment_id, measured_at DESC);
CREATE TABLE IF NOT EXISTS pet_glucose_releases (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  reading_id         uuid NOT NULL,
  physician          text NOT NULL CHECK (length(btrim(physician)) BETWEEN 3 AND 120),
  reason             text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  released_by        text NOT NULL,
  released_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, reading_id) REFERENCES pet_glucose_readings(tenant_id, id)
);

ALTER TABLE procedures ADD COLUMN IF NOT EXISTS requires_sedation boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS sedation_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid NOT NULL,                          -- anestesista
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  capacity           smallint NOT NULL CHECK (capacity BETWEEN 1 AND 50),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) <= 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  cancelled_by       text,
  cancelled_at       timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '14 hours'),
  CHECK (active = (cancelled_at IS NULL))
);
CREATE INDEX IF NOT EXISTS sedation_sessions_inicio_ix ON sedation_sessions (tenant_id, starts_at) WHERE active;

CREATE TABLE IF NOT EXISTS respiratory_screenings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  symptoms           text[] NOT NULL DEFAULT '{}',
  status             text NOT NULL CHECK (status IN ('sem_sintomas','sintomatico')),
  channel            text NOT NULL CHECK (channel IN ('bot','portal','recepcao')),
  answered_by        text NOT NULL,
  answered_at        timestamptz NOT NULL DEFAULT now(),
  conduct            text CHECK (conduct IN ('mascara_isolamento','remarcar','liberado_medico')),
  conduct_notes      text,
  conduct_by         text,
  conduct_at         timestamptz,
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'sintomatico') = (cardinality(symptoms) > 0)),
  CHECK (conduct IS NULL OR status = 'sintomatico'),
  CHECK ((conduct IS NULL) = (conduct_at IS NULL)),
  CHECK (conduct_at IS NULL OR conduct_by IS NOT NULL),
  CHECK (conduct IS DISTINCT FROM 'liberado_medico' OR conduct_notes IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS respiratory_screenings_sint_ix ON respiratory_screenings (tenant_id) WHERE status = 'sintomatico' AND conduct IS NULL;

-- configurações e regras: só desativadas (função da migration 201)
DROP TRIGGER IF EXISTS medication_hold_rules_guarda ON medication_hold_rules;
CREATE TRIGGER medication_hold_rules_guarda BEFORE UPDATE ON medication_hold_rules FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS pet_glucose_settings_guarda ON pet_glucose_settings;
CREATE TRIGGER pet_glucose_settings_guarda BEFORE UPDATE ON pet_glucose_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();

-- medições e liberações da glicemia: só inserção
CREATE OR REPLACE FUNCTION so_insercao() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'registro (%) não muda depois de gravado', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS pet_glucose_readings_guarda ON pet_glucose_readings;
CREATE TRIGGER pet_glucose_readings_guarda BEFORE UPDATE ON pet_glucose_readings FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS pet_glucose_releases_guarda ON pet_glucose_releases;
CREATE TRIGGER pet_glucose_releases_guarda BEFORE UPDATE ON pet_glucose_releases FOR EACH ROW EXECUTE FUNCTION so_insercao();

CREATE OR REPLACE FUNCTION medication_hold_checks_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.appointment_id <> OLD.appointment_id OR NEW.patient_id <> OLD.patient_id
     OR NEW.created_at <> OLD.created_at OR OLD.status IN ('ok','liberado')
     OR (OLD.recorded_at IS NOT NULL AND (NEW.items IS DISTINCT FROM OLD.items OR NEW.recorded_at IS DISTINCT FROM OLD.recorded_at
                                         OR NEW.recorded_by IS DISTINCT FROM OLD.recorded_by)) THEN
    RAISE EXCEPTION 'suspensão de medicamentos: o registro é feito uma vez, e a liberação médica é definitiva' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS medication_hold_checks_guarda ON medication_hold_checks;
CREATE TRIGGER medication_hold_checks_guarda BEFORE UPDATE ON medication_hold_checks FOR EACH ROW EXECUTE FUNCTION medication_hold_checks_guarda();

CREATE OR REPLACE FUNCTION sedation_sessions_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['active','cancelled_at','cancelled_by']) <> (to_jsonb(OLD) - ARRAY['active','cancelled_at','cancelled_by'])
     OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'período de sedação: só é cancelado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sedation_sessions_guarda ON sedation_sessions;
CREATE TRIGGER sedation_sessions_guarda BEFORE UPDATE ON sedation_sessions FOR EACH ROW EXECUTE FUNCTION sedation_sessions_guarda();

CREATE OR REPLACE FUNCTION respiratory_screenings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['conduct','conduct_notes','conduct_by','conduct_at']) <> (to_jsonb(OLD) - ARRAY['conduct','conduct_notes','conduct_by','conduct_at'])
     OR OLD.conduct IS NOT NULL THEN
    RAISE EXCEPTION 'triagem respiratória: as respostas não mudam e a conduta é registrada uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS respiratory_screenings_guarda ON respiratory_screenings;
CREATE TRIGGER respiratory_screenings_guarda BEFORE UPDATE ON respiratory_screenings FOR EACH ROW EXECUTE FUNCTION respiratory_screenings_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['medication_hold_rules', 'medication_hold_checks', 'pet_glucose_settings', 'pet_glucose_readings', 'pet_glucose_releases',
                           'sedation_sessions', 'respiratory_screenings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON medication_hold_rules, medication_hold_checks, pet_glucose_settings, pet_glucose_readings, pet_glucose_releases,
  sedation_sessions, respiratory_screenings TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['medication_hold_rules', 'medication_hold_checks', 'pet_glucose_settings', 'pet_glucose_readings', 'pet_glucose_releases',
                               'sedation_sessions', 'respiratory_screenings'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
