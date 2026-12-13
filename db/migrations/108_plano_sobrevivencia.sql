-- =====================================================================================
-- 108 · Plano de cuidados de sobrevivência (ADR-120)
-- Ao fim do tratamento, o médico emite o plano: diagnóstico, tratamentos feitos (com os agentes de risco), efeitos
-- tardios a vigiar, seguimento programado (o que, a cada quantos meses, até quando) e recomendações. O paciente vê pelo
-- portal. O plano emitido não muda; um novo substitui o anterior.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS survivorship_plans (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  code             text NOT NULL,
  patient_id       uuid NOT NULL,
  physician_id     uuid NOT NULL,
  diagnosis        text NOT NULL CHECK (length(diagnosis) BETWEEN 3 AND 200),
  diagnosed_on     date NOT NULL,
  stage            text CHECK (stage IS NULL OR length(stage) BETWEEN 1 AND 40),
  treatments       jsonb NOT NULL CHECK (jsonb_typeof(treatments) = 'array' AND jsonb_array_length(treatments) BETWEEN 1 AND 12),
  agents           text[] NOT NULL DEFAULT '{}',
  treatment_end_on date NOT NULL,
  late_effects     jsonb NOT NULL DEFAULT '[]',
  follow_up        jsonb NOT NULL CHECK (jsonb_typeof(follow_up) = 'array' AND jsonb_array_length(follow_up) BETWEEN 1 AND 20),
  recommendations  text CHECK (recommendations IS NULL OR length(recommendations) BETWEEN 3 AND 3000),
  status           text NOT NULL DEFAULT 'vigente' CHECK (status IN ('vigente','substituido')),
  issued_at        timestamptz NOT NULL DEFAULT now(),
  issued_by        text NOT NULL,
  replaced_by      text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, physician_id) REFERENCES professionals(tenant_id, id),
  CHECK (treatment_end_on >= diagnosed_on),
  CHECK ((status = 'substituido') = (replaced_by IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS survivorship_plans_vigente_uq ON survivorship_plans (tenant_id, patient_id) WHERE status = 'vigente';

-- o plano emitido não muda; só passa a substituído, uma vez
CREATE OR REPLACE FUNCTION survivorship_plans_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'vigente' OR (to_jsonb(NEW) - ARRAY['status','replaced_by']) <> (to_jsonb(OLD) - ARRAY['status','replaced_by']) THEN
    RAISE EXCEPTION 'plano de sobrevivência emitido não pode ser alterado: emita um novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS survivorship_plans_guarda ON survivorship_plans;
CREATE TRIGGER survivorship_plans_guarda BEFORE UPDATE ON survivorship_plans FOR EACH ROW EXECUTE FUNCTION survivorship_plans_guarda();

ALTER TABLE survivorship_plans ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON survivorship_plans USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON survivorship_plans TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON survivorship_plans FROM %I', r);
    END IF;
  END LOOP;
END $$;
