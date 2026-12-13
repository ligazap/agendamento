-- =====================================================================================
-- 122 · Síndrome de lise tumoral: risco e profilaxia (ADR-134)
-- Risco (baixo, intermediário, alto) pela doença, a carga tumoral (LDH em vezes o limite superior, leucócitos, massa
-- volumosa) e o rim (Cairo-Coiffier 2010), e a SLT laboratorial pelos critérios de Cairo-Bishop (≥ 2 de ácido úrico
-- ≥ 8, potássio ≥ 6, fósforo ≥ 4,5, cálcio ≤ 7), clínica com creatinina ≥ 1,5 × o limite. O plano de profilaxia
-- (hidratação, alopurinol, rasburicase, febuxostate, monitoramento) é registrado uma vez; sem o agente recomendado,
-- com motivo. A avaliação não muda (a errada é invalidada).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS tls_assessments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^SLT-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  assessed_on        date NOT NULL,
  disease            text NOT NULL CHECK (disease IN ('tumor_solido','mieloma','lmc','linfoma_indolente','llc','linfoma_agressivo','lma','lla','burkitt')),
  bulky              boolean NOT NULL,
  ldh_ratio          numeric(5,2) NOT NULL CHECK (ldh_ratio BETWEEN 0.1 AND 50),
  wbc                integer NOT NULL CHECK (wbc BETWEEN 100 AND 1000000),
  creatinine         numeric(4,2) NOT NULL CHECK (creatinine BETWEEN 0.1 AND 20),
  creatinine_uln     numeric(4,2) NOT NULL CHECK (creatinine_uln BETWEEN 0.5 AND 2),
  uric_acid          numeric(4,1) NOT NULL CHECK (uric_acid BETWEEN 0.5 AND 40),
  potassium          numeric(3,1) NOT NULL CHECK (potassium BETWEEN 1 AND 12),
  phosphorus         numeric(4,1) NOT NULL CHECK (phosphorus BETWEEN 0.5 AND 20),
  calcium            numeric(4,1) NOT NULL CHECK (calcium BETWEEN 3 AND 20),
  renal_impairment   boolean NOT NULL,
  g6pd_deficiency    boolean NOT NULL DEFAULT false,
  lab_criteria       text[] NOT NULL DEFAULT '{}',
  lab_tls            boolean NOT NULL,
  clinical_tls       boolean NOT NULL,
  risk               text NOT NULL CHECK (risk IN ('baixo','intermediario','alto')),
  recommended        text NOT NULL CHECK (recommended IN ('hidratacao','alopurinol','rasburicase')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  plan               text[] CHECK (plan IS NULL OR (cardinality(plan) BETWEEN 1 AND 5 AND plan <@ ARRAY['hidratacao','alopurinol','rasburicase','febuxostate','monitoramento'])),
  decision_reason    text CHECK (decision_reason IS NULL OR length(decision_reason) BETWEEN 5 AND 500),
  decided_by         text,
  decided_at         timestamptz,
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (NOT clinical_tls OR lab_tls),
  CHECK ((plan IS NULL) = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL)),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS tls_assessments_patient_idx ON tls_assessments (tenant_id, patient_id, assessed_on);

-- a avaliação só recebe o plano (uma vez) e a invalidação (uma vez)

CREATE OR REPLACE FUNCTION tls_assessments_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['plan','decision_reason','decided_by','decided_at','invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL OR (OLD.decided_at IS NOT NULL AND (NEW.plan, NEW.decision_reason, NEW.decided_by, NEW.decided_at) IS DISTINCT FROM (OLD.plan, OLD.decision_reason, OLD.decided_by, OLD.decided_at)) THEN
    RAISE EXCEPTION 'avaliação de lise tumoral não pode ser alterada: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tls_assessments_guarda ON tls_assessments;
CREATE TRIGGER tls_assessments_guarda BEFORE UPDATE ON tls_assessments FOR EACH ROW EXECUTE FUNCTION tls_assessments_guarda();


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tls_assessments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON tls_assessments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON tls_assessments FROM %I', r);
    END IF;
  END LOOP;
END $$;
