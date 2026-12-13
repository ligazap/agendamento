-- =====================================================================================
-- 172 · Autorização prévia com prazo (ADR-186)
-- Pedido de autorização à operadora para o agendamento que aguarda a senha: protocolo da operadora, data do pedido
-- e prazo de resposta (pelo tipo do atendimento, ou informado). A resposta (autorizada com a senha, ou negada) vai
-- para o financeiro do agendamento. Um pedido aberto por agendamento; o pedido respondido não muda.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS authorization_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  insurer_id         uuid,
  operator_protocol  text CHECK (operator_protocol IS NULL OR length(operator_protocol) BETWEEN 3 AND 60),
  channel            text NOT NULL CHECK (channel IN ('portal_operadora','telefone','email','tiss','presencial')),
  due_at             timestamptz NOT NULL,
  status             text NOT NULL DEFAULT 'solicitada' CHECK (status IN ('solicitada','autorizada','negada','cancelada')),
  note               text CHECK (note IS NULL OR length(note) BETWEEN 3 AND 300),
  requested_by       text NOT NULL,
  requested_at       timestamptz NOT NULL DEFAULT now(),
  result_at          timestamptz,
  result_by          text,
  result_note        text CHECK (result_note IS NULL OR length(result_note) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, insurer_id) REFERENCES insurers(tenant_id, id),
  CHECK (due_at > requested_at),
  CHECK ((status = 'solicitada') = (result_at IS NULL) AND (result_at IS NULL) = (result_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS authorization_requests_aberto_uq ON authorization_requests (tenant_id, appointment_id) WHERE status = 'solicitada';
CREATE INDEX IF NOT EXISTS authorization_requests_prazo_idx ON authorization_requests (tenant_id, due_at) WHERE status = 'solicitada';

CREATE OR REPLACE FUNCTION authorization_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','result_at','result_by','result_note'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'solicitada' THEN
    RAISE EXCEPTION 'pedido de autorização respondido não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS authorization_requests_guarda ON authorization_requests;
CREATE TRIGGER authorization_requests_guarda BEFORE UPDATE ON authorization_requests FOR EACH ROW EXECUTE FUNCTION authorization_requests_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['authorization_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON authorization_requests TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON authorization_requests FROM %I', r);
    END IF;
  END LOOP;
END $$;
