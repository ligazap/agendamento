-- =====================================================================================
-- 207 · Claustrofobia na RM (ADR-248), neutropenia no exame (ADR-249), peso no dia do PET-CT (ADR-250)
-- e quimioterapia antes do PET-CT (ADR-251)
--  - claustrophobia_settings / claustrophobia_plans: antecedência do ansiolítico e a conduta por exame.
--  - neutropenia_settings / neutropenia_acks: neutrófilos mínimos, validade do hemograma e a precaução no check-in.
--  - pet_weight_settings / pet_weight_measurements: variação de peso que alerta e a medida no dia do exame.
--  - chemo_pet_settings: dias mínimos entre a última sessão de quimioterapia e o PET-CT.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS claustrophobia_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  anxiolytic_minutes smallint NOT NULL CHECK (anxiolytic_minutes BETWEEN 15 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS claustrophobia_settings_uma_ativa ON claustrophobia_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS claustrophobia_plans (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  plan               text NOT NULL CHECK (plan IN ('ansiolitico','sedacao','rm_aberta','acompanhante','sem_conduta')),
  physician          text CHECK (physician IS NULL OR length(btrim(physician)) BETWEEN 3 AND 120),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  CHECK (plan NOT IN ('ansiolitico','sedacao') OR physician IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS neutropenia_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  min_count          integer NOT NULL CHECK (min_count BETWEEN 500 AND 2000),
  max_days           smallint NOT NULL CHECK (max_days BETWEEN 1 AND 14),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS neutropenia_settings_uma_ativa ON neutropenia_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS neutropenia_acks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  neutrophils        integer NOT NULL,                        -- o valor no momento
  measures           text[] NOT NULL CHECK (cardinality(measures) BETWEEN 1 AND 4
                       AND measures <@ ARRAY['primeiro_horario','sala_isolada','mascara','sem_espera']::text[]),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  acknowledged_by    text NOT NULL,
  acknowledged_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS pet_weight_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  max_variation_pct  smallint NOT NULL CHECK (max_variation_pct BETWEEN 3 AND 30),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pet_weight_settings_uma_ativa ON pet_weight_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS pet_weight_measurements (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  weight_kg          numeric(5,1) NOT NULL CHECK (weight_kg BETWEEN 2 AND 350),
  height_cm          numeric(5,1) NOT NULL CHECK (height_cm BETWEEN 40 AND 250),
  previous_kg        numeric(5,1),                            -- o peso conhecido antes da medida
  variation_pct      numeric(5,1),
  measured_by        text NOT NULL,
  measured_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS pet_weight_measurements_patient_ix ON pet_weight_measurements (tenant_id, patient_id, measured_at DESC);

CREATE TABLE IF NOT EXISTS chemo_pet_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  min_days           smallint NOT NULL CHECK (min_days BETWEEN 7 AND 60),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS chemo_pet_settings_uma_ativa ON chemo_pet_settings (tenant_id) WHERE active;

-- configurações: só desativadas (migration 201); conduta, ciência e medida: só inserção (migration 204)
DROP TRIGGER IF EXISTS claustrophobia_settings_guarda ON claustrophobia_settings;
CREATE TRIGGER claustrophobia_settings_guarda BEFORE UPDATE ON claustrophobia_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS neutropenia_settings_guarda ON neutropenia_settings;
CREATE TRIGGER neutropenia_settings_guarda BEFORE UPDATE ON neutropenia_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS pet_weight_settings_guarda ON pet_weight_settings;
CREATE TRIGGER pet_weight_settings_guarda BEFORE UPDATE ON pet_weight_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS chemo_pet_settings_guarda ON chemo_pet_settings;
CREATE TRIGGER chemo_pet_settings_guarda BEFORE UPDATE ON chemo_pet_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS claustrophobia_plans_guarda ON claustrophobia_plans;
CREATE TRIGGER claustrophobia_plans_guarda BEFORE UPDATE ON claustrophobia_plans FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS neutropenia_acks_guarda ON neutropenia_acks;
CREATE TRIGGER neutropenia_acks_guarda BEFORE UPDATE ON neutropenia_acks FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS pet_weight_measurements_guarda ON pet_weight_measurements;
CREATE TRIGGER pet_weight_measurements_guarda BEFORE UPDATE ON pet_weight_measurements FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['claustrophobia_settings', 'claustrophobia_plans', 'neutropenia_settings', 'neutropenia_acks',
                           'pet_weight_settings', 'pet_weight_measurements', 'chemo_pet_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON claustrophobia_settings, claustrophobia_plans, neutropenia_settings, neutropenia_acks,
  pet_weight_settings, pet_weight_measurements, chemo_pet_settings TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['claustrophobia_settings', 'claustrophobia_plans', 'neutropenia_settings', 'neutropenia_acks',
                               'pet_weight_settings', 'pet_weight_measurements', 'chemo_pet_settings'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
