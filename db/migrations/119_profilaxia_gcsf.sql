-- =====================================================================================
-- 119 · Profilaxia primária com G-CSF (ADR-131)
-- O protocolo terapêutico ganha o risco de neutropenia febril (alto > 20%, intermediário 10 a 20%, baixo < 10%),
-- definido pela farmácia. A avaliação por paciente e protocolo soma os fatores do paciente (idade ≥ 65, neutropenia
-- febril prévia, doença avançada, infiltração da medula, ECOG ≥ 2, cirurgia ou ferida recente, comorbidades,
-- quimio ou radio prévia extensa, HIV): alto, ou intermediário com pelo menos um fator, indica a profilaxia. A
-- decisão (prescrita com filgrastim ou pegfilgrastim, ou não prescrita com motivo) é registrada uma vez; a avaliação
-- não muda (a errada é invalidada).
-- =====================================================================================
ALTER TABLE therapy_protocols ADD COLUMN IF NOT EXISTS fn_risk text CHECK (fn_risk IS NULL OR fn_risk IN ('alto','intermediario','baixo'));

CREATE TABLE IF NOT EXISTS gcsf_assessments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^GCS-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  protocol_id        uuid NOT NULL,
  assessed_on        date NOT NULL,
  fn_risk            text NOT NULL CHECK (fn_risk IN ('alto','intermediario','baixo')),
  patient_factors    text[] NOT NULL DEFAULT '{}',
  indicated          boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  decision           text CHECK (decision IS NULL OR decision IN ('prescrita','nao_prescrita')),
  agent              text CHECK (agent IS NULL OR agent IN ('filgrastim','pegfilgrastim')),
  decision_reason    text CHECK (decision_reason IS NULL OR length(decision_reason) BETWEEN 5 AND 500),
  decided_by         text,
  decided_at         timestamptz,
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, protocol_id) REFERENCES therapy_protocols(tenant_id, id),
  CHECK ((decision IS NULL) = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL)),
  CHECK ((decision = 'prescrita') = (agent IS NOT NULL)),
  CHECK (decision IS NULL OR decision = 'prescrita' OR decision_reason IS NOT NULL),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS gcsf_assessments_patient_idx ON gcsf_assessments (tenant_id, patient_id, protocol_id, assessed_on);
CREATE INDEX IF NOT EXISTS gcsf_assessments_protocol_idx ON gcsf_assessments (protocol_id);

-- a avaliação só recebe a decisão (uma vez) e a invalidação (uma vez)

CREATE OR REPLACE FUNCTION gcsf_assessments_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['decision','agent','decision_reason','decided_by','decided_at','invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL OR (OLD.decided_at IS NOT NULL AND (NEW.decision, NEW.agent, NEW.decision_reason, NEW.decided_by, NEW.decided_at) IS DISTINCT FROM (OLD.decision, OLD.agent, OLD.decision_reason, OLD.decided_by, OLD.decided_at)) THEN
    RAISE EXCEPTION 'avaliação de G-CSF não pode ser alterada: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gcsf_assessments_guarda ON gcsf_assessments;
CREATE TRIGGER gcsf_assessments_guarda BEFORE UPDATE ON gcsf_assessments FOR EACH ROW EXECUTE FUNCTION gcsf_assessments_guarda();


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gcsf_assessments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON gcsf_assessments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON gcsf_assessments FROM %I', r);
    END IF;
  END LOOP;
END $$;
