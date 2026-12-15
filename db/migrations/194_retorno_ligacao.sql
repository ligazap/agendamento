-- =====================================================================================
-- 194 · Pedido de retorno de ligação (ADR-211)
-- O paciente pede que o hospital ligue (pelo WhatsApp, pelo portal ou na recepção): assunto, turno preferido e prazo de
-- 24 h. A equipe registra cada tentativa; atendeu encerra; número inválido ou a 3ª tentativa sem sucesso encerra como
-- "sem sucesso" e avisa o paciente pelo WhatsApp. Um pedido aberto por telefone. Telefone cifrado (ADR-058).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS callback_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid,
  name               text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  phone_enc          bytea NOT NULL,
  phone_hash         text NOT NULL,
  topic              text NOT NULL CHECK (topic IN ('agendamento', 'resultado', 'financeiro', 'documentos', 'outro')),
  details            text CHECK (details IS NULL OR length(details) <= 300),
  preferred_period   text NOT NULL DEFAULT 'qualquer' CHECK (preferred_period IN ('manha', 'tarde', 'qualquer')),
  channel            text NOT NULL CHECK (channel IN ('whatsapp', 'portal', 'recepcao', 'telefone')),
  status             text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'concluido', 'sem_sucesso', 'cancelado')),
  due_at             timestamptz NOT NULL,
  attempts           smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  last_attempt_at    timestamptz,
  outcome_note       text CHECK (outcome_note IS NULL OR length(outcome_note) <= 300),
  closed_at          timestamptz,
  closed_by          text,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'aberto') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS callback_requests_aberto_uq ON callback_requests (tenant_id, phone_hash) WHERE status = 'aberto';
CREATE INDEX IF NOT EXISTS callback_requests_sit_idx ON callback_requests (tenant_id, status, due_at);
CREATE INDEX IF NOT EXISTS callback_requests_paciente_idx ON callback_requests (tenant_id, patient_id);

CREATE TABLE IF NOT EXISTS callback_attempts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  request_id         uuid NOT NULL,
  result             text NOT NULL CHECK (result IN ('atendeu', 'nao_atendeu', 'caixa_postal', 'ocupado', 'numero_invalido')),
  note               text CHECK (note IS NULL OR length(note) <= 300),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, request_id) REFERENCES callback_requests(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS callback_attempts_pedido_idx ON callback_attempts (tenant_id, request_id, created_at);

-- Pedido: só fecha (aberto → concluído/sem sucesso/cancelado) e só conta tentativas para cima enquanto aberto.
CREATE OR REPLACE FUNCTION callback_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','attempts','last_attempt_at','outcome_note','closed_at','closed_by','phone_enc','phone_hash'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'aberto' OR NEW.attempts < OLD.attempts
     OR ((NEW.phone_enc IS DISTINCT FROM OLD.phone_enc OR NEW.phone_hash IS DISTINCT FROM OLD.phone_hash)
         AND current_user NOT IN ('postgres', 'ligasystem_owner')) THEN
    RAISE EXCEPTION 'pedido de ligação encerrado ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS callback_requests_guarda ON callback_requests;
CREATE TRIGGER callback_requests_guarda BEFORE UPDATE ON callback_requests FOR EACH ROW EXECUTE FUNCTION callback_requests_guarda();

CREATE OR REPLACE FUNCTION callback_attempts_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'tentativa de ligação não pode ser alterada' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS callback_attempts_guarda ON callback_attempts;
CREATE TRIGGER callback_attempts_guarda BEFORE UPDATE ON callback_attempts FOR EACH ROW EXECUTE FUNCTION callback_attempts_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['callback_requests', 'callback_attempts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON callback_requests, callback_attempts TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['callback_requests', 'callback_attempts'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
