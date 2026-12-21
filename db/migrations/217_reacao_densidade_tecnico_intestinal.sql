-- =====================================================================================
-- 217 · Reação ao contraste (ADR-288), densidade mamária (ADR-289), habilitação do técnico
-- (ADR-290) e preparo intestinal (ADR-291)
--  - contrast_reactions: a reação no exame (gravidade, sintomas, tratamento, desfecho).
--  - breast_density_records e breast_density_notices: densidade da mamografia e o aviso ao paciente.
--  - technologist_settings, technologists, technologist_qualifications e exam_technologists.
--  - bowel_prep_procedures, bowel_preps e bowel_prep_checks: regra, prescrição e conferência.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS contrast_reactions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  contrast           text NOT NULL CHECK (contrast IN ('iodado','gadolinio','outro')),
  severity           text NOT NULL CHECK (severity IN ('leve','moderada','grave')),
  symptoms           text NOT NULL CHECK (length(btrim(symptoms)) BETWEEN 5 AND 300),
  treatment          text CHECK (treatment IS NULL OR length(btrim(treatment)) BETWEEN 3 AND 300),
  outcome            text NOT NULL CHECK (outcome IN ('alta','observacao_prolongada','transferencia')),
  physician          text NOT NULL CHECK (length(btrim(physician)) BETWEEN 3 AND 120),
  allergy_id         uuid,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  CHECK (severity = 'leve' OR treatment IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, allergy_id) REFERENCES patient_allergies(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS breast_density_records (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  category           text NOT NULL CHECK (category IN ('a','b','c','d')),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS breast_density_notices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  record_id          uuid NOT NULL,
  channel            text NOT NULL CHECK (channel IN ('portal','whatsapp','impresso','presencial')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, record_id),
  FOREIGN KEY (tenant_id, record_id) REFERENCES breast_density_records(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS technologist_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  modalities         text[] NOT NULL CHECK (cardinality(modalities) BETWEEN 1 AND 5
                       AND modalities <@ ARRAY['pet_ct','tomografia','ressonancia','ultrassom','mamografia']),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS technologist_settings_uma_ativa ON technologist_settings (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS technologists (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 120),
  registration       text NOT NULL CHECK (length(btrim(registration)) BETWEEN 3 AND 30),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS technologists_registro_ux ON technologists (tenant_id, upper(btrim(registration))) WHERE active;

CREATE TABLE IF NOT EXISTS technologist_qualifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  technologist_id    uuid NOT NULL,
  modality           text NOT NULL CHECK (modality IN ('pet_ct','tomografia','ressonancia','ultrassom','mamografia')),
  valid_until        date NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, technologist_id) REFERENCES technologists(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS technologist_qualifications_ux ON technologist_qualifications (tenant_id, technologist_id, modality) WHERE active;

CREATE TABLE IF NOT EXISTS exam_technologists (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  technologist_id    uuid NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, technologist_id) REFERENCES technologists(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS bowel_prep_procedures (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS bowel_prep_procedures_ux ON bowel_prep_procedures (tenant_id, procedure_id) WHERE active;

CREATE TABLE IF NOT EXISTS bowel_preps (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  regimen            text NOT NULL CHECK (regimen IN ('peg','picossulfato','manitol','bisacodil','dieta')),
  instructions       text NOT NULL CHECK (length(btrim(instructions)) BETWEEN 5 AND 500),
  prescriber         text NOT NULL CHECK (length(btrim(prescriber)) BETWEEN 3 AND 120),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bowel_preps_ix ON bowel_preps (tenant_id, appointment_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS bowel_prep_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  result             text NOT NULL CHECK (result IN ('adequado','parcial','inadequado')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (result = 'adequado' OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bowel_prep_checks_ix ON bowel_prep_checks (tenant_id, appointment_id, recorded_at DESC);

DROP TRIGGER IF EXISTS contrast_reactions_guarda ON contrast_reactions;
CREATE TRIGGER contrast_reactions_guarda BEFORE UPDATE ON contrast_reactions FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS breast_density_records_guarda ON breast_density_records;
CREATE TRIGGER breast_density_records_guarda BEFORE UPDATE ON breast_density_records FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS breast_density_notices_guarda ON breast_density_notices;
CREATE TRIGGER breast_density_notices_guarda BEFORE UPDATE ON breast_density_notices FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS technologist_settings_guarda ON technologist_settings;
CREATE TRIGGER technologist_settings_guarda BEFORE UPDATE ON technologist_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS technologists_guarda ON technologists;
CREATE TRIGGER technologists_guarda BEFORE UPDATE ON technologists FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS technologist_qualifications_guarda ON technologist_qualifications;
CREATE TRIGGER technologist_qualifications_guarda BEFORE UPDATE ON technologist_qualifications FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS exam_technologists_guarda ON exam_technologists;
CREATE TRIGGER exam_technologists_guarda BEFORE UPDATE ON exam_technologists FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS bowel_prep_procedures_guarda ON bowel_prep_procedures;
CREATE TRIGGER bowel_prep_procedures_guarda BEFORE UPDATE ON bowel_prep_procedures FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS bowel_preps_guarda ON bowel_preps;
CREATE TRIGGER bowel_preps_guarda BEFORE UPDATE ON bowel_preps FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS bowel_prep_checks_guarda ON bowel_prep_checks;
CREATE TRIGGER bowel_prep_checks_guarda BEFORE UPDATE ON bowel_prep_checks FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contrast_reactions', 'breast_density_records', 'breast_density_notices', 'technologist_settings', 'technologists', 'technologist_qualifications', 'exam_technologists', 'bowel_prep_procedures', 'bowel_preps', 'bowel_prep_checks'] LOOP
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
      FOREACH t IN ARRAY ARRAY['contrast_reactions', 'breast_density_records', 'breast_density_notices', 'technologist_settings', 'technologists', 'technologist_qualifications', 'exam_technologists', 'bowel_prep_procedures', 'bowel_preps', 'bowel_prep_checks'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
