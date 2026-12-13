-- =====================================================================================
-- 142 · Reserva temporária de vaga (ADR-155)
-- Um horário fica reservado por alguns minutos (1 a 15) enquanto a recepção ou o bot confirmam com o paciente: a busca
-- de horários não o oferece e o agendamento de outro paciente é recusado. Agendar com a reserva a consome; sem
-- confirmação, ela vence sozinha. Ativa = situação ativa e validade no futuro.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS slot_holds (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  appointment_type   text NOT NULL CHECK (appointment_type IN ('consulta','exame','cirurgia','medicacao')),
  professional_id    uuid,
  room_id            uuid NOT NULL,
  equipment_id       uuid,
  chair_id           uuid,
  start_at           timestamptz NOT NULL,
  end_at             timestamptz NOT NULL,
  patient_id         uuid,
  note               text CHECK (note IS NULL OR length(note) <= 200),
  source             text NOT NULL CHECK (source IN ('recepcao','bot')),
  expires_at         timestamptz NOT NULL,
  status             text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','usada','liberada')),
  appointment_id     uuid,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  released_at        timestamptz,
  released_by        text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, room_id) REFERENCES rooms(tenant_id, id),
  FOREIGN KEY (tenant_id, equipment_id) REFERENCES equipments(tenant_id, id),
  FOREIGN KEY (tenant_id, chair_id) REFERENCES chairs(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK (end_at > start_at),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes'),
  CHECK ((status = 'usada') = (appointment_id IS NOT NULL)),
  CHECK ((status = 'liberada') = (released_at IS NOT NULL) AND (released_at IS NULL) = (released_by IS NULL))
);
CREATE INDEX IF NOT EXISTS slot_holds_ativas_idx ON slot_holds USING gist (tenant_id, tstzrange(start_at, end_at)) WHERE status = 'ativa';
CREATE INDEX IF NOT EXISTS slot_holds_expires_idx ON slot_holds (tenant_id, expires_at) WHERE status = 'ativa';
CREATE INDEX IF NOT EXISTS slot_holds_procedure_idx ON slot_holds (procedure_id);
CREATE INDEX IF NOT EXISTS slot_holds_professional_idx ON slot_holds (professional_id) WHERE professional_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS slot_holds_room_idx ON slot_holds (room_id);
CREATE INDEX IF NOT EXISTS slot_holds_equipment_idx ON slot_holds (equipment_id) WHERE equipment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS slot_holds_chair_idx ON slot_holds (chair_id) WHERE chair_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS slot_holds_patient_idx ON slot_holds (patient_id) WHERE patient_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS slot_holds_appointment_idx ON slot_holds (appointment_id) WHERE appointment_id IS NOT NULL;

-- a reserva só é usada ou liberada, uma vez
CREATE OR REPLACE FUNCTION slot_holds_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','appointment_id','released_at','released_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'ativa' THEN
    RAISE EXCEPTION 'reserva de vaga não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS slot_holds_guarda ON slot_holds;
CREATE TRIGGER slot_holds_guarda BEFORE UPDATE ON slot_holds FOR EACH ROW EXECUTE FUNCTION slot_holds_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['slot_holds'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON slot_holds TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON slot_holds FROM %I', r);
    END IF;
  END LOOP;
END $$;
