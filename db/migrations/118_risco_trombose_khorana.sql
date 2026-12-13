-- =====================================================================================
-- 118 · Risco de trombose antes da quimioterapia: escore de Khorana (ADR-130)
-- Sítio do tumor (estômago e pâncreas 2 pontos; pulmão, linfoma, ginecológico, bexiga e testículo 1), plaquetas
-- ≥ 350.000, hemoglobina < 10 g/dL ou eritropoetina, leucócitos > 11.000 e IMC ≥ 35 (1 ponto cada). Os exames vêm do
-- laboratório (liberados até 30 dias) ou são informados. Escore ≥ 2 sugere profilaxia (ASCO 2023) e exige o registro
-- da decisão (profilaxia com o anticoagulante, sem profilaxia ou contraindicada, com motivo), uma vez. A avaliação
-- não muda (a errada é invalidada).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS khorana_assessments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^KHO-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  assessed_on        date NOT NULL,
  tumor_site         text NOT NULL CHECK (tumor_site IN ('estomago','pancreas','pulmao','linfoma','ginecologico','bexiga','testiculo','outro')),
  platelets          integer NOT NULL CHECK (platelets BETWEEN 1000 AND 2000000),
  hemoglobin         numeric(4,1) NOT NULL CHECK (hemoglobin BETWEEN 2 AND 25),
  uses_esa           boolean NOT NULL DEFAULT false,
  leukocytes         integer NOT NULL CHECK (leukocytes BETWEEN 100 AND 500000),
  weight_kg          numeric(5,1) NOT NULL CHECK (weight_kg BETWEEN 20 AND 350),
  height_cm          numeric(5,1) NOT NULL CHECK (height_cm BETWEEN 100 AND 230),
  bmi                numeric(4,1) NOT NULL,
  lab_source         text NOT NULL CHECK (lab_source IN ('laboratorio','informado')),
  lab_orders         text[] NOT NULL DEFAULT '{}',
  score_items        text[] NOT NULL DEFAULT '{}',
  score              integer NOT NULL CHECK (score BETWEEN 0 AND 6),
  risk               text NOT NULL CHECK (risk IN ('baixo','intermediario','alto')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  decision           text CHECK (decision IS NULL OR decision IN ('profilaxia','sem_profilaxia','contraindicada')),
  anticoagulant      text CHECK (anticoagulant IS NULL OR anticoagulant IN ('apixabana','rivaroxabana','enoxaparina','dalteparina')),
  decision_reason    text CHECK (decision_reason IS NULL OR length(decision_reason) BETWEEN 5 AND 500),
  decided_by         text,
  decided_at         timestamptz,
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((decision IS NULL) = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL)),
  CHECK ((decision = 'profilaxia') = (anticoagulant IS NOT NULL)),
  CHECK (decision IS NULL OR decision = 'profilaxia' OR decision_reason IS NOT NULL),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS khorana_assessments_patient_idx ON khorana_assessments (tenant_id, patient_id, assessed_on);

-- a avaliação só recebe a decisão (uma vez) e a invalidação (uma vez)

CREATE OR REPLACE FUNCTION khorana_assessments_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['decision','anticoagulant','decision_reason','decided_by','decided_at','invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL OR (OLD.decided_at IS NOT NULL AND (NEW.decision, NEW.anticoagulant, NEW.decision_reason, NEW.decided_by, NEW.decided_at) IS DISTINCT FROM (OLD.decision, OLD.anticoagulant, OLD.decision_reason, OLD.decided_by, OLD.decided_at)) THEN
    RAISE EXCEPTION 'avaliação de Khorana não pode ser alterada: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS khorana_assessments_guarda ON khorana_assessments;
CREATE TRIGGER khorana_assessments_guarda BEFORE UPDATE ON khorana_assessments FOR EACH ROW EXECUTE FUNCTION khorana_assessments_guarda();


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['khorana_assessments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON khorana_assessments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON khorana_assessments FROM %I', r);
    END IF;
  END LOOP;
END $$;
