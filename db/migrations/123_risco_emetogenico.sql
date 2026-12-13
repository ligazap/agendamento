-- =====================================================================================
-- 123 · Risco emetogênico do protocolo e esquema antiemético (ADR-135)
-- O protocolo terapêutico ganha o risco emetogênico (alto, moderado, baixo, mínimo), definido pela farmácia. O esquema
-- antiemético por paciente e protocolo registra o antagonista NK1, o 5-HT3, a dexametasona (e os dias), a olanzapina
-- e o resgate; o sistema compara com a MASCC/ESMO 2023 (alto: NK1 + 5-HT3 + dexametasona + olanzapina; moderado:
-- 5-HT3 + dexametasona, com NK1 na carboplatina; baixo: um agente; mínimo: nenhum de rotina). Fora da diretriz, com
-- justificativa. O esquema não muda (o errado é invalidado).
-- =====================================================================================
ALTER TABLE therapy_protocols ADD COLUMN IF NOT EXISTS emetogenic_risk text CHECK (emetogenic_risk IS NULL OR emetogenic_risk IN ('alto','moderado','baixo','minimo'));

CREATE TABLE IF NOT EXISTS antiemetic_plans (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^AEM-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  protocol_id        uuid NOT NULL,
  planned_on         date NOT NULL,
  emetogenic_risk    text NOT NULL CHECK (emetogenic_risk IN ('alto','moderado','baixo','minimo')),
  nk1                text CHECK (nk1 IS NULL OR nk1 IN ('aprepitanto','fosaprepitanto','netupitanto')),
  ht3                text CHECK (ht3 IS NULL OR ht3 IN ('ondansetrona','granisetrona','palonosetrona')),
  dexamethasone_days integer NOT NULL DEFAULT 0 CHECK (dexamethasone_days BETWEEN 0 AND 4),
  olanzapine         boolean NOT NULL DEFAULT false,
  other_agent        text CHECK (other_agent IS NULL OR other_agent IN ('metoclopramida','proclorperazina')),
  rescue             text CHECK (rescue IS NULL OR length(rescue) BETWEEN 3 AND 200),
  adherent           boolean NOT NULL,
  deviations         text[] NOT NULL DEFAULT '{}',
  justification      text CHECK (justification IS NULL OR length(justification) BETWEEN 5 AND 500),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, protocol_id) REFERENCES therapy_protocols(tenant_id, id),
  CHECK (adherent = (cardinality(deviations) = 0)),
  CHECK (adherent OR justification IS NOT NULL),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS antiemetic_plans_patient_idx ON antiemetic_plans (tenant_id, patient_id, protocol_id, planned_on);
CREATE INDEX IF NOT EXISTS antiemetic_plans_protocol_idx ON antiemetic_plans (protocol_id);

-- o esquema não muda: só a invalidação, uma vez

CREATE OR REPLACE FUNCTION antiemetic_plans_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'esquema antiemético não pode ser alterado: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS antiemetic_plans_guarda ON antiemetic_plans;
CREATE TRIGGER antiemetic_plans_guarda BEFORE UPDATE ON antiemetic_plans FOR EACH ROW EXECUTE FUNCTION antiemetic_plans_guarda();


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['antiemetic_plans'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON antiemetic_plans TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON antiemetic_plans FROM %I', r);
    END IF;
  END LOOP;
END $$;
