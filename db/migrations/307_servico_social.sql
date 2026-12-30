-- Serviço social e direitos do paciente (ADR-723): atendimentos da assistente social e pedidos de benefícios.
CREATE TABLE social_visits (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL CHECK (code ~ '^SSO-\d{4}-\d{6}$'),
  patient_id     uuid NOT NULL,
  referral_id    uuid,
  kind           text NOT NULL CHECK (kind IN ('acolhimento', 'acompanhamento', 'familia', 'visita', 'telefone')),
  visited_on     date NOT NULL,
  worker         text NOT NULL CHECK (length(btrim(worker)) BETWEEN 3 AND 160),
  needs          text[] NOT NULL DEFAULT '{}' CHECK (cardinality(needs) <= 12),
  household      smallint CHECK (household BETWEEN 1 AND 30),
  family_income  numeric(12,2) CHECK (family_income >= 0),
  summary        text NOT NULL CHECK (length(btrim(summary)) BETWEEN 3 AND 3000),
  -- sigilo profissional: só quem escreveu lê
  private_note   text CHECK (length(btrim(private_note)) BETWEEN 2 AND 3000),
  return_on      date,
  created_by     text NOT NULL,
  created_by_user uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (return_on IS NULL OR return_on >= visited_on),
  CHECK (private_note IS NULL OR created_by_user IS NOT NULL)
);
CREATE INDEX social_visits_paciente_idx ON social_visits (tenant_id, patient_id, visited_on DESC);

CREATE TABLE benefit_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL CHECK (code ~ '^BEN-\d{4}-\d{6}$'),
  patient_id      uuid NOT NULL,
  benefit         text NOT NULL CHECK (benefit IN ('auxilio_doenca', 'aposentadoria', 'bpc', 'isencao_ir', 'fgts', 'tfd', 'passe_livre', 'isencao_veiculo', 'quitacao', 'prioridade', 'outro')),
  title           text CHECK (length(btrim(title)) BETWEEN 2 AND 160),
  documents       jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(documents) = 'array' AND jsonb_array_length(documents) <= 20),
  responsible     text CHECK (length(btrim(responsible)) BETWEEN 2 AND 120),
  notes           text CHECK (length(btrim(notes)) BETWEEN 2 AND 1000),
  status          text NOT NULL DEFAULT 'montando' CHECK (status IN ('montando', 'enviado', 'exigencia', 'aprovado', 'negado', 'encerrado')),
  external_number text CHECK (length(btrim(external_number)) BETWEEN 2 AND 60),
  sent_on         date,
  answered_on     date,
  -- o que vence: a cobrança da resposta, a exigência ou o recurso
  due_on          date,
  valid_until     date,
  closed_at       timestamptz,
  closed_by       text,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((benefit = 'outro') = (title IS NOT NULL)),
  CHECK (status NOT IN ('enviado', 'exigencia', 'negado') OR sent_on IS NOT NULL),
  CHECK (status <> 'exigencia' OR due_on IS NOT NULL),
  CHECK (status NOT IN ('aprovado', 'negado') OR answered_on IS NOT NULL),
  CHECK ((status = 'encerrado') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE INDEX benefit_requests_abertos_idx ON benefit_requests (tenant_id, status) WHERE status <> 'encerrado';
CREATE INDEX benefit_requests_paciente_idx ON benefit_requests (tenant_id, patient_id);

CREATE TABLE benefit_request_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  request_id  uuid NOT NULL,
  action      text NOT NULL CHECK (action IN ('abertura', 'envio', 'exigencia', 'aprovacao', 'negativa', 'renovacao', 'nota', 'encerramento')),
  happened_on date NOT NULL,
  due_on      date,
  note        text CHECK (length(btrim(note)) BETWEEN 2 AND 1000),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, request_id) REFERENCES benefit_requests(tenant_id, id),
  CHECK (action NOT IN ('exigencia', 'negativa', 'nota', 'encerramento') OR note IS NOT NULL)
);
CREATE INDEX benefit_request_log_idx ON benefit_request_log (tenant_id, request_id, happened_on, created_at);

-- a identificação não muda; encerrado não muda mais (só o paciente, na unificação de cadastros)
CREATE FUNCTION benefit_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.tenant_id, NEW.code, NEW.benefit, NEW.title, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.tenant_id, OLD.code, OLD.benefit, OLD.title, OLD.created_by, OLD.created_at)
     OR (OLD.status = 'encerrado' AND (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id')) THEN
    RAISE EXCEPTION 'pedido de benefício não pode ser alterado assim' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER benefit_requests_guarda BEFORE UPDATE ON benefit_requests FOR EACH ROW EXECUTE FUNCTION benefit_requests_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['social_visits', 'benefit_requests', 'benefit_request_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT ON social_visits, benefit_request_log TO ligasystem_app;
GRANT SELECT, INSERT, UPDATE ON benefit_requests TO ligasystem_app;
