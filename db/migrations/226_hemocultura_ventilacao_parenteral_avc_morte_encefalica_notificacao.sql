-- =====================================================================================
-- 226 · Hemoculturas (ADR-328), ventilação mecânica (ADR-329), nutrição parenteral (ADR-330), AVC e infarto (ADR-331),
-- morte encefálica (ADR-332) e notificação compulsória (ADR-333)
--  - blood_cultures.  - ventilations e vap_bundle_checks.  - parenteral_orders e parenteral_glucose.
--  - time_critical_cases.  - brain_death_protocols e brain_death_steps.  - compulsory_notifications.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS blood_cultures (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  collected_at       timestamptz NOT NULL,
  sets               smallint NOT NULL CHECK (sets BETWEEN 1 AND 4),
  before_antibiotic  boolean NOT NULL,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  result             text CHECK (result IN ('negativo','positivo','contaminante')),
  organism           text CHECK (organism IS NULL OR length(btrim(organism)) BETWEEN 3 AND 120),
  resulted_at        timestamptz,
  resulted_by        text,
  UNIQUE (tenant_id, id),
  CHECK ((result IS NULL) = (resulted_at IS NULL) AND (result IS NULL) = (resulted_by IS NULL)),
  CHECK ((result IN ('positivo','contaminante')) = (organism IS NOT NULL)),
  CHECK (resulted_at IS NULL OR resulted_at >= collected_at),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS blood_cultures_ix ON blood_cultures (tenant_id, collected_at DESC);

CREATE TABLE IF NOT EXISTS ventilations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  airway             text NOT NULL CHECK (airway IN ('tubo_orotraqueal','traqueostomia')),
  started_on         date NOT NULL,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  ended_on           date,
  ended_by           text,
  end_reason         text CHECK (end_reason IN ('extubacao','desmame_traqueostomia','transferencia','obito')),
  UNIQUE (tenant_id, id),
  CHECK ((ended_on IS NULL) = (ended_by IS NULL) AND (ended_on IS NULL) = (end_reason IS NULL)),
  CHECK (ended_on IS NULL OR ended_on >= started_on),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ventilations_ativa_ux ON ventilations (tenant_id, patient_id) WHERE ended_on IS NULL;

CREATE TABLE IF NOT EXISTS vap_bundle_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  ventilation_id     uuid NOT NULL,
  head_elevated      boolean NOT NULL,
  sedation_break     boolean NOT NULL,
  oral_care          boolean NOT NULL,
  cuff_pressure      smallint NOT NULL CHECK (cuff_pressure BETWEEN 0 AND 80),
  weaning_assessed   boolean NOT NULL,
  compliant          boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (compliant = (head_elevated AND sedation_break AND oral_care AND cuff_pressure BETWEEN 20 AND 30 AND weaning_assessed)),
  CHECK (compliant OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, ventilation_id) REFERENCES ventilations(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS vap_bundle_checks_ix ON vap_bundle_checks (tenant_id, ventilation_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS parenteral_orders (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  route              text NOT NULL CHECK (route IN ('central','periferica')),
  weight_kg          numeric(5,1) NOT NULL CHECK (weight_kg BETWEEN 1 AND 300),
  volume_ml          integer NOT NULL CHECK (volume_ml BETWEEN 100 AND 4000),
  glucose_g          numeric(6,1) NOT NULL CHECK (glucose_g BETWEEN 0 AND 1000),
  amino_g            numeric(6,1) NOT NULL CHECK (amino_g BETWEEN 0 AND 300),
  lipid_g            numeric(6,1) NOT NULL CHECK (lipid_g BETWEEN 0 AND 200),
  infusion_hours     smallint NOT NULL CHECK (infusion_hours BETWEEN 12 AND 24),
  osmolarity         integer NOT NULL CHECK (osmolarity BETWEEN 200 AND 3000),
  kcal               integer NOT NULL CHECK (kcal >= 0),
  gir                numeric(4,1) NOT NULL CHECK (gir BETWEEN 0 AND 7),
  prescriber         text NOT NULL CHECK (length(btrim(prescriber)) BETWEEN 3 AND 120),
  infusion_on        date NOT NULL,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  validated_by       text,
  validated_at       timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (route = 'central' OR osmolarity <= 900),
  CHECK ((validated_by IS NULL) = (validated_at IS NULL)),
  CHECK (validated_by IS NULL OR validated_by <> created_by),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS parenteral_orders_dia_ux ON parenteral_orders (tenant_id, patient_id, infusion_on);

CREATE TABLE IF NOT EXISTS parenteral_glucose (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  order_id           uuid NOT NULL,
  glucose_mgdl       smallint NOT NULL CHECK (glucose_mgdl BETWEEN 10 AND 900),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES parenteral_orders(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS parenteral_glucose_ix ON parenteral_glucose (tenant_id, order_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS time_critical_cases (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('avc','iam_supra')),
  door_at            timestamptz NOT NULL,
  onset_at           timestamptz,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  exam_at            timestamptz,
  exam_by            text,
  treatment          text CHECK (treatment IN ('trombolise','angioplastia','nenhum')),
  treatment_at       timestamptz,
  no_treatment_reason text CHECK (no_treatment_reason IS NULL OR length(btrim(no_treatment_reason)) BETWEEN 3 AND 300),
  treated_by         text,
  UNIQUE (tenant_id, id),
  CHECK (onset_at IS NULL OR onset_at <= door_at),
  CHECK ((exam_at IS NULL) = (exam_by IS NULL) AND (exam_at IS NULL OR exam_at >= door_at)),
  CHECK ((treatment IS NULL) = (treated_by IS NULL)),
  CHECK (treatment IS NULL OR (treatment = 'nenhum') = (treatment_at IS NULL)),
  CHECK (treatment IS NULL OR (treatment = 'nenhum') = (no_treatment_reason IS NOT NULL)),
  CHECK (treatment_at IS NULL OR treatment_at >= door_at),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS time_critical_cases_ix ON time_critical_cases (tenant_id, door_at DESC);

CREATE TABLE IF NOT EXISTS brain_death_protocols (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  cause              text NOT NULL CHECK (length(btrim(cause)) BETWEEN 3 AND 200),
  min_interval_hours smallint NOT NULL CHECK (min_interval_hours IN (1,12,24)),
  opened_by          text NOT NULL,
  opened_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS brain_death_steps (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  protocol_id        uuid NOT NULL,
  step               text NOT NULL CHECK (step IN ('exame_1','exame_2','apneia','complementar','conclusao','notificacao_central','entrevista_familiar','interrupcao')),
  examiner           text CHECK (examiner IS NULL OR length(btrim(examiner)) BETWEEN 3 AND 120),
  detail             text CHECK (detail IS NULL OR length(btrim(detail)) BETWEEN 2 AND 300),
  done_at            timestamptz NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, protocol_id, step),
  CHECK (step NOT IN ('exame_1','exame_2') OR examiner IS NOT NULL),
  FOREIGN KEY (tenant_id, protocol_id) REFERENCES brain_death_protocols(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS compulsory_notifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  disease            text NOT NULL CHECK (length(btrim(disease)) BETWEEN 3 AND 60),
  immediate          boolean NOT NULL,
  suspected_at       timestamptz NOT NULL,
  due_at             timestamptz NOT NULL,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  sinan_number       text CHECK (sinan_number IS NULL OR length(btrim(sinan_number)) BETWEEN 3 AND 30),
  notified_at        timestamptz,
  notified_by        text,
  UNIQUE (tenant_id, id),
  CHECK (due_at = suspected_at + CASE WHEN immediate THEN interval '24 hours' ELSE interval '7 days' END),
  CHECK ((notified_at IS NULL) = (notified_by IS NULL) AND (notified_at IS NULL) = (sinan_number IS NULL)),
  CHECK (notified_at IS NULL OR notified_at >= suspected_at),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS compulsory_notifications_ix ON compulsory_notifications (tenant_id, suspected_at DESC);

-- Completa uma vez os campos que ainda estão vazios; nada já preenchido muda.
CREATE OR REPLACE FUNCTION so_completa() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE o jsonb := to_jsonb(OLD); n jsonb := to_jsonb(NEW); k text;
BEGIN
  FOR k IN SELECT jsonb_object_keys(o) LOOP
    IF o->k IS DISTINCT FROM 'null'::jsonb AND o->k IS DISTINCT FROM n->k THEN
      RAISE EXCEPTION 'O registro só pode ser completado, uma vez' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vap_bundle_checks', 'parenteral_glucose', 'brain_death_protocols', 'brain_death_steps'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_insercao()', t || '_guarda', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['blood_cultures', 'ventilations', 'parenteral_orders', 'time_critical_cases', 'compulsory_notifications'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_completa()', t || '_guarda', t);
  END LOOP;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['blood_cultures', 'ventilations', 'vap_bundle_checks', 'parenteral_orders', 'parenteral_glucose', 'time_critical_cases', 'brain_death_protocols',
                           'brain_death_steps', 'compulsory_notifications'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
  END LOOP;
END $$;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['blood_cultures', 'ventilations', 'vap_bundle_checks', 'parenteral_orders', 'parenteral_glucose', 'time_critical_cases', 'brain_death_protocols',
                               'brain_death_steps', 'compulsory_notifications'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
