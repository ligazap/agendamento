-- =====================================================================================
-- 116 · Acompanhamento de linfedema após o tratamento do câncer de mama (ADR-128)
-- Caso por membro superior em risco (cirurgia axilar, radioterapia): a perimetria mede a circunferência do braço do
-- lado tratado e do outro a cada 10 cm a partir do punho; o sistema calcula o volume (tronco de cone), a diferença
-- entre os braços e a mudança relativa desde a medida de base, e classifica (sem linfedema, subclínico, linfedema). O
-- estágio ISL é do profissional. Linfedema sem encaminhamento à fisioterapia vira alerta. A medida não muda (a errada é
-- invalidada); o caso só registra o encaminhamento e o encerramento, uma vez cada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS lymphedema_cases (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^LNF-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  side               text NOT NULL CHECK (side IN ('direito','esquerdo')),
  surgery            text NOT NULL CHECK (surgery IN ('mastectomia','setorectomia','linfadenectomia_axilar','linfonodo_sentinela','outra')),
  surgery_date       date NOT NULL,
  axillary_dissection boolean NOT NULL,
  radiotherapy       boolean NOT NULL,
  risk_factors       text[] NOT NULL DEFAULT '{}',
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  status             text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrado')),
  opened_by          text NOT NULL,
  opened_at          timestamptz NOT NULL DEFAULT now(),
  referred_at        timestamptz,
  referred_by        text,
  referred_to        text CHECK (referred_to IS NULL OR length(referred_to) BETWEEN 3 AND 200),
  closed_at          timestamptz,
  closed_by          text,
  close_reason       text CHECK (close_reason IS NULL OR close_reason IN ('alta','obito','perda_seguimento','transferencia')),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((referred_at IS NULL) = (referred_by IS NULL) AND (referred_at IS NULL) = (referred_to IS NULL)),
  CHECK ((status = 'encerrado') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS lymphedema_cases_ativo_uq ON lymphedema_cases (tenant_id, patient_id, side) WHERE status = 'ativo';
CREATE INDEX IF NOT EXISTS lymphedema_cases_patient_idx ON lymphedema_cases (patient_id);

CREATE TABLE IF NOT EXISTS lymphedema_measurements (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  case_id            uuid NOT NULL,
  patient_id         uuid NOT NULL,
  professional_id    uuid NOT NULL,
  measured_on        date NOT NULL,
  affected_cm        numeric(5,1)[] NOT NULL CHECK (cardinality(affected_cm) = 5),
  contralateral_cm   numeric(5,1)[] NOT NULL CHECK (cardinality(contralateral_cm) = 5),
  affected_ml        numeric(7,1) NOT NULL,
  contralateral_ml   numeric(7,1) NOT NULL,
  diff_pct           numeric(5,1) NOT NULL,
  rvc_pct            numeric(5,1),
  classification     text NOT NULL CHECK (classification IN ('sem_linfedema','subclinico','linfedema')),
  isl_stage          text CHECK (isl_stage IS NULL OR isl_stage IN ('0','I','II','III')),
  symptoms           text[] NOT NULL DEFAULT '{}',
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES lymphedema_cases(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS lymphedema_measurements_case_idx ON lymphedema_measurements (case_id, measured_on);
CREATE INDEX IF NOT EXISTS lymphedema_measurements_patient_idx ON lymphedema_measurements (tenant_id, patient_id);
CREATE INDEX IF NOT EXISTS lymphedema_measurements_professional_idx ON lymphedema_measurements (professional_id);

-- o caso só registra o encaminhamento e o encerramento, uma vez cada
CREATE OR REPLACE FUNCTION lymphedema_cases_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['referred_at','referred_by','referred_to','status','closed_at','closed_by','close_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'ativo'
     OR (OLD.referred_at IS NOT NULL AND (NEW.referred_at, NEW.referred_by, NEW.referred_to) IS DISTINCT FROM (OLD.referred_at, OLD.referred_by, OLD.referred_to)) THEN
    RAISE EXCEPTION 'caso de linfedema não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS lymphedema_cases_guarda ON lymphedema_cases;
CREATE TRIGGER lymphedema_cases_guarda BEFORE UPDATE ON lymphedema_cases FOR EACH ROW EXECUTE FUNCTION lymphedema_cases_guarda();

-- a medida não muda: só a invalidação, uma vez
CREATE OR REPLACE FUNCTION lymphedema_measurements_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'perimetria registrada não pode ser alterada: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS lymphedema_measurements_guarda ON lymphedema_measurements;
CREATE TRIGGER lymphedema_measurements_guarda BEFORE UPDATE ON lymphedema_measurements FOR EACH ROW EXECUTE FUNCTION lymphedema_measurements_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lymphedema_cases', 'lymphedema_measurements'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON lymphedema_cases, lymphedema_measurements TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON lymphedema_cases, lymphedema_measurements FROM %I', r);
    END IF;
  END LOOP;
END $$;
