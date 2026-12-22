-- =====================================================================================
-- 219 · Angio-TC coronária (ADR-296), acompanhante na RM (ADR-297), gerador de tecnécio (ADR-298)
-- e QC do ativímetro (ADR-299)
--  - coronary_cta_procedures e coronary_hr_checks: FC alvo por procedimento e as aferições com o betabloqueador.
--  - mri_companion_screenings: triagem de segurança de quem entra na sala de RM com o paciente.
--  - tc_generators e tc_elutions: geradores Mo-99/Tc-99m e as eluições com o teste de molibdênio.
--  - dose_calibrators e dose_calibrator_tests: ativímetros e os testes de controle de qualidade.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS coronary_cta_procedures (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  target_hr          integer NOT NULL CHECK (target_hr BETWEEN 50 AND 80),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS coronary_cta_procedures_ux ON coronary_cta_procedures (tenant_id, procedure_id) WHERE active;

CREATE TABLE IF NOT EXISTS coronary_hr_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  heart_rate         integer NOT NULL CHECK (heart_rate BETWEEN 30 AND 200),
  beta_blocker       text NOT NULL CHECK (beta_blocker IN ('nenhum','metoprolol_oral','metoprolol_iv','ivabradina','esmolol')),
  dose_mg            numeric(6,2) CHECK (dose_mg IS NULL OR (dose_mg > 0 AND dose_mg <= 500)),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((beta_blocker = 'nenhum') = (dose_mg IS NULL)),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS coronary_hr_checks_ix ON coronary_hr_checks (tenant_id, appointment_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS mri_companion_screenings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 120),
  relationship       text CHECK (relationship IS NULL OR length(btrim(relationship)) BETWEEN 2 AND 40),
  pacemaker          boolean NOT NULL,
  implant            boolean NOT NULL,
  metal_fragments    boolean NOT NULL,
  pregnancy          boolean NOT NULL,
  objects_removed    boolean NOT NULL CHECK (objects_removed),
  result             text NOT NULL CHECK (result IN ('liberado','impedido')),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((result = 'impedido') = (pacemaker OR implant OR metal_fragments OR pregnancy)),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS mri_companion_screenings_ix ON mri_companion_screenings (tenant_id, appointment_id);

CREATE TABLE IF NOT EXISTS tc_generators (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  lot                text NOT NULL CHECK (length(btrim(lot)) BETWEEN 2 AND 40),
  manufacturer       text NOT NULL CHECK (length(btrim(manufacturer)) BETWEEN 2 AND 80),
  calibrated_mci     numeric(8,2) NOT NULL CHECK (calibrated_mci > 0 AND calibrated_mci <= 10000),
  calibrated_at      timestamptz NOT NULL,
  expires_on         date NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS tc_generators_lote_ux ON tc_generators (tenant_id, upper(btrim(lot))) WHERE active;

CREATE TABLE IF NOT EXISTS dose_calibrators (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 80),
  serial             text NOT NULL CHECK (length(btrim(serial)) BETWEEN 2 AND 40),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS dose_calibrators_serie_ux ON dose_calibrators (tenant_id, upper(btrim(serial))) WHERE active;

CREATE TABLE IF NOT EXISTS dose_calibrator_tests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  calibrator_id      uuid NOT NULL,
  test_type          text NOT NULL CHECK (test_type IN ('constancia','exatidao','linearidade','geometria')),
  result             text NOT NULL CHECK (result IN ('aprovado','reprovado')),
  deviation_pct      numeric(6,2) CHECK (deviation_pct IS NULL OR abs(deviation_pct) <= 100),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  tested_on          date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (result = 'aprovado' OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, calibrator_id) REFERENCES dose_calibrators(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS dose_calibrator_tests_ix ON dose_calibrator_tests (tenant_id, calibrator_id, test_type, tested_on DESC, recorded_at DESC);

CREATE TABLE IF NOT EXISTS tc_elutions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  generator_id       uuid NOT NULL,
  calibrator_id      uuid NOT NULL,
  activity_mci       numeric(8,2) NOT NULL CHECK (activity_mci > 0 AND activity_mci <= 10000),
  mo99_uci           numeric(10,3) NOT NULL CHECK (mo99_uci >= 0),
  volume_ml          numeric(6,2) NOT NULL CHECK (volume_ml > 0 AND volume_ml <= 100),
  alumina_ok         boolean NOT NULL,
  released           boolean NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (released = (alumina_ok AND mo99_uci <= 0.15 * activity_mci)),
  FOREIGN KEY (tenant_id, generator_id) REFERENCES tc_generators(tenant_id, id),
  FOREIGN KEY (tenant_id, calibrator_id) REFERENCES dose_calibrators(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS tc_elutions_ix ON tc_elutions (tenant_id, generator_id, recorded_at DESC);

DROP TRIGGER IF EXISTS coronary_cta_procedures_guarda ON coronary_cta_procedures;
CREATE TRIGGER coronary_cta_procedures_guarda BEFORE UPDATE ON coronary_cta_procedures FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS coronary_hr_checks_guarda ON coronary_hr_checks;
CREATE TRIGGER coronary_hr_checks_guarda BEFORE UPDATE ON coronary_hr_checks FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS mri_companion_screenings_guarda ON mri_companion_screenings;
CREATE TRIGGER mri_companion_screenings_guarda BEFORE UPDATE ON mri_companion_screenings FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS tc_generators_guarda ON tc_generators;
CREATE TRIGGER tc_generators_guarda BEFORE UPDATE ON tc_generators FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS dose_calibrators_guarda ON dose_calibrators;
CREATE TRIGGER dose_calibrators_guarda BEFORE UPDATE ON dose_calibrators FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS dose_calibrator_tests_guarda ON dose_calibrator_tests;
CREATE TRIGGER dose_calibrator_tests_guarda BEFORE UPDATE ON dose_calibrator_tests FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS tc_elutions_guarda ON tc_elutions;
CREATE TRIGGER tc_elutions_guarda BEFORE UPDATE ON tc_elutions FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['coronary_cta_procedures', 'coronary_hr_checks', 'mri_companion_screenings', 'tc_generators', 'dose_calibrators', 'dose_calibrator_tests', 'tc_elutions'] LOOP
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
      FOREACH t IN ARRAY ARRAY['coronary_cta_procedures', 'coronary_hr_checks', 'mri_companion_screenings', 'tc_generators', 'dose_calibrators', 'dose_calibrator_tests', 'tc_elutions'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
