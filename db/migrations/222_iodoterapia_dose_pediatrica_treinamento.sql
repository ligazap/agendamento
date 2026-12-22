-- =====================================================================================
-- 222 · Preparo da iodoterapia (ADR-308), dose administrada (ADR-309), dose pediátrica (ADR-310) e
-- treinamento em radioproteção (ADR-311)
--  - iodine_prep_rules e iodine_therapy_preps: a regra que exige o preparo e o preparo conferido.
--  - administered_doses: atividade medida, resíduo e o desvio da prescrita, por agendamento.
--  - pediatric_dose_prescriptions: a atividade calculada pelo peso (EANM) e a prescrita.
--  - radiation_workers e radiation_trainings: a equipe exposta e os treinamentos anuais.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS iodine_prep_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS iodine_prep_rules_ativa_ux ON iodine_prep_rules (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS iodine_therapy_preps (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  planned_on         date NOT NULL,
  diet_start         date NOT NULL,
  tsh_method         text NOT NULL CHECK (tsh_method IN ('suspensao_levotiroxina','tsh_recombinante')),
  levothyroxine_stop date,
  tsh_value          numeric(6,1) CHECK (tsh_value IS NULL OR tsh_value >= 0),
  tsh_on             date,
  fertile            boolean NOT NULL,
  bhcg_on            date,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, patient_id, planned_on),
  CHECK (diet_start <= planned_on - 14),
  CHECK (tsh_method <> 'suspensao_levotiroxina' OR (levothyroxine_stop <= planned_on - 28 AND tsh_value >= 30 AND tsh_on BETWEEN planned_on - 7 AND planned_on)),
  CHECK (NOT fertile OR bhcg_on BETWEEN planned_on - 3 AND planned_on),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS administered_doses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  radiopharmaceutical text NOT NULL CHECK (length(btrim(radiopharmaceutical)) BETWEEN 2 AND 80),
  dose_calibrator_id uuid,
  prescribed_mbq     numeric(10,2) NOT NULL CHECK (prescribed_mbq > 0),
  syringe_mbq        numeric(10,2) NOT NULL CHECK (syringe_mbq > 0),
  residual_mbq       numeric(10,2) NOT NULL DEFAULT 0 CHECK (residual_mbq >= 0),
  net_mbq            numeric(10,2) NOT NULL,
  deviation_pct      numeric(7,1) NOT NULL,
  justification      text CHECK (justification IS NULL OR length(btrim(justification)) BETWEEN 3 AND 300),
  injected_at        timestamptz NOT NULL DEFAULT now(),
  recorded_by        text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  CHECK (residual_mbq < syringe_mbq AND net_mbq = syringe_mbq - residual_mbq),
  CHECK (abs(deviation_pct) <= 10 OR justification IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, dose_calibrator_id) REFERENCES dose_calibrators(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS administered_doses_ix ON administered_doses (tenant_id, injected_at DESC);

CREATE TABLE IF NOT EXISTS pediatric_dose_prescriptions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  agent              text NOT NULL CHECK (agent IN ('fdg','mdp','dmsa','mag3','maa','pertecnetato','mibg_i123','dotatate_ga68')),
  weight_kg          numeric(5,1) NOT NULL CHECK (weight_kg BETWEEN 1 AND 68),
  calculated_mbq     numeric(8,1) NOT NULL CHECK (calculated_mbq > 0),
  prescribed_mbq     numeric(8,1) NOT NULL CHECK (prescribed_mbq > 0),
  justification      text CHECK (justification IS NULL OR length(btrim(justification)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (abs(prescribed_mbq - calculated_mbq) <= calculated_mbq * 0.1 OR justification IS NOT NULL),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS pediatric_dose_prescriptions_ix ON pediatric_dose_prescriptions (tenant_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS radiation_workers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 120),
  job_role           text NOT NULL CHECK (length(btrim(job_role)) BETWEEN 2 AND 60),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS radiation_workers_nome_ux ON radiation_workers (tenant_id, lower(btrim(name))) WHERE active;

CREATE TABLE IF NOT EXISTS radiation_trainings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  worker_id          uuid NOT NULL,
  topic              text NOT NULL CHECK (length(btrim(topic)) BETWEEN 3 AND 120),
  hours              numeric(4,1) NOT NULL CHECK (hours BETWEEN 1 AND 80),
  trained_on         date NOT NULL,
  valid_until        date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (valid_until = trained_on + 365),
  FOREIGN KEY (tenant_id, worker_id) REFERENCES radiation_workers(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS radiation_trainings_ix ON radiation_trainings (tenant_id, worker_id, trained_on DESC);

DROP TRIGGER IF EXISTS iodine_prep_rules_guarda ON iodine_prep_rules;
CREATE TRIGGER iodine_prep_rules_guarda BEFORE UPDATE ON iodine_prep_rules FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS iodine_therapy_preps_guarda ON iodine_therapy_preps;
CREATE TRIGGER iodine_therapy_preps_guarda BEFORE UPDATE ON iodine_therapy_preps FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS administered_doses_guarda ON administered_doses;
CREATE TRIGGER administered_doses_guarda BEFORE UPDATE ON administered_doses FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS pediatric_dose_prescriptions_guarda ON pediatric_dose_prescriptions;
CREATE TRIGGER pediatric_dose_prescriptions_guarda BEFORE UPDATE ON pediatric_dose_prescriptions FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS radiation_workers_guarda ON radiation_workers;
CREATE TRIGGER radiation_workers_guarda BEFORE UPDATE ON radiation_workers FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS radiation_trainings_guarda ON radiation_trainings;
CREATE TRIGGER radiation_trainings_guarda BEFORE UPDATE ON radiation_trainings FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['iodine_prep_rules', 'iodine_therapy_preps', 'administered_doses', 'pediatric_dose_prescriptions', 'radiation_workers', 'radiation_trainings'] LOOP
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
      FOREACH t IN ARRAY ARRAY['iodine_prep_rules', 'iodine_therapy_preps', 'administered_doses', 'pediatric_dose_prescriptions', 'radiation_workers', 'radiation_trainings'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
