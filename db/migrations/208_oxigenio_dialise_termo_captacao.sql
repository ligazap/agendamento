-- =====================================================================================
-- 208 · Oxigênio no exame (ADR-252), paciente em diálise (ADR-253), termo do contraste (ADR-254)
-- e sala de captação do PET (ADR-255)
--  - rooms.oxygen_point e patient_oxygen: salas com ponto de oxigênio e pacientes em oxigenoterapia.
--  - dialysis_exam_settings: horário de cada turno da hemodiálise e a margem antes e depois.
--  - contrast_consent_settings / contrast_consents: validade do termo e os termos assinados.
--  - pet_uptake_settings: poltronas de captação e o tempo de repouso depois da injeção.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS oxygen_point boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS patient_oxygen (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  flow_lpm           numeric(3,1) NOT NULL CHECK (flow_lpm BETWEEN 0.5 AND 15),
  device             text NOT NULL CHECK (device IN ('cateter','mascara','concentrador')),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_oxygen_ux ON patient_oxygen (tenant_id, patient_id) WHERE active;

CREATE TABLE IF NOT EXISTS dialysis_exam_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  shift1_start       time NOT NULL,
  shift2_start       time NOT NULL,
  shift3_start       time NOT NULL,
  margin_minutes     smallint NOT NULL CHECK (margin_minutes BETWEEN 0 AND 180),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (shift1_start < shift2_start AND shift2_start < shift3_start),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS dialysis_exam_settings_uma_ativa ON dialysis_exam_settings (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS contrast_consent_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  validity_months    smallint NOT NULL CHECK (validity_months BETWEEN 1 AND 24),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS contrast_consent_settings_uma_ativa ON contrast_consent_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS contrast_consents (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  contrast           text NOT NULL CHECK (contrast IN ('iodado','gadolinio')),
  channel            text NOT NULL CHECK (channel IN ('papel','eletronico')),
  signed_by          text NOT NULL CHECK (length(btrim(signed_by)) BETWEEN 3 AND 120),   -- paciente ou responsável
  relationship       text CHECK (relationship IS NULL OR length(btrim(relationship)) BETWEEN 3 AND 60),
  valid_until        date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS contrast_consents_patient_ix ON contrast_consents (tenant_id, patient_id, contrast, valid_until DESC);

CREATE TABLE IF NOT EXISTS pet_uptake_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  chairs             smallint NOT NULL CHECK (chairs BETWEEN 1 AND 20),
  uptake_minutes     smallint NOT NULL CHECK (uptake_minutes BETWEEN 30 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pet_uptake_settings_uma_ativa ON pet_uptake_settings (tenant_id) WHERE active;

-- cadastro e configurações: só desativados (migration 201); termo: só inserção (migration 204)
DROP TRIGGER IF EXISTS patient_oxygen_guarda ON patient_oxygen;
CREATE TRIGGER patient_oxygen_guarda BEFORE UPDATE ON patient_oxygen FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS dialysis_exam_settings_guarda ON dialysis_exam_settings;
CREATE TRIGGER dialysis_exam_settings_guarda BEFORE UPDATE ON dialysis_exam_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS contrast_consent_settings_guarda ON contrast_consent_settings;
CREATE TRIGGER contrast_consent_settings_guarda BEFORE UPDATE ON contrast_consent_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS pet_uptake_settings_guarda ON pet_uptake_settings;
CREATE TRIGGER pet_uptake_settings_guarda BEFORE UPDATE ON pet_uptake_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS contrast_consents_guarda ON contrast_consents;
CREATE TRIGGER contrast_consents_guarda BEFORE UPDATE ON contrast_consents FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['patient_oxygen', 'dialysis_exam_settings', 'contrast_consent_settings', 'contrast_consents', 'pet_uptake_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON patient_oxygen, dialysis_exam_settings, contrast_consent_settings, contrast_consents, pet_uptake_settings TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['patient_oxygen', 'dialysis_exam_settings', 'contrast_consent_settings', 'contrast_consents', 'pet_uptake_settings'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
