-- =====================================================================================
-- 168 · Mutirão de atendimento (ADR-182)
-- Dia extra de atendimento de um procedimento: abre uma grade de um dia só (schedule_templates com validade no dia)
-- e convoca em lote, pelo WhatsApp, quem espera aquele procedimento na lista de espera. Cada convite fica
-- registrado, para medir a adesão. Cancelar o mutirão desativa a grade (só sem agendamento ativo nele).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS task_forces (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(name) BETWEEN 3 AND 80),
  procedure_id       uuid NOT NULL,
  professional_id    uuid,
  room_id            uuid NOT NULL,
  day                date NOT NULL,
  start_time         time NOT NULL,
  end_time           time NOT NULL,
  slot_minutes       integer NOT NULL CHECK (slot_minutes BETWEEN 5 AND 240),
  template_id        uuid NOT NULL,
  status             text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','cancelado')),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  cancelled_at       timestamptz,
  cancelled_by       text,
  cancel_reason      text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (template_id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, room_id) REFERENCES rooms(tenant_id, id),
  FOREIGN KEY (tenant_id, template_id) REFERENCES schedule_templates(tenant_id, id),
  CHECK (end_time > start_time),
  CHECK ((status = 'cancelado') = (cancelled_at IS NOT NULL) AND (cancelled_at IS NULL) = (cancelled_by IS NULL)
         AND (cancelled_at IS NULL) = (cancel_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS task_forces_day_idx ON task_forces (tenant_id, day DESC);

CREATE TABLE IF NOT EXISTS task_force_invitations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  task_force_id      uuid NOT NULL,
  patient_id         uuid NOT NULL,
  waitlist_id        uuid,
  sent_by            text NOT NULL,
  sent_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (task_force_id, patient_id),
  FOREIGN KEY (tenant_id, task_force_id) REFERENCES task_forces(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, waitlist_id) REFERENCES waitlist(tenant_id, id)
);

CREATE OR REPLACE FUNCTION task_forces_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','cancelled_at','cancelled_by','cancel_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status = 'cancelado' THEN
    RAISE EXCEPTION 'mutirão não pode ser alterado: só cancelado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS task_forces_guarda ON task_forces;
CREATE TRIGGER task_forces_guarda BEFORE UPDATE ON task_forces FOR EACH ROW EXECUTE FUNCTION task_forces_guarda();

CREATE OR REPLACE FUNCTION task_force_invitations_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY[]::text[];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR TRUE THEN
    RAISE EXCEPTION 'convite de mutirão não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS task_force_invitations_guarda ON task_force_invitations;
CREATE TRIGGER task_force_invitations_guarda BEFORE UPDATE ON task_force_invitations FOR EACH ROW EXECUTE FUNCTION task_force_invitations_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['task_forces', 'task_force_invitations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON task_forces, task_force_invitations TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON task_forces, task_force_invitations FROM %I', r);
    END IF;
  END LOOP;
END $$;
