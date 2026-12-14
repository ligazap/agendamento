-- =====================================================================================
-- 137 · Atendimento em grupo (ADR-149)
-- Sessão coletiva (educação pré-quimioterapia, grupo de apoio, reabilitação) com profissional, sala, horário e
-- capacidade. A sessão reserva o profissional e a sala na agenda por um bloqueio (schedule_blocks). Inscrições até a
-- capacidade; depois, lista de espera da turma, promovida quando alguém sai. Presença por participante ao fim.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS group_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^GRP-\d{4}-\d{6}$'),
  title              text NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  kind               text NOT NULL CHECK (kind IN ('educacao','apoio','reabilitacao','outro')),
  professional_id    uuid NOT NULL,
  room_id            uuid,
  start_at           timestamptz NOT NULL,
  end_at             timestamptz NOT NULL,
  capacity           integer NOT NULL CHECK (capacity BETWEEN 2 AND 50),
  notes              text CHECK (notes IS NULL OR length(notes) <= 500),
  block_id           uuid NOT NULL,
  status             text NOT NULL DEFAULT 'agendada' CHECK (status IN ('agendada','realizada','cancelada')),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  closed_by          text,
  cancel_reason      text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, room_id) REFERENCES rooms(tenant_id, id),
  FOREIGN KEY (block_id) REFERENCES schedule_blocks(id),
  CHECK (end_at > start_at AND end_at - start_at <= interval '8 hours'),
  CHECK ((status = 'agendada') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL)),
  CHECK ((status = 'cancelada') = (cancel_reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS group_sessions_start_idx ON group_sessions (tenant_id, start_at);
CREATE INDEX IF NOT EXISTS group_sessions_professional_idx ON group_sessions (professional_id);
CREATE INDEX IF NOT EXISTS group_sessions_room_idx ON group_sessions (room_id) WHERE room_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS group_sessions_block_idx ON group_sessions (block_id);

CREATE TABLE IF NOT EXISTS group_enrollments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  session_id         uuid NOT NULL,
  patient_id         uuid NOT NULL,
  status             text NOT NULL CHECK (status IN ('inscrito','espera','presente','faltou','cancelado')),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz,
  updated_by         text,
  cancel_reason      text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, session_id) REFERENCES group_sessions(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'cancelado') = (cancel_reason IS NOT NULL)),
  CHECK ((updated_at IS NULL) = (updated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS group_enrollments_ativa ON group_enrollments (session_id, patient_id) WHERE status <> 'cancelado';
CREATE INDEX IF NOT EXISTS group_enrollments_patient_idx ON group_enrollments (tenant_id, patient_id);

-- a sessão só muda a situação (uma vez)
CREATE OR REPLACE FUNCTION group_sessions_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','closed_at','closed_by','cancel_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'agendada' THEN
    RAISE EXCEPTION 'sessão de grupo não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS group_sessions_guarda ON group_sessions;
CREATE TRIGGER group_sessions_guarda BEFORE UPDATE ON group_sessions FOR EACH ROW EXECUTE FUNCTION group_sessions_guarda();

-- a inscrição só muda a situação; cancelada, presença e falta são finais
CREATE OR REPLACE FUNCTION group_enrollments_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','updated_at','updated_by','cancel_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status IN ('presente','faltou','cancelado') THEN
    RAISE EXCEPTION 'inscrição não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS group_enrollments_guarda ON group_enrollments;
CREATE TRIGGER group_enrollments_guarda BEFORE UPDATE ON group_enrollments FOR EACH ROW EXECUTE FUNCTION group_enrollments_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['group_sessions', 'group_enrollments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON group_sessions, group_enrollments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON group_sessions, group_enrollments FROM %I', r);
    END IF;
  END LOOP;
END $$;
