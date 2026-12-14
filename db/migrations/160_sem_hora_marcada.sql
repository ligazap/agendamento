-- =====================================================================================
-- 160 · Atendimento sem hora marcada (ADR-174)
-- Serviço por ordem de chegada (ex.: coleta de laboratório das 7h às 10h) com cota diária: o paciente (bot, portal) ou
-- a recepção reserva a vaga do dia, sem horário; na chegada, a recepção dá a senha pela ordem. A reserva só muda de
-- situação (reservada → chegou → atendida; cancelada ou falta) e, fechada, não muda mais.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS walkin_services (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  name               text NOT NULL CHECK (length(name) BETWEEN 3 AND 80),
  weekdays           integer[] NOT NULL CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[0,1,2,3,4,5,6]),
  start_time         time NOT NULL,
  end_time           time NOT NULL CHECK (end_time > start_time),
  daily_quota        integer NOT NULL CHECK (daily_quota BETWEEN 1 AND 1000),
  bot_bookable       boolean NOT NULL DEFAULT true,
  instructions       text CHECK (instructions IS NULL OR length(instructions) <= 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS walkin_services_ativo_uq ON walkin_services (tenant_id, procedure_id) WHERE active;

CREATE TABLE IF NOT EXISTS walkin_bookings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  service_id         uuid NOT NULL,
  patient_id         uuid NOT NULL,
  day                date NOT NULL,
  channel            text NOT NULL CHECK (channel IN ('recepcao','whatsapp','portal','sistema')),
  status             text NOT NULL DEFAULT 'reservada' CHECK (status IN ('reservada','chegou','atendida','cancelada','faltou')),
  ticket             integer CHECK (ticket IS NULL OR ticket > 0),
  arrived_at         timestamptz,
  finished_at        timestamptz,
  closed_at          timestamptz,
  closed_by          text,
  close_reason       text CHECK (close_reason IS NULL OR length(close_reason) BETWEEN 3 AND 300),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, service_id) REFERENCES walkin_services(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((ticket IS NULL) = (arrived_at IS NULL)),
  CHECK ((status IN ('chegou','atendida')) = (arrived_at IS NOT NULL)),
  CHECK ((status = 'atendida') = (finished_at IS NOT NULL)),
  CHECK ((status IN ('cancelada','faltou')) = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS walkin_bookings_ativa_uq ON walkin_bookings (tenant_id, service_id, patient_id, day) WHERE status IN ('reservada','chegou','atendida');
CREATE UNIQUE INDEX IF NOT EXISTS walkin_bookings_senha_uq ON walkin_bookings (service_id, day, ticket) WHERE ticket IS NOT NULL;
CREATE INDEX IF NOT EXISTS walkin_bookings_dia_idx ON walkin_bookings (service_id, day);
CREATE INDEX IF NOT EXISTS walkin_bookings_patient_idx ON walkin_bookings (patient_id);

CREATE OR REPLACE FUNCTION walkin_services_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'serviço sem hora marcada não pode ser alterado: desative e crie outro' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS walkin_services_guarda ON walkin_services;
CREATE TRIGGER walkin_services_guarda BEFORE UPDATE ON walkin_services FOR EACH ROW EXECUTE FUNCTION walkin_services_guarda();

CREATE OR REPLACE FUNCTION walkin_bookings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','ticket','arrived_at','finished_at','closed_at','closed_by','close_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status IN ('atendida','cancelada','faltou') THEN
    RAISE EXCEPTION 'reserva sem hora marcada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS walkin_bookings_guarda ON walkin_bookings;
CREATE TRIGGER walkin_bookings_guarda BEFORE UPDATE ON walkin_bookings FOR EACH ROW EXECUTE FUNCTION walkin_bookings_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['walkin_services', 'walkin_bookings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON walkin_services, walkin_bookings TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON walkin_services, walkin_bookings FROM %I', r);
    END IF;
  END LOOP;
END $$;
