-- =====================================================================================
-- 292 · Mensagens pelo portal do paciente (ADR-704)
-- portal_threads: a conversa (assunto, situação, responsável, prazo). portal_messages: cada mensagem, só inserção.
-- portal_reply_templates: respostas prontas por assunto. portal_message_settings: quem responde e em quantos dias úteis;
-- sem linha, a recepção responde em 1 dia útil.
-- =====================================================================================
CREATE TABLE portal_threads (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  patient_id      uuid NOT NULL,
  topic           text NOT NULL CHECK (topic IN ('agendamento', 'preparo', 'resultado', 'medicacao', 'financeiro', 'documentos', 'outro')),
  status          text NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando', 'respondida', 'encerrada')),
  alarm           boolean NOT NULL DEFAULT false,          -- o texto fala de um sinal de alarme
  assigned_id     uuid,
  assigned_name   text,
  due_at          timestamptz,                             -- só enquanto aguarda a equipe
  last_message_at timestamptz NOT NULL DEFAULT now(),
  patient_read_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  closed_by       text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((assigned_id IS NULL) = (assigned_name IS NULL)),
  CHECK ((status = 'aguardando') = (due_at IS NOT NULL)),
  CHECK ((status = 'encerrada') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE INDEX portal_threads_fila_idx ON portal_threads (tenant_id, status, due_at);
CREATE INDEX portal_threads_paciente_idx ON portal_threads (tenant_id, patient_id, last_message_at DESC);

CREATE TABLE portal_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  thread_id   uuid NOT NULL,
  author      text NOT NULL CHECK (author IN ('paciente', 'equipe')),
  author_name text NOT NULL,
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, thread_id) REFERENCES portal_threads(tenant_id, id)
);
CREATE INDEX portal_messages_conversa_idx ON portal_messages (tenant_id, thread_id, created_at);

CREATE TABLE portal_reply_templates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  title      text NOT NULL CHECK (length(title) BETWEEN 2 AND 80),
  topic      text CHECK (topic IN ('agendamento', 'preparo', 'resultado', 'medicacao', 'financeiro', 'documentos', 'outro')),
  body       text NOT NULL CHECK (length(body) BETWEEN 5 AND 2000),
  active     boolean NOT NULL DEFAULT true,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX portal_reply_templates_titulo_uq ON portal_reply_templates (tenant_id, lower(title)) WHERE active;

CREATE TABLE portal_message_settings (
  tenant_id     uuid PRIMARY KEY REFERENCES tenants(id),
  enabled       boolean NOT NULL DEFAULT true,
  business_days smallint NOT NULL DEFAULT 1 CHECK (business_days BETWEEN 1 AND 10),
  roles         text[] NOT NULL DEFAULT '{recepcao}' CHECK (cardinality(roles) BETWEEN 1 AND 3 AND roles <@ ARRAY['recepcao', 'farmacia', 'faturamento']),
  updated_by    text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- a conversa encerrada não volta, e o assunto não muda; a unificação de cadastros (ADR-536) leva a conversa junto
CREATE FUNCTION portal_threads_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE muda text[] := ARRAY['patient_id','status','alarm','assigned_id','assigned_name','due_at','last_message_at','patient_read_at','closed_at','closed_by'];
BEGIN
  IF (to_jsonb(NEW) - muda) IS DISTINCT FROM (to_jsonb(OLD) - muda)
     OR (OLD.status = 'encerrada' AND (to_jsonb(NEW) - ARRAY['patient_id','patient_read_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['patient_id','patient_read_at'])) THEN
    RAISE EXCEPTION 'conversa encerrada ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER portal_threads_guarda BEFORE UPDATE ON portal_threads FOR EACH ROW EXECUTE FUNCTION portal_threads_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['portal_threads', 'portal_messages', 'portal_reply_templates', 'portal_message_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON portal_threads, portal_reply_templates, portal_message_settings TO ligasystem_app;
GRANT SELECT, INSERT ON portal_messages TO ligasystem_app;
