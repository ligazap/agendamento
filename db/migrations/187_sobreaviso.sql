-- =====================================================================================
-- 187 · Sobreaviso do dia (ADR-203)
-- Paciente que aceita vir com poucas horas de aviso, num dia: a vaga liberada no mesmo dia, perto demais para a
-- antecipação e a oferta em cascata, vai na hora para todos os compatíveis em sobreaviso (até 5), com o horário pronto
-- para marcar (standby.slot_available). Quem responder primeiro fica com a vaga.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS standby_entries (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  day                date NOT NULL,
  type               appointment_type NOT NULL CHECK (type IN ('consulta','exame')),
  procedure_id       uuid NOT NULL,
  professional_id    uuid,
  notice_minutes     integer NOT NULL DEFAULT 60 CHECK (notice_minutes BETWEEN 30 AND 240),
  status             text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','agendado','cancelado')),
  notified_count     integer NOT NULL DEFAULT 0,
  last_notified_at   timestamptz,
  appointment_id     uuid,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  closed_by          text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'agendado') = (appointment_id IS NOT NULL)),
  CHECK ((status = 'ativo') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS standby_entries_ativo_uq ON standby_entries (tenant_id, patient_id, day, procedure_id) WHERE status = 'ativo';
CREATE INDEX IF NOT EXISTS standby_entries_dia_idx ON standby_entries (tenant_id, day, status);

CREATE OR REPLACE FUNCTION standby_entries_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','closed_at','closed_by','appointment_id','notified_count','last_notified_at'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'ativo' THEN
    RAISE EXCEPTION 'sobreaviso encerrado ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS standby_entries_guarda ON standby_entries;
CREATE TRIGGER standby_entries_guarda BEFORE UPDATE ON standby_entries FOR EACH ROW EXECUTE FUNCTION standby_entries_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['standby_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON standby_entries TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['standby_entries'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
