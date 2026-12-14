-- =====================================================================================
-- 135 · Agendamento recorrente (ADR-147)
-- Série de sessões (psico-oncologia, nutrição, fisioterapia, curativo): N sessões nos dias da semana escolhidos, no
-- horário mais próximo do preferido; dia sem vaga passa para o próximo dia da série. Alterar os dias ou o horário
-- remarca as sessões futuras; encerrar cancela as futuras. O agendamento guarda a série e o número da sessão.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS appointment_series (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^SER-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  procedure_id       uuid NOT NULL,
  professional_id    uuid,
  weekdays           smallint[] NOT NULL CHECK (cardinality(weekdays) BETWEEN 1 AND 6 AND 0 <= ALL(weekdays) AND 6 >= ALL(weekdays)),
  preferred_time     time NOT NULL,
  start_date         date NOT NULL,
  sessions           integer NOT NULL CHECK (sessions BETWEEN 2 AND 60),
  notes              text CHECK (notes IS NULL OR length(notes) <= 500),
  status             text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','encerrada')),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  closed_by          text,
  close_reason       text CHECK (close_reason IS NULL OR length(close_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK ((status = 'encerrada') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS appointment_series_patient_idx ON appointment_series (tenant_id, patient_id, status);
CREATE INDEX IF NOT EXISTS appointment_series_procedure_idx ON appointment_series (procedure_id);
CREATE INDEX IF NOT EXISTS appointment_series_professional_idx ON appointment_series (professional_id) WHERE professional_id IS NOT NULL;

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS series_id uuid;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS series_session integer CHECK (series_session IS NULL OR series_session BETWEEN 1 AND 200);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_series_fk') THEN
    ALTER TABLE appointments ADD CONSTRAINT appointments_series_fk FOREIGN KEY (tenant_id, series_id) REFERENCES appointment_series(tenant_id, id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS appointments_series_idx ON appointments (series_id) WHERE series_id IS NOT NULL;

CREATE OR REPLACE FUNCTION appointment_series_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['weekdays','preferred_time','status','closed_at','closed_by','close_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status = 'encerrada' THEN
    RAISE EXCEPTION 'série de agendamentos não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS appointment_series_guarda ON appointment_series;
CREATE TRIGGER appointment_series_guarda BEFORE UPDATE ON appointment_series FOR EACH ROW EXECUTE FUNCTION appointment_series_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['appointment_series'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON appointment_series TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON appointment_series FROM %I', r);
    END IF;
  END LOOP;
END $$;
