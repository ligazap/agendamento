-- =====================================================================================
-- 130 · Remarcação em lote (ADR-142)
-- Lote de remarcação a partir de um bloqueio de agenda, da ausência de um profissional ou de uma lista de agendamentos.
-- Para cada agendamento o sistema propõe o próximo horário livre (mesmo profissional, ou qualquer um da grade), sem
-- repetir horário dentro do lote. A recepção confirma o lote: cada item é remarcado pelo núcleo da agenda (o paciente
-- é avisado pelo LigaZap); o item sem horário ou que falha fica registrado, sem desfazer os outros.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS reschedule_batches (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^RML-\d{4}-\d{6}$'),
  origin             text NOT NULL CHECK (origin IN ('bloqueio','ausencia','manual')),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 5 AND 300),
  from_date          date NOT NULL,
  same_professional  boolean NOT NULL,
  status             text NOT NULL DEFAULT 'proposto' CHECK (status IN ('proposto','concluido','cancelado')),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  finished_by        text,
  finished_at        timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK ((status = 'proposto') = (finished_at IS NULL) AND (finished_at IS NULL) = (finished_by IS NULL))
);
CREATE INDEX IF NOT EXISTS reschedule_batches_status_idx ON reschedule_batches (tenant_id, status, created_at);

CREATE TABLE IF NOT EXISTS reschedule_batch_items (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  batch_id           uuid NOT NULL,
  appointment_id     uuid NOT NULL,
  original_start     timestamptz NOT NULL,
  proposed_start     timestamptz,
  proposed_end       timestamptz,
  professional_id    uuid,
  room_id            uuid,
  equipment_id       uuid,
  chair_id           uuid,
  status             text NOT NULL CHECK (status IN ('proposto','sem_horario','remarcado','ignorado','falhou')),
  new_appointment_id uuid,
  error              text CHECK (error IS NULL OR length(error) <= 300),
  UNIQUE (tenant_id, id),
  UNIQUE (batch_id, appointment_id),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES reschedule_batches(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, new_appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((proposed_start IS NULL) = (proposed_end IS NULL) AND (proposed_start IS NULL) = (room_id IS NULL)),
  CHECK (status <> 'proposto' OR proposed_start IS NOT NULL),
  CHECK ((status = 'remarcado') = (new_appointment_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS reschedule_batch_items_batch_idx ON reschedule_batch_items (batch_id);
CREATE INDEX IF NOT EXISTS reschedule_batch_items_appointment_idx ON reschedule_batch_items (appointment_id);
CREATE INDEX IF NOT EXISTS reschedule_batch_items_new_idx ON reschedule_batch_items (new_appointment_id) WHERE new_appointment_id IS NOT NULL;

CREATE OR REPLACE FUNCTION reschedule_batches_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','finished_by','finished_at'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'proposto' THEN
    RAISE EXCEPTION 'lote de remarcação não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reschedule_batches_guarda ON reschedule_batches;
CREATE TRIGGER reschedule_batches_guarda BEFORE UPDATE ON reschedule_batches FOR EACH ROW EXECUTE FUNCTION reschedule_batches_guarda();

CREATE OR REPLACE FUNCTION reschedule_batch_items_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','new_appointment_id','error'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status NOT IN ('proposto','sem_horario') THEN
    RAISE EXCEPTION 'item do lote não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reschedule_batch_items_guarda ON reschedule_batch_items;
CREATE TRIGGER reschedule_batch_items_guarda BEFORE UPDATE ON reschedule_batch_items FOR EACH ROW EXECUTE FUNCTION reschedule_batch_items_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['reschedule_batches', 'reschedule_batch_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON reschedule_batches, reschedule_batch_items TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON reschedule_batches, reschedule_batch_items FROM %I', r);
    END IF;
  END LOOP;
END $$;
