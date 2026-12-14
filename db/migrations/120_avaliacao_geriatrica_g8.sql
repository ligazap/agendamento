-- =====================================================================================
-- 120 · Triagem geriátrica G8 antes da quimioterapia (ADR-132)
-- Para pacientes com 70 anos ou mais: 8 itens (ingestão, perda de peso, mobilidade, problemas neuropsicológicos, IMC,
-- mais de 3 medicamentos, autopercepção de saúde e idade), de 0 a 17 pontos. G8 ≤ 14 indica a avaliação geriátrica
-- ampla (AGA): o encaminhamento e o resultado (conclusão e resumo) são registrados uma vez cada. A triagem não muda
-- (a errada é invalidada).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS g8_assessments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^G8A-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  professional_id    uuid NOT NULL,
  assessed_on        date NOT NULL,
  age                integer NOT NULL CHECK (age BETWEEN 70 AND 120),
  answers            jsonb NOT NULL,
  score              numeric(3,1) NOT NULL CHECK (score BETWEEN 0 AND 17),
  abnormal           boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  cga_referred_at    timestamptz,
  cga_referred_by    text,
  cga_referred_to    text CHECK (cga_referred_to IS NULL OR length(cga_referred_to) BETWEEN 3 AND 200),
  cga_done_on        date,
  cga_conclusion     text CHECK (cga_conclusion IS NULL OR cga_conclusion IN ('tratamento_padrao','tratamento_ajustado','paliativo_exclusivo')),
  cga_summary        text CHECK (cga_summary IS NULL OR length(cga_summary) BETWEEN 5 AND 2000),
  cga_recorded_by    text,
  cga_recorded_at    timestamptz,
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (abnormal = (score <= 14)),
  CHECK ((cga_referred_at IS NULL) = (cga_referred_by IS NULL) AND (cga_referred_at IS NULL) = (cga_referred_to IS NULL)),
  CHECK ((cga_recorded_at IS NULL) = (cga_recorded_by IS NULL) AND (cga_recorded_at IS NULL) = (cga_done_on IS NULL)
     AND (cga_recorded_at IS NULL) = (cga_conclusion IS NULL) AND (cga_recorded_at IS NULL) = (cga_summary IS NULL)),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS g8_assessments_patient_idx ON g8_assessments (tenant_id, patient_id, assessed_on);
CREATE INDEX IF NOT EXISTS g8_assessments_professional_idx ON g8_assessments (professional_id);

-- a triagem só recebe o encaminhamento e o resultado da AGA (uma vez cada) e a invalidação (uma vez)

CREATE OR REPLACE FUNCTION g8_assessments_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['cga_referred_at','cga_referred_by','cga_referred_to','cga_done_on','cga_conclusion','cga_summary','cga_recorded_by','cga_recorded_at','invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL OR (OLD.cga_referred_at IS NOT NULL AND (NEW.cga_referred_at, NEW.cga_referred_by, NEW.cga_referred_to) IS DISTINCT FROM (OLD.cga_referred_at, OLD.cga_referred_by, OLD.cga_referred_to)) OR (OLD.cga_recorded_at IS NOT NULL AND (NEW.cga_done_on, NEW.cga_conclusion, NEW.cga_summary, NEW.cga_recorded_by, NEW.cga_recorded_at) IS DISTINCT FROM (OLD.cga_done_on, OLD.cga_conclusion, OLD.cga_summary, OLD.cga_recorded_by, OLD.cga_recorded_at)) THEN
    RAISE EXCEPTION 'triagem G8 não pode ser alterada: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS g8_assessments_guarda ON g8_assessments;
CREATE TRIGGER g8_assessments_guarda BEFORE UPDATE ON g8_assessments FOR EACH ROW EXECUTE FUNCTION g8_assessments_guarda();


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['g8_assessments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON g8_assessments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON g8_assessments FROM %I', r);
    END IF;
  END LOOP;
END $$;
