-- =====================================================================================
-- 243 · Chaves restritas, utilidades (energia, água e gás) e cessação do tabagismo (ADR-503 a ADR-512)
--  - key_catalog / key_loans (controle de chaves da rotina do setor, ADR-406) + key_holders: chave restrita só para quem
--    está na lista, documento e prazo de até 24 h na retirada, extravio e reposição (restrita: com a fechadura trocada).
--  - utility_meters / utility_readings: medidores, leitura acumulada em ordem, consumo do intervalo e por dia, média de
--    90 dias e desvio (mais de 30% acima) com justificativa; meta mensal opcional.
--  - smoking_cessation / smoking_followups: avaliação (Fagerström calculado no servidor), fase de motivação, tratamento
--    (medicamento só com prescritor), acompanhamentos com monóxido de carbono, abstinência de 4 semanas, recaída e desfecho.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================

-- chaves: o controle da rotina do setor (ADR-406, migration 232) ganha chave restrita, documento, prazo, extravio e reposição
ALTER TABLE key_catalog
  ADD COLUMN IF NOT EXISTS restricted  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS status      text NOT NULL DEFAULT 'ativa',
  ADD COLUMN IF NOT EXISTS status_note text,
  ADD COLUMN IF NOT EXISTS status_at   timestamptz;
ALTER TABLE key_catalog
  ADD CONSTRAINT key_catalog_status_chk CHECK (status IN ('ativa','extraviada')),
  ADD CONSTRAINT key_catalog_status_note_chk CHECK (status_note IS NULL OR length(status_note) BETWEEN 5 AND 300),
  ADD CONSTRAINT key_catalog_extraviada_chk CHECK (status = 'ativa' OR (status_note IS NOT NULL AND status_at IS NOT NULL));

CREATE TABLE IF NOT EXISTS key_holders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  key_id      uuid NOT NULL REFERENCES key_catalog(id),
  person      text NOT NULL CHECK (length(person) BETWEEN 3 AND 120),
  active      boolean NOT NULL DEFAULT true,
  granted_by  text NOT NULL,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  revoked_by  text,
  revoked_at  timestamptz,
  CHECK (active = (revoked_at IS NULL) AND (revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS key_holders_ativo_ux ON key_holders (key_id, lower(person)) WHERE active;

ALTER TABLE key_loans
  ADD COLUMN IF NOT EXISTS holder_doc text,
  ADD COLUMN IF NOT EXISTS due_at     timestamptz,
  ADD COLUMN IF NOT EXISTS lost       boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS note       text;
ALTER TABLE key_loans
  ADD CONSTRAINT key_loans_doc_chk CHECK (holder_doc IS NULL OR holder_doc ~ '^[0-9A-Za-z]{4}$'),
  ADD CONSTRAINT key_loans_prazo_chk CHECK (due_at IS NULL OR (due_at > taken_at AND due_at <= taken_at + interval '24 hours')),
  ADD CONSTRAINT key_loans_note_chk CHECK (note IS NULL OR length(note) BETWEEN 5 AND 300),
  ADD CONSTRAINT key_loans_extravio_chk CHECK (NOT lost OR (returned_at IS NOT NULL AND note IS NOT NULL));

CREATE TABLE IF NOT EXISTS utility_meters (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL CHECK (code ~ '^[A-Z0-9-]{2,16}$'),
  kind           text NOT NULL CHECK (kind IN ('energia','agua','gas')),
  location       text NOT NULL CHECK (length(location) BETWEEN 2 AND 80),
  monthly_target numeric(14,3) CHECK (monthly_target IS NULL OR monthly_target > 0),
  active         boolean NOT NULL DEFAULT true,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS utility_meters_code_ux ON utility_meters (tenant_id, code);

CREATE TABLE IF NOT EXISTS utility_readings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  meter_id      uuid NOT NULL REFERENCES utility_meters(id),
  read_on       date NOT NULL,
  value         numeric(14,3) NOT NULL CHECK (value >= 0),
  meter_reset   boolean NOT NULL DEFAULT false,
  consumption   numeric(14,3) CHECK (consumption IS NULL OR consumption >= 0),
  daily         numeric(14,3) CHECK (daily IS NULL OR daily >= 0),
  baseline      numeric(14,3) CHECK (baseline IS NULL OR baseline >= 0),
  deviation     boolean NOT NULL DEFAULT false,
  justification text CHECK (justification IS NULL OR length(justification) BETWEEN 5 AND 300),
  justified_by  text,
  justified_at  timestamptz,
  recorded_by   text NOT NULL,
  recorded_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((consumption IS NULL) = (daily IS NULL)),
  CHECK (NOT deviation OR (daily IS NOT NULL AND baseline IS NOT NULL)),
  CHECK ((justification IS NULL) = (justified_by IS NULL) AND (justified_by IS NULL) = (justified_at IS NULL)),
  CHECK (justification IS NULL OR deviation)
);
CREATE UNIQUE INDEX IF NOT EXISTS utility_readings_dia_ux ON utility_readings (meter_id, read_on);

CREATE TABLE IF NOT EXISTS smoking_cessation (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL CHECK (code ~ '^TB-[0-9]{6}$'),
  patient_id     uuid NOT NULL,
  cigs_per_day   int NOT NULL CHECK (cigs_per_day BETWEEN 1 AND 100),
  years_smoking  int NOT NULL CHECK (years_smoking BETWEEN 0 AND 90),
  ftnd           int NOT NULL CHECK (ftnd BETWEEN 0 AND 10),
  ftnd_answers   jsonb NOT NULL,
  stage          text NOT NULL CHECK (stage IN ('pre_contemplacao','contemplacao','preparacao','acao','manutencao')),
  quit_date      date,
  treatment      text[] NOT NULL CHECK (cardinality(treatment) BETWEEN 1 AND 7
                   AND treatment <@ ARRAY['aconselhamento','grupo','adesivo','goma','pastilha','bupropiona','vareniclina']),
  prescriber     text CHECK (prescriber IS NULL OR length(prescriber) BETWEEN 3 AND 120),
  status         text NOT NULL DEFAULT 'em_tratamento' CHECK (status IN ('em_tratamento','abstinente','encerrado')),
  abstinent_since date,
  relapses       int NOT NULL DEFAULT 0 CHECK (relapses >= 0),
  outcome        text CHECK (outcome IS NULL OR outcome IN ('sem_fumar','abandono','transferido','obito')),
  closing_note   text CHECK (closing_note IS NULL OR length(closing_note) BETWEEN 3 AND 300),
  closed_by      text,
  closed_at      timestamptz,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id),
  CHECK (NOT (treatment && ARRAY['adesivo','goma','pastilha','bupropiona','vareniclina']) OR prescriber IS NOT NULL),
  CHECK ((status = 'encerrado') = (outcome IS NOT NULL) AND (outcome IS NULL) = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL)),
  CHECK ((status = 'abstinente') = (abstinent_since IS NOT NULL) OR status = 'encerrado'),
  CHECK (outcome IS NULL OR outcome = 'sem_fumar' OR closing_note IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS smoking_cessation_code_ux ON smoking_cessation (tenant_id, code);
CREATE UNIQUE INDEX IF NOT EXISTS smoking_cessation_aberto_ux ON smoking_cessation (patient_id) WHERE status <> 'encerrado';

CREATE TABLE IF NOT EXISTS smoking_followups (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  case_id      uuid NOT NULL REFERENCES smoking_cessation(id),
  seen_on      date NOT NULL,
  smoked_7d    boolean NOT NULL,
  cigs_per_day int CHECK (cigs_per_day IS NULL OR cigs_per_day BETWEEN 1 AND 100),
  co_ppm       int CHECK (co_ppm IS NULL OR co_ppm BETWEEN 0 AND 100),
  co_mismatch  boolean NOT NULL DEFAULT false,
  note         text CHECK (note IS NULL OR length(note) BETWEEN 3 AND 300),
  recorded_by  text NOT NULL,
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (smoked_7d = (cigs_per_day IS NOT NULL)),
  CHECK (NOT co_mismatch OR (NOT smoked_7d AND co_ppm IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS smoking_followups_dia_ux ON smoking_followups (case_id, seen_on);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['key_holders','utility_meters','utility_readings','smoking_cessation','smoking_followups'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
