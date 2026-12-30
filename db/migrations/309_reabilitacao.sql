-- Reabilitação (ADR-725): fisioterapia, fonoaudiologia e terapia ocupacional, com avaliação, metas, sessões e reavaliações.
CREATE TABLE rehab_plans (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  code             text NOT NULL CHECK (code ~ '^REA-\d{4}-\d{6}$'),
  patient_id       uuid NOT NULL,
  area             text NOT NULL CHECK (area IN ('fisioterapia', 'fonoaudiologia', 'terapia_ocupacional')),
  setting          text NOT NULL CHECK (setting IN ('ambulatorio', 'internado', 'domicilio', 'distancia')),
  lymphedema_id    uuid,
  reason           text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  assessment       text NOT NULL CHECK (length(btrim(assessment)) BETWEEN 3 AND 3000),
  precautions      text CHECK (length(btrim(precautions)) BETWEEN 2 AND 1000),
  professional     text NOT NULL CHECK (length(btrim(professional)) BETWEEN 3 AND 160),
  planned_sessions smallint NOT NULL CHECK (planned_sessions BETWEEN 1 AND 200),
  per_week         smallint NOT NULL CHECK (per_week BETWEEN 1 AND 14),
  review_days      smallint NOT NULL DEFAULT 30 CHECK (review_days BETWEEN 7 AND 180),
  started_on       date NOT NULL,
  status           text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'encerrado')),
  closed_on        date,
  outcome          text CHECK (outcome IN ('metas', 'estavel', 'abandono', 'encaminhado', 'piora', 'obito')),
  closing_note     text CHECK (length(btrim(closing_note)) BETWEEN 3 AND 2000),
  closed_by        text,
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'encerrado') = (closed_on IS NOT NULL) AND (closed_on IS NULL) = (outcome IS NULL) AND (closed_on IS NULL) = (closing_note IS NULL) AND (closed_on IS NULL) = (closed_by IS NULL))
);
CREATE INDEX rehab_plans_ativos_idx ON rehab_plans (tenant_id, area) WHERE status = 'ativo';
CREATE INDEX rehab_plans_paciente_idx ON rehab_plans (tenant_id, patient_id);

-- atividade que o paciente quer recuperar: 0 não consegue, 10 faz como antes
CREATE TABLE rehab_goals (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  plan_id    uuid NOT NULL,
  position   smallint NOT NULL CHECK (position BETWEEN 1 AND 5),
  activity   text NOT NULL CHECK (length(btrim(activity)) BETWEEN 3 AND 160),
  baseline   smallint NOT NULL CHECK (baseline BETWEEN 0 AND 10),
  target     smallint NOT NULL CHECK (target BETWEEN 1 AND 10),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, plan_id, position),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES rehab_plans(tenant_id, id),
  CHECK (target > baseline)
);

-- a sessão não muda: a lançada por engano é anulada, com o motivo
CREATE TABLE rehab_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  plan_id      uuid NOT NULL,
  happened_on  date NOT NULL,
  attended     boolean NOT NULL,
  professional text CHECK (length(btrim(professional)) BETWEEN 3 AND 160),
  pain_before  smallint CHECK (pain_before BETWEEN 0 AND 10),
  pain_after   smallint CHECK (pain_after BETWEEN 0 AND 10),
  note         text CHECK (length(btrim(note)) BETWEEN 2 AND 2000),
  voided_at    timestamptz,
  voided_by    text,
  void_reason  text CHECK (length(btrim(void_reason)) BETWEEN 3 AND 300),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES rehab_plans(tenant_id, id),
  CHECK (NOT attended OR (note IS NOT NULL AND professional IS NOT NULL)),
  CHECK (attended OR (pain_before IS NULL AND pain_after IS NULL)),
  CHECK ((voided_at IS NULL) = (voided_by IS NULL) AND (voided_at IS NULL) = (void_reason IS NULL))
);
CREATE INDEX rehab_sessions_idx ON rehab_sessions (tenant_id, plan_id, happened_on DESC);

CREATE TABLE rehab_reviews (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  plan_id      uuid NOT NULL,
  happened_on  date NOT NULL,
  professional text NOT NULL CHECK (length(btrim(professional)) BETWEEN 3 AND 160),
  scores       smallint[] NOT NULL CHECK (cardinality(scores) BETWEEN 1 AND 5 AND 0 <= ALL (scores) AND 10 >= ALL (scores) AND array_position(scores, NULL) IS NULL),
  extra_sessions smallint NOT NULL DEFAULT 0 CHECK (extra_sessions BETWEEN 0 AND 100),
  note         text CHECK (length(btrim(note)) BETWEEN 2 AND 2000),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES rehab_plans(tenant_id, id)
);
CREATE INDEX rehab_reviews_idx ON rehab_reviews (tenant_id, plan_id, happened_on DESC, created_at DESC);

-- a avaliação não muda; encerrado não reabre (só o paciente, na unificação de cadastros)
CREATE FUNCTION rehab_plans_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE livres text[] := ARRAY['patient_id'];
BEGIN
  IF OLD.status = 'ativo' THEN livres := livres || ARRAY['status', 'closed_on', 'outcome', 'closing_note', 'closed_by']; END IF;
  IF (to_jsonb(NEW) - livres) IS DISTINCT FROM (to_jsonb(OLD) - livres) THEN
    RAISE EXCEPTION 'plano de reabilitação não pode ser alterado assim' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rehab_plans_guarda BEFORE UPDATE ON rehab_plans FOR EACH ROW EXECUTE FUNCTION rehab_plans_guarda();
CREATE FUNCTION rehab_sessions_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.voided_at IS NOT NULL OR (to_jsonb(NEW) - ARRAY['voided_at', 'voided_by', 'void_reason']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voided_at', 'voided_by', 'void_reason']) THEN
    RAISE EXCEPTION 'sessão de reabilitação só pode ser anulada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rehab_sessions_guarda BEFORE UPDATE ON rehab_sessions FOR EACH ROW EXECUTE FUNCTION rehab_sessions_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rehab_plans', 'rehab_goals', 'rehab_sessions', 'rehab_reviews'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON rehab_plans, rehab_sessions TO ligasystem_app;
GRANT SELECT, INSERT ON rehab_goals, rehab_reviews TO ligasystem_app;
