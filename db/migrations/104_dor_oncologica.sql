-- =====================================================================================
-- 104 · Controle da dor oncológica (ADR-116)
-- Plano analgésico pela escada da OMS (dose fixa, resgate, adjuvante, laxante com opioide) prescrito pelo médico, com a
-- dose diária em equivalente de morfina oral (MME), e reavaliações da dor (0 a 10, resgates em 24 h, efeitos adversos).
-- Um plano ativo por paciente; o novo substitui o anterior. Plano e reavaliação não mudam (só o fim do plano).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS pain_plans (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL,
  patient_id      uuid NOT NULL,
  pain_type       text NOT NULL CHECK (pain_type IN ('nociceptiva_somatica','nociceptiva_visceral','neuropatica','mista','incidental')),
  step            smallint NOT NULL CHECK (step BETWEEN 1 AND 3),
  regular         jsonb NOT NULL,
  rescue          jsonb,
  adjuvants       text CHECK (adjuvants IS NULL OR length(adjuvants) BETWEEN 3 AND 300),
  laxative        text CHECK (laxative IS NULL OR length(laxative) BETWEEN 3 AND 120),
  no_laxative_reason text CHECK (no_laxative_reason IS NULL OR length(no_laxative_reason) BETWEEN 3 AND 300),
  antiemetic      text CHECK (antiemetic IS NULL OR length(antiemetic) BETWEEN 3 AND 120),
  mme_day         numeric(8,1) NOT NULL CHECK (mme_day >= 0),
  goal            smallint NOT NULL DEFAULT 3 CHECK (goal BETWEEN 0 AND 6),
  prescriber_id   uuid NOT NULL,
  notes           text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 1000),
  status          text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','substituido','encerrado')),
  started_at      timestamptz NOT NULL DEFAULT now(),
  started_by      text NOT NULL,
  ended_at        timestamptz,
  end_reason      text CHECK (end_reason IS NULL OR length(end_reason) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, prescriber_id) REFERENCES professionals(tenant_id, id),
  CHECK ((status = 'ativo') = (ended_at IS NULL)),
  CHECK (status = 'ativo' OR end_reason IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS pain_plans_ativo_uq ON pain_plans (tenant_id, patient_id) WHERE status = 'ativo';

CREATE TABLE IF NOT EXISTS pain_assessments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  patient_id      uuid NOT NULL,
  plan_id         uuid,
  score           smallint NOT NULL CHECK (score BETWEEN 0 AND 10),
  rescues_24h     smallint NOT NULL DEFAULT 0 CHECK (rescues_24h BETWEEN 0 AND 24),
  side_effects    text[] NOT NULL DEFAULT '{}' CHECK (side_effects <@ ARRAY['constipacao','nausea','sonolencia','confusao','mioclonia','prurido','retencao_urinaria','depressao_respiratoria']::text[]),
  location        text CHECK (location IS NULL OR length(location) BETWEEN 2 AND 120),
  professional_id uuid NOT NULL,
  notes           text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 1000),
  assessed_at     timestamptz NOT NULL DEFAULT now(),
  recorded_by     text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES pain_plans(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS pain_assessments_paciente_idx ON pain_assessments (tenant_id, patient_id, assessed_at DESC);

-- o plano não muda; só o fim (substituído ou encerrado), uma vez
CREATE OR REPLACE FUNCTION pain_plans_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'ativo' OR (to_jsonb(NEW) - ARRAY['status','ended_at','end_reason']) <> (to_jsonb(OLD) - ARRAY['status','ended_at','end_reason']) THEN
    RAISE EXCEPTION 'plano analgésico não pode ser alterado: prescreva um novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pain_plans_guarda ON pain_plans;
CREATE TRIGGER pain_plans_guarda BEFORE UPDATE ON pain_plans FOR EACH ROW EXECUTE FUNCTION pain_plans_guarda();

CREATE OR REPLACE FUNCTION pain_assessments_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'reavaliação da dor não pode ser alterada' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS pain_assessments_imutavel ON pain_assessments;
CREATE TRIGGER pain_assessments_imutavel BEFORE UPDATE ON pain_assessments FOR EACH ROW EXECUTE FUNCTION pain_assessments_imutavel();

ALTER TABLE pain_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE pain_assessments ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON pain_plans USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON pain_assessments USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON pain_plans TO ligasystem_app;
GRANT SELECT, INSERT ON pain_assessments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON pain_plans, pain_assessments FROM %I', r);
    END IF;
  END LOOP;
END $$;
