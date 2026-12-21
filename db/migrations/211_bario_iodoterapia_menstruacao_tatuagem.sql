-- =====================================================================================
-- 211 · Bário antes da TC (ADR-264), isolamento pós-iodoterapia (ADR-265), data da menstruação (ADR-266)
-- e tatuagem recente na RM (ADR-267)
--  - procedures.uses_barium e barium_settings: dias de espera e as modalidades afetadas pelo bário.
--  - radioiodine_doses: dose de iodo-131 e os dias de isolamento (só cancelada).
--  - menstrual_window_rules e patient_menstrual_dates: janela do ciclo por procedimento e a DUM da paciente.
--  - tattoo_settings e patient_tattoos: dias mínimos depois da tatuagem e o cadastro do paciente.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
ALTER TABLE procedures ADD COLUMN IF NOT EXISTS uses_barium boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS barium_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  wait_days          smallint NOT NULL CHECK (wait_days BETWEEN 1 AND 10),
  modalities         text[] NOT NULL CHECK (cardinality(modalities) BETWEEN 1 AND 3
                       AND modalities <@ ARRAY['tomografia','ultrassom','ressonancia']::text[]),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS barium_settings_uma_ativa ON barium_settings (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS radioiodine_doses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  administered_on    date NOT NULL,
  activity_mci       numeric(5,1) NOT NULL CHECK (activity_mci BETWEEN 1 AND 300),
  isolation_days     smallint NOT NULL CHECK (isolation_days BETWEEN 1 AND 30),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  cancelled_by       text,
  cancelled_at       timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (active = (cancelled_at IS NULL))
);
CREATE INDEX IF NOT EXISTS radioiodine_doses_paciente_ix ON radioiodine_doses (tenant_id, patient_id, administered_on) WHERE active;

CREATE TABLE IF NOT EXISTS menstrual_window_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  day_from           smallint NOT NULL CHECK (day_from BETWEEN 1 AND 35),
  day_to             smallint NOT NULL CHECK (day_to BETWEEN 1 AND 35),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (day_to >= day_from),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS menstrual_window_rules_ux ON menstrual_window_rules (tenant_id, procedure_id) WHERE active;
CREATE TABLE IF NOT EXISTS patient_menstrual_dates (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  last_period        date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS patient_menstrual_dates_ix ON patient_menstrual_dates (tenant_id, patient_id, last_period DESC);

CREATE TABLE IF NOT EXISTS tattoo_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  min_days           smallint NOT NULL CHECK (min_days BETWEEN 7 AND 90),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS tattoo_settings_uma_ativa ON tattoo_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS patient_tattoos (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('tatuagem','maquiagem_definitiva')),
  region             text NOT NULL CHECK (length(btrim(region)) BETWEEN 2 AND 80),
  done_on            date NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE INDEX IF NOT EXISTS patient_tattoos_ix ON patient_tattoos (tenant_id, patient_id) WHERE active;

-- travas: configuração, regra e cadastro só desativados (201); DUM só inserção (204); dose só cancelada (210)
DROP TRIGGER IF EXISTS barium_settings_guarda ON barium_settings;
CREATE TRIGGER barium_settings_guarda BEFORE UPDATE ON barium_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS radioiodine_doses_guarda ON radioiodine_doses;
CREATE TRIGGER radioiodine_doses_guarda BEFORE UPDATE ON radioiodine_doses FOR EACH ROW EXECUTE FUNCTION periodo_so_cancela();
DROP TRIGGER IF EXISTS menstrual_window_rules_guarda ON menstrual_window_rules;
CREATE TRIGGER menstrual_window_rules_guarda BEFORE UPDATE ON menstrual_window_rules FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS patient_menstrual_dates_guarda ON patient_menstrual_dates;
CREATE TRIGGER patient_menstrual_dates_guarda BEFORE UPDATE ON patient_menstrual_dates FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS tattoo_settings_guarda ON tattoo_settings;
CREATE TRIGGER tattoo_settings_guarda BEFORE UPDATE ON tattoo_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS patient_tattoos_guarda ON patient_tattoos;
CREATE TRIGGER patient_tattoos_guarda BEFORE UPDATE ON patient_tattoos FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['barium_settings', 'radioiodine_doses', 'menstrual_window_rules', 'patient_menstrual_dates', 'tattoo_settings', 'patient_tattoos'] LOOP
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
      FOREACH t IN ARRAY ARRAY['barium_settings', 'radioiodine_doses', 'menstrual_window_rules', 'patient_menstrual_dates', 'tattoo_settings', 'patient_tattoos'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
