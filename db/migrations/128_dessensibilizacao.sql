-- =====================================================================================
-- 128 · Dessensibilização após reação de hipersensibilidade (ADR-140)
-- Plano por paciente e droga (platina, taxano e outras) com a reação de origem (grau, imediata ou tardia), o teste cutâneo e
-- a triptase. Reação cutânea grave (Stevens-Johnson, NET, DRESS) contraindica a reexposição; nos demais, o sistema monta o
-- protocolo de 12 passos em 3 bolsas (1:100, 1:10 e 1:1; Brigham) com a dose de cada passo. Cada sessão registra os passos
-- concluídos e a reação (passo e grau). A prescrição de QT avisa a droga com dessensibilização e bloqueia a contraindicada.
-- O plano só muda o encerramento; a sessão errada é invalidada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS desensitization_plans (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^DSS-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  drug               text NOT NULL CHECK (length(drug) BETWEEN 2 AND 80),
  reaction_on        date NOT NULL,
  reaction_grade     integer NOT NULL CHECK (reaction_grade BETWEEN 1 AND 4),
  reaction_type      text NOT NULL CHECK (reaction_type IN ('imediata','tardia')),
  severe_cutaneous   boolean NOT NULL DEFAULT false,
  skin_test          text NOT NULL CHECK (skin_test IN ('positivo','negativo','nao_feito')),
  tryptase           numeric(5,1) CHECK (tryptase IS NULL OR tryptase BETWEEN 0 AND 999),
  decision           text NOT NULL CHECK (decision IN ('dessensibilizar','contraindicada')),
  target_dose_mg     numeric(8,2) CHECK (target_dose_mg IS NULL OR target_dose_mg > 0),
  premedication      text CHECK (premedication IS NULL OR length(premedication) BETWEEN 3 AND 300),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  status             text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrado')),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  closed_by          text,
  close_reason       text CHECK (close_reason IS NULL OR length(close_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((decision = 'contraindicada') = severe_cutaneous),
  CHECK ((decision = 'dessensibilizar') = (target_dose_mg IS NOT NULL)),
  CHECK ((status = 'encerrado') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS desensitization_plans_patient_idx ON desensitization_plans (tenant_id, patient_id, status);

CREATE TABLE IF NOT EXISTS desensitization_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  plan_id            uuid NOT NULL,
  patient_id         uuid NOT NULL,
  session_on         date NOT NULL,
  steps_completed    integer NOT NULL CHECK (steps_completed BETWEEN 0 AND 12),
  reaction_step      integer CHECK (reaction_step IS NULL OR reaction_step BETWEEN 1 AND 12),
  reaction_grade     integer CHECK (reaction_grade IS NULL OR reaction_grade BETWEEN 1 AND 4),
  outcome            text NOT NULL CHECK (outcome IN ('concluida','concluida_com_reacao','interrompida')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES desensitization_plans(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((reaction_step IS NULL) = (reaction_grade IS NULL)),
  CHECK ((outcome = 'interrompida') = (steps_completed < 12)),
  CHECK ((outcome = 'concluida_com_reacao') = (steps_completed = 12 AND reaction_step IS NOT NULL)),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS desensitization_sessions_plan_idx ON desensitization_sessions (plan_id, session_on);
CREATE INDEX IF NOT EXISTS desensitization_sessions_patient_idx ON desensitization_sessions (tenant_id, patient_id);

CREATE OR REPLACE FUNCTION desensitization_plans_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','closed_at','closed_by','close_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status = 'encerrado' THEN
    RAISE EXCEPTION 'plano de dessensibilização não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS desensitization_plans_guarda ON desensitization_plans;
CREATE TRIGGER desensitization_plans_guarda BEFORE UPDATE ON desensitization_plans FOR EACH ROW EXECUTE FUNCTION desensitization_plans_guarda();

CREATE OR REPLACE FUNCTION desensitization_sessions_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'sessão de dessensibilização não pode ser alterada: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS desensitization_sessions_guarda ON desensitization_sessions;
CREATE TRIGGER desensitization_sessions_guarda BEFORE UPDATE ON desensitization_sessions FOR EACH ROW EXECUTE FUNCTION desensitization_sessions_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['desensitization_plans', 'desensitization_sessions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON desensitization_plans, desensitization_sessions TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON desensitization_plans, desensitization_sessions FROM %I', r);
    END IF;
  END LOOP;
END $$;
