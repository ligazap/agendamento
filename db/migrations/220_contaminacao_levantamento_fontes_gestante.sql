-- =====================================================================================
-- 220 · Contaminação radioativa (ADR-300), levantamento radiométrico (ADR-301), fontes seladas
-- (ADR-302) e trabalhadora gestante (ADR-303)
--  - radiation_spills e spill_wipe_tests: ocorrência, descontaminação e o teste de esfregaço.
--  - survey_points e survey_measurements: pontos de medição com a classe da área e as medições.
--  - sealed_sources e sealed_source_leak_tests: inventário das fontes e o teste de fuga.
--  - pregnant_workers e pregnant_worker_doses: declaração de gravidez e a dose do dosímetro abdominal.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS radiation_spills (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  location           text NOT NULL CHECK (length(btrim(location)) BETWEEN 2 AND 80),
  radionuclide       text NOT NULL CHECK (radionuclide IN ('f18','tc99m','ga68','i131','lu177','outro')),
  kind               text NOT NULL CHECK (kind IN ('derramamento','superficie','pessoal')),
  description        text NOT NULL CHECK (length(btrim(description)) BETWEEN 5 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS radiation_spills_ix ON radiation_spills (tenant_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS spill_wipe_tests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  spill_id           uuid NOT NULL,
  action             text NOT NULL CHECK (length(btrim(action)) BETWEEN 3 AND 300),
  measured_bqcm2     numeric(10,3) NOT NULL CHECK (measured_bqcm2 >= 0),
  released           boolean NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (released = (measured_bqcm2 <= 3)),
  FOREIGN KEY (tenant_id, spill_id) REFERENCES radiation_spills(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS spill_wipe_tests_ix ON spill_wipe_tests (tenant_id, spill_id, recorded_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS spill_wipe_tests_liberada_ux ON spill_wipe_tests (tenant_id, spill_id) WHERE released;

CREATE TABLE IF NOT EXISTS survey_points (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 80),
  area_class         text NOT NULL CHECK (area_class IN ('controlada','supervisionada','livre')),
  frequency_days     integer NOT NULL CHECK (frequency_days BETWEEN 7 AND 365),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS survey_points_nome_ux ON survey_points (tenant_id, lower(btrim(name))) WHERE active;

CREATE TABLE IF NOT EXISTS survey_measurements (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  point_id           uuid NOT NULL,
  rate_usvh          numeric(10,3) NOT NULL CHECK (rate_usvh >= 0),
  limit_usvh         numeric(6,2) NOT NULL CHECK (limit_usvh > 0),
  instrument         text NOT NULL CHECK (length(btrim(instrument)) BETWEEN 2 AND 80),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  measured_on        date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (rate_usvh <= limit_usvh OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, point_id) REFERENCES survey_points(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS survey_measurements_ix ON survey_measurements (tenant_id, point_id, measured_on DESC, recorded_at DESC);

CREATE TABLE IF NOT EXISTS sealed_sources (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (length(btrim(code)) BETWEEN 2 AND 30),
  radionuclide       text NOT NULL CHECK (radionuclide IN ('cs137','co57','ba133','ge68','na22')),
  serial             text NOT NULL CHECK (length(btrim(serial)) BETWEEN 2 AND 40),
  activity_mbq       numeric(12,3) NOT NULL CHECK (activity_mbq > 0),
  reference_date     date NOT NULL,
  location           text NOT NULL CHECK (length(btrim(location)) BETWEEN 2 AND 80),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS sealed_sources_codigo_ux ON sealed_sources (tenant_id, upper(btrim(code))) WHERE active;

CREATE TABLE IF NOT EXISTS sealed_source_leak_tests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  source_id          uuid NOT NULL,
  measured_bq        numeric(10,3) NOT NULL CHECK (measured_bq >= 0),
  result             text NOT NULL CHECK (result IN ('aprovado','reprovado')),
  tested_on          date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((result = 'aprovado') = (measured_bq <= 185)),
  FOREIGN KEY (tenant_id, source_id) REFERENCES sealed_sources(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS sealed_source_leak_tests_ix ON sealed_source_leak_tests (tenant_id, source_id, tested_on DESC, recorded_at DESC);

CREATE TABLE IF NOT EXISTS pregnant_workers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  worker_name        text NOT NULL CHECK (length(btrim(worker_name)) BETWEEN 3 AND 120),
  job_role           text NOT NULL CHECK (length(btrim(job_role)) BETWEEN 2 AND 60),
  dosimeter_code     text NOT NULL CHECK (length(btrim(dosimeter_code)) BETWEEN 2 AND 40),
  declared_on        date NOT NULL,
  due_date           date NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (due_date > declared_on AND due_date <= declared_on + 300),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pregnant_workers_ux ON pregnant_workers (tenant_id, lower(btrim(worker_name))) WHERE active;

CREATE TABLE IF NOT EXISTS pregnant_worker_doses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  worker_id          uuid NOT NULL,
  month              date NOT NULL CHECK (extract(day FROM month) = 1),
  dose_msv           numeric(6,3) NOT NULL CHECK (dose_msv >= 0 AND dose_msv <= 50),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, worker_id, month),
  FOREIGN KEY (tenant_id, worker_id) REFERENCES pregnant_workers(tenant_id, id)
);

DROP TRIGGER IF EXISTS radiation_spills_guarda ON radiation_spills;
CREATE TRIGGER radiation_spills_guarda BEFORE UPDATE ON radiation_spills FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS spill_wipe_tests_guarda ON spill_wipe_tests;
CREATE TRIGGER spill_wipe_tests_guarda BEFORE UPDATE ON spill_wipe_tests FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS survey_points_guarda ON survey_points;
CREATE TRIGGER survey_points_guarda BEFORE UPDATE ON survey_points FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS survey_measurements_guarda ON survey_measurements;
CREATE TRIGGER survey_measurements_guarda BEFORE UPDATE ON survey_measurements FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS sealed_sources_guarda ON sealed_sources;
CREATE TRIGGER sealed_sources_guarda BEFORE UPDATE ON sealed_sources FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS sealed_source_leak_tests_guarda ON sealed_source_leak_tests;
CREATE TRIGGER sealed_source_leak_tests_guarda BEFORE UPDATE ON sealed_source_leak_tests FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS pregnant_workers_guarda ON pregnant_workers;
CREATE TRIGGER pregnant_workers_guarda BEFORE UPDATE ON pregnant_workers FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS pregnant_worker_doses_guarda ON pregnant_worker_doses;
CREATE TRIGGER pregnant_worker_doses_guarda BEFORE UPDATE ON pregnant_worker_doses FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['radiation_spills', 'spill_wipe_tests', 'survey_points', 'survey_measurements', 'sealed_sources', 'sealed_source_leak_tests', 'pregnant_workers', 'pregnant_worker_doses'] LOOP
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
      FOREACH t IN ARRAY ARRAY['radiation_spills', 'spill_wipe_tests', 'survey_points', 'survey_measurements', 'sealed_sources', 'sealed_source_leak_tests', 'pregnant_workers', 'pregnant_worker_doses'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
