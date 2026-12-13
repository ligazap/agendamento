-- =====================================================================================
-- 144 · Interconsulta: pedido de parecer (ADR-157)
-- O médico assistente pede o parecer de outra especialidade (paciente ambulatorial ou internado), com a pergunta e a
-- prioridade, que define o prazo (urgente 24 h, prioritária 72 h, rotina 7 dias). O pedido pode ganhar uma consulta
-- de parecer na agenda e recebe a resposta do especialista uma vez. Diferente do encaminhamento (ADR-101), o
-- paciente continua com o médico assistente. Resposta e cancelamento são finais.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS consult_requests (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES tenants(id),
  code                    text NOT NULL CHECK (code ~ '^ITC-\d{4}-\d{6}$'),
  patient_id              uuid NOT NULL,
  requesting_professional_id uuid NOT NULL,
  specialty_id            uuid NOT NULL,
  target_professional_id  uuid,
  setting                 text NOT NULL CHECK (setting IN ('ambulatorial','internado')),
  location                text CHECK (location IS NULL OR length(location) BETWEEN 2 AND 80),
  priority                text NOT NULL CHECK (priority IN ('rotina','prioritaria','urgente')),
  question                text NOT NULL CHECK (length(question) BETWEEN 10 AND 2000),
  due_at                  timestamptz NOT NULL,
  status                  text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','agendada','respondida','cancelada')),
  appointment_id          uuid,
  answer                  text CHECK (answer IS NULL OR length(answer) BETWEEN 10 AND 4000),
  answered_professional_id uuid,
  answered_at             timestamptz,
  answered_by             text,
  cancel_reason           text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 3 AND 300),
  cancelled_at            timestamptz,
  cancelled_by            text,
  created_by              text NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, requesting_professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties(tenant_id, id),
  FOREIGN KEY (tenant_id, target_professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, answered_professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK (due_at > created_at),
  CHECK (status <> 'agendada' OR appointment_id IS NOT NULL),
  CHECK ((status = 'respondida') = (answered_at IS NOT NULL) AND (answered_at IS NULL) = (answered_by IS NULL)
     AND (answered_at IS NULL) = (answer IS NULL) AND (answered_at IS NULL) = (answered_professional_id IS NULL)),
  CHECK ((status = 'cancelada') = (cancelled_at IS NOT NULL) AND (cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancelled_at IS NULL) = (cancel_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS consult_requests_status_idx ON consult_requests (tenant_id, status, due_at);
CREATE INDEX IF NOT EXISTS consult_requests_patient_idx ON consult_requests (patient_id);
CREATE INDEX IF NOT EXISTS consult_requests_req_idx ON consult_requests (requesting_professional_id);
CREATE INDEX IF NOT EXISTS consult_requests_specialty_idx ON consult_requests (specialty_id);
CREATE INDEX IF NOT EXISTS consult_requests_target_idx ON consult_requests (target_professional_id) WHERE target_professional_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS consult_requests_answered_idx ON consult_requests (answered_professional_id) WHERE answered_professional_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS consult_requests_appointment_idx ON consult_requests (appointment_id) WHERE appointment_id IS NOT NULL;

-- o pedido só recebe a consulta, a resposta ou o cancelamento; respondido ou cancelado, não muda
CREATE OR REPLACE FUNCTION consult_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','appointment_id','answer','answered_professional_id','answered_at','answered_by','cancel_reason','cancelled_at','cancelled_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status IN ('respondida','cancelada') THEN
    RAISE EXCEPTION 'interconsulta não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS consult_requests_guarda ON consult_requests;
CREATE TRIGGER consult_requests_guarda BEFORE UPDATE ON consult_requests FOR EACH ROW EXECUTE FUNCTION consult_requests_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['consult_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON consult_requests TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON consult_requests FROM %I', r);
    END IF;
  END LOOP;
END $$;
