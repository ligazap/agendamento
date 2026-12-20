-- =====================================================================================
-- 209 · Dose do contraste (ADR-256), extravasamento (ADR-257), prótese mamária (ADR-258)
-- e sensor de glicose (ADR-259)
--  - contrast_dose_settings / contrast_doses: mL/kg e teto por contraste; a dose aplicada em cada exame.
--  - contrast_extravasations / extravasation_followups: o extravasamento e o retorno da enfermagem.
--  - breast_implant_settings / patient_breast_implants: minutos extras da mamografia e as pacientes com prótese.
--  - patient_glucose_devices / glucose_device_checks: sensor ou bomba de insulina e a conferência no check-in.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS contrast_dose_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  iodinated_ml_kg    numeric(3,2) NOT NULL CHECK (iodinated_ml_kg BETWEEN 0.5 AND 3),
  iodinated_max_ml   smallint NOT NULL CHECK (iodinated_max_ml BETWEEN 30 AND 200),
  gadolinium_ml_kg   numeric(3,2) NOT NULL CHECK (gadolinium_ml_kg BETWEEN 0.05 AND 0.5),
  gadolinium_max_ml  smallint NOT NULL CHECK (gadolinium_max_ml BETWEEN 5 AND 40),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS contrast_dose_settings_uma_ativa ON contrast_dose_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS contrast_doses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  contrast           text NOT NULL CHECK (contrast IN ('iodado','gadolinio')),
  weight_kg          numeric(5,1) NOT NULL CHECK (weight_kg BETWEEN 2 AND 350),
  volume_ml          numeric(5,1) NOT NULL CHECK (volume_ml BETWEEN 1 AND 500),
  recommended_ml     numeric(5,1) NOT NULL,
  above              boolean NOT NULL,
  justification      text CHECK (justification IS NULL OR length(btrim(justification)) BETWEEN 5 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  CHECK (NOT above OR justification IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS contrast_extravasations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  contrast           text NOT NULL CHECK (contrast IN ('iodado','gadolinio')),
  volume_ml          numeric(5,1) NOT NULL CHECK (volume_ml BETWEEN 1 AND 300),
  site               text NOT NULL CHECK (length(btrim(site)) BETWEEN 3 AND 120),
  severity           text NOT NULL CHECK (severity IN ('leve','moderada','grave')),
  measures           text[] NOT NULL CHECK (cardinality(measures) BETWEEN 1 AND 5),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  follow_up_due      timestamptz NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  CHECK (measures <@ ARRAY['compressa_fria','elevacao','avaliacao_medica','cirurgia_plastica']::text[]),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE TABLE IF NOT EXISTS extravasation_followups (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  extravasation_id   uuid NOT NULL,
  outcome            text NOT NULL CHECK (outcome IN ('melhora','estavel','piora')),
  channel            text NOT NULL CHECK (channel IN ('telefone','presencial','whatsapp')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, extravasation_id) REFERENCES contrast_extravasations(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS extravasation_followups_ix ON extravasation_followups (tenant_id, extravasation_id, recorded_at);

CREATE TABLE IF NOT EXISTS breast_implant_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  extra_minutes      smallint NOT NULL CHECK (extra_minutes BETWEEN 5 AND 40),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS breast_implant_settings_uma_ativa ON breast_implant_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS patient_breast_implants (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  side               text NOT NULL CHECK (side IN ('bilateral','direita','esquerda')),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_breast_implants_ux ON patient_breast_implants (tenant_id, patient_id) WHERE active;

CREATE TABLE IF NOT EXISTS patient_glucose_devices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  device             text NOT NULL CHECK (device IN ('sensor','bomba','sensor_bomba')),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_glucose_devices_ux ON patient_glucose_devices (tenant_id, patient_id) WHERE active;
CREATE TABLE IF NOT EXISTS glucose_device_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  outcome            text NOT NULL CHECK (outcome IN ('retirado','nao_usa_hoje','mantido_liberado')),
  physician          text CHECK (physician IS NULL OR length(btrim(physician)) BETWEEN 3 AND 120),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  CHECK (outcome <> 'mantido_liberado' OR physician IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);

-- cadastros e configurações: só desativados (migration 201); registros: só inserção (migration 204)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contrast_dose_settings', 'breast_implant_settings', 'patient_breast_implants', 'patient_glucose_devices'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION regra_so_desativa()', t || '_guarda', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['contrast_doses', 'contrast_extravasations', 'extravasation_followups', 'glucose_device_checks'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_insercao()', t || '_guarda', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['contrast_dose_settings', 'contrast_doses', 'contrast_extravasations', 'extravasation_followups', 'breast_implant_settings',
                           'patient_breast_implants', 'patient_glucose_devices', 'glucose_device_checks'] LOOP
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
      FOREACH t IN ARRAY ARRAY['contrast_dose_settings', 'contrast_doses', 'contrast_extravasations', 'extravasation_followups', 'breast_implant_settings',
                               'patient_breast_implants', 'patient_glucose_devices', 'glucose_device_checks'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
