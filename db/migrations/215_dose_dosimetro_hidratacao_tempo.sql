-- =====================================================================================
-- 215 · Dose do exame e nível de referência (ADR-280), dosímetro da equipe (ADR-281),
-- hidratação antes do contraste (ADR-282) e tempo de laudo (ADR-283)
--  - dose_reference_levels e exam_doses: nível de referência por procedimento e a dose de cada exame.
--  - dosimetry_settings e dosimeter_readings: limite anual, nível de investigação e as leituras mensais.
--  - contrast_hydration_settings e contrast_hydrations: corte da filtração e o protocolo de hidratação.
--  - report_tat_targets: meta de horas do laudo por modalidade.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS dose_reference_levels (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  metric             text NOT NULL CHECK (metric IN ('ctdi_vol','dlp','dap','agd','atividade')),
  reference_value    numeric(10,2) NOT NULL CHECK (reference_value > 0),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS dose_reference_levels_ux ON dose_reference_levels (tenant_id, procedure_id, metric) WHERE active;

CREATE TABLE IF NOT EXISTS exam_doses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  metric             text NOT NULL CHECK (metric IN ('ctdi_vol','dlp','dap','agd','atividade')),
  value              numeric(10,2) NOT NULL CHECK (value > 0),
  reference_value    numeric(10,2),
  above_reference    boolean NOT NULL DEFAULT false,
  justification      text CHECK (justification IS NULL OR length(btrim(justification)) BETWEEN 5 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id, metric),
  CHECK (NOT above_reference OR justification IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS dosimetry_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  annual_limit_msv   numeric(5,2) NOT NULL CHECK (annual_limit_msv BETWEEN 1 AND 50),
  investigation_msv  numeric(5,2) NOT NULL CHECK (investigation_msv BETWEEN 0.1 AND 10),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS dosimetry_settings_uma_ativa ON dosimetry_settings (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS dosimeter_readings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  worker             text NOT NULL CHECK (length(btrim(worker)) BETWEEN 3 AND 120),
  worker_role        text NOT NULL CHECK (length(btrim(worker_role)) BETWEEN 3 AND 60),
  month              date NOT NULL CHECK (extract(day FROM month) = 1),
  dose_msv           numeric(6,2) NOT NULL CHECK (dose_msv BETWEEN 0 AND 100),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS dosimeter_readings_ux ON dosimeter_readings (tenant_id, lower(btrim(worker)), month);

CREATE TABLE IF NOT EXISTS contrast_hydration_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  egfr_below         numeric(4,1) NOT NULL CHECK (egfr_below BETWEEN 30 AND 60),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS contrast_hydration_settings_uma_ativa ON contrast_hydration_settings (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS contrast_hydrations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  protocol           text NOT NULL CHECK (protocol IN ('soro_fisiologico_iv','bicarbonato_iv','oral','dispensada')),
  volume_ml          smallint CHECK (volume_ml IS NULL OR volume_ml BETWEEN 100 AND 3000),
  physician          text NOT NULL CHECK (length(btrim(physician)) BETWEEN 3 AND 120),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (protocol = 'dispensada' OR volume_ml IS NOT NULL),
  CHECK (protocol <> 'dispensada' OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS contrast_hydrations_ix ON contrast_hydrations (tenant_id, appointment_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS report_tat_targets (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  modality           text NOT NULL CHECK (modality IN ('pet_ct','tomografia','ressonancia','ultrassom','mamografia','outros')),
  target_hours       smallint NOT NULL CHECK (target_hours BETWEEN 1 AND 720),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS report_tat_targets_ux ON report_tat_targets (tenant_id, modality) WHERE active;

DROP TRIGGER IF EXISTS dose_reference_levels_guarda ON dose_reference_levels;
CREATE TRIGGER dose_reference_levels_guarda BEFORE UPDATE ON dose_reference_levels FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS exam_doses_guarda ON exam_doses;
CREATE TRIGGER exam_doses_guarda BEFORE UPDATE ON exam_doses FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS dosimetry_settings_guarda ON dosimetry_settings;
CREATE TRIGGER dosimetry_settings_guarda BEFORE UPDATE ON dosimetry_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS dosimeter_readings_guarda ON dosimeter_readings;
CREATE TRIGGER dosimeter_readings_guarda BEFORE UPDATE ON dosimeter_readings FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS contrast_hydration_settings_guarda ON contrast_hydration_settings;
CREATE TRIGGER contrast_hydration_settings_guarda BEFORE UPDATE ON contrast_hydration_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS contrast_hydrations_guarda ON contrast_hydrations;
CREATE TRIGGER contrast_hydrations_guarda BEFORE UPDATE ON contrast_hydrations FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS report_tat_targets_guarda ON report_tat_targets;
CREATE TRIGGER report_tat_targets_guarda BEFORE UPDATE ON report_tat_targets FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dose_reference_levels', 'exam_doses', 'dosimetry_settings', 'dosimeter_readings', 'contrast_hydration_settings', 'contrast_hydrations', 'report_tat_targets'] LOOP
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
      FOREACH t IN ARRAY ARRAY['dose_reference_levels', 'exam_doses', 'dosimetry_settings', 'dosimeter_readings', 'contrast_hydration_settings', 'contrast_hydrations', 'report_tat_targets'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
