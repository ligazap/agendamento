-- =====================================================================================
-- 227 · Comissão de óbitos (ADR-334), revisão de prontuários (ADR-335), credenciamento do corpo clínico (ADR-336),
-- educação continuada (ADR-337), saúde ocupacional (ADR-338) e acidente com material biológico (ADR-339)
--  - death_reviews.  - record_reviews.  - clinical_credentials.  - staff_members, education_sessions e education_attendance.
--  - occupational_exams e staff_vaccinations.  - biological_exposures e exposure_followups.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS death_reviews (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  death_id           uuid NOT NULL,
  classification     text NOT NULL CHECK (classification IN ('evitavel','possivelmente_evitavel','inevitavel')),
  factors            text[] NOT NULL DEFAULT '{}',
  conclusion         text NOT NULL CHECK (length(btrim(conclusion)) BETWEEN 10 AND 1000),
  recommendations    text CHECK (recommendations IS NULL OR length(btrim(recommendations)) BETWEEN 10 AND 1000),
  meeting_on         date NOT NULL,
  reviewed_by        text NOT NULL,
  reviewed_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, death_id),
  CHECK (classification = 'inevitavel' OR recommendations IS NOT NULL),
  FOREIGN KEY (tenant_id, death_id) REFERENCES patient_deaths(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS record_reviews (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  professional_id    uuid,
  items              jsonb NOT NULL CHECK (jsonb_typeof(items) = 'object'),
  compliance         numeric(4,1) NOT NULL CHECK (compliance BETWEEN 0 AND 100),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  reviewed_on        date NOT NULL,
  reviewed_by        text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (compliance = 100 OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS record_reviews_ix ON record_reviews (tenant_id, reviewed_on DESC);

CREATE TABLE IF NOT EXISTS clinical_credentials (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid NOT NULL,
  council_number     text NOT NULL CHECK (council_number ~ '^[A-Z]{2,6}-[A-Z]{2} [0-9]{2,8}$'),
  specialty          text NOT NULL CHECK (length(btrim(specialty)) BETWEEN 3 AND 80),
  rqe                text CHECK (rqe IS NULL OR rqe ~ '^[0-9]{1,8}$'),
  privileges         text[] NOT NULL CHECK (cardinality(privileges) >= 1),
  granted_on         date NOT NULL,
  expires_on         date NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (expires_on = granted_on + 730),
  CHECK (active = (deactivated_at IS NULL)),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS clinical_credentials_ativo_ux ON clinical_credentials (tenant_id, professional_id) WHERE active;

CREATE TABLE IF NOT EXISTS staff_members (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 120),
  job_role           text NOT NULL CHECK (length(btrim(job_role)) BETWEEN 2 AND 60),
  sector             text NOT NULL CHECK (length(btrim(sector)) BETWEEN 2 AND 60),
  admitted_on        date NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_members_nome_ux ON staff_members (tenant_id, lower(btrim(name))) WHERE active;

CREATE TABLE IF NOT EXISTS education_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  topic              text NOT NULL CHECK (length(btrim(topic)) BETWEEN 3 AND 120),
  instructor         text NOT NULL CHECK (length(btrim(instructor)) BETWEEN 3 AND 120),
  held_on            date NOT NULL,
  hours              numeric(4,1) NOT NULL CHECK (hours > 0 AND hours <= 40),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS education_sessions_ix ON education_sessions (tenant_id, held_on DESC);

CREATE TABLE IF NOT EXISTS education_attendance (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  session_id         uuid NOT NULL,
  staff_id           uuid NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, session_id, staff_id),
  FOREIGN KEY (tenant_id, session_id) REFERENCES education_sessions(tenant_id, id),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_members(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS occupational_exams (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  staff_id           uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('admissional','periodico','retorno','mudanca_funcao','demissional')),
  done_on            date NOT NULL,
  result             text NOT NULL CHECK (result IN ('apto','apto_restricao','inapto')),
  restriction        text CHECK (restriction IS NULL OR length(btrim(restriction)) BETWEEN 3 AND 300),
  physician          text NOT NULL CHECK (length(btrim(physician)) BETWEEN 3 AND 120),
  next_due           date,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((result = 'apto_restricao') = (restriction IS NOT NULL)),
  CHECK ((kind = 'demissional') = (next_due IS NULL) AND (next_due IS NULL OR next_due = done_on + 365)),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_members(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS occupational_exams_ix ON occupational_exams (tenant_id, staff_id, done_on DESC);

CREATE TABLE IF NOT EXISTS staff_vaccinations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  staff_id           uuid NOT NULL,
  vaccine            text NOT NULL CHECK (vaccine IN ('hepatite_b','dt','triplice_viral','influenza','covid')),
  dose               smallint NOT NULL CHECK (dose BETWEEN 1 AND 5),
  given_on           date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_members(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS staff_vaccinations_ix ON staff_vaccinations (tenant_id, staff_id, vaccine, given_on DESC);

CREATE TABLE IF NOT EXISTS biological_exposures (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  staff_id           uuid NOT NULL,
  occurred_at        timestamptz NOT NULL,
  exposure           text NOT NULL CHECK (exposure IN ('percutanea','mucosa','pele_nao_integra','pele_integra')),
  material           text NOT NULL CHECK (material IN ('sangue','fluido_com_sangue','outro_fluido')),
  description        text NOT NULL CHECK (length(btrim(description)) BETWEEN 5 AND 500),
  source_patient_id  uuid,
  source_hiv         text NOT NULL CHECK (source_hiv IN ('positivo','negativo','desconhecido')),
  source_hbv         text NOT NULL CHECK (source_hbv IN ('positivo','negativo','desconhecido')),
  source_hcv         text NOT NULL CHECK (source_hcv IN ('positivo','negativo','desconhecido')),
  risk               boolean NOT NULL,
  pep_recommended    boolean NOT NULL,
  cat_issued         boolean NOT NULL,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  pep_started_at     timestamptz,
  pep_declined       boolean,
  pep_by             text,
  UNIQUE (tenant_id, id),
  CHECK (risk = (exposure <> 'pele_integra' AND material <> 'outro_fluido')),
  CHECK (NOT pep_recommended OR risk),
  CHECK ((pep_by IS NULL) = (pep_declined IS NULL) AND (pep_started_at IS NOT NULL) = (pep_declined IS FALSE)),
  CHECK (pep_started_at IS NULL OR pep_started_at BETWEEN occurred_at AND occurred_at + interval '72 hours'),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_members(tenant_id, id),
  FOREIGN KEY (tenant_id, source_patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS biological_exposures_ix ON biological_exposures (tenant_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS exposure_followups (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  exposure_id        uuid NOT NULL,
  milestone          text NOT NULL CHECK (milestone IN ('6_semanas','3_meses','6_meses')),
  done_on            date NOT NULL,
  seroconversion     boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, exposure_id, milestone),
  CHECK (NOT seroconversion OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, exposure_id) REFERENCES biological_exposures(tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['death_reviews', 'record_reviews', 'education_sessions', 'education_attendance', 'occupational_exams', 'staff_vaccinations', 'exposure_followups'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_insercao()', t || '_guarda', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['clinical_credentials', 'staff_members'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION regra_so_desativa()', t || '_guarda', t);
  END LOOP;
  EXECUTE 'DROP TRIGGER IF EXISTS biological_exposures_guarda ON biological_exposures';
  EXECUTE 'CREATE TRIGGER biological_exposures_guarda BEFORE UPDATE ON biological_exposures FOR EACH ROW EXECUTE FUNCTION so_completa()';
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['death_reviews', 'record_reviews', 'clinical_credentials', 'staff_members', 'education_sessions', 'education_attendance', 'occupational_exams',
                           'staff_vaccinations', 'biological_exposures', 'exposure_followups'] LOOP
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
      FOREACH t IN ARRAY ARRAY['death_reviews', 'record_reviews', 'clinical_credentials', 'staff_members', 'education_sessions', 'education_attendance', 'occupational_exams',
                               'staff_vaccinations', 'biological_exposures', 'exposure_followups'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
