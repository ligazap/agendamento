-- =====================================================================================
-- 170 · Check-out da consulta (ADR-184)
-- Na saída do atendimento, a recepção confere as pendências do paciente (retorno a marcar, exames e encaminhamentos
-- internos sem agendamento, documentos a entregar) e conclui o check-out: concluído ou com pendência (para ligar
-- depois). Um por atendimento; o retrato das pendências fica congelado.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS appointment_checkouts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  outcome            text NOT NULL CHECK (outcome IN ('concluido','pendente')),
  pending_count      integer NOT NULL CHECK (pending_count BETWEEN 0 AND 100),
  pending            jsonb NOT NULL CHECK (jsonb_typeof(pending) = 'array'),
  note               text CHECK (note IS NULL OR length(note) BETWEEN 3 AND 500),
  done_by            text NOT NULL,
  done_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (outcome = 'concluido' OR pending_count > 0)
);
CREATE INDEX IF NOT EXISTS appointment_checkouts_done_idx ON appointment_checkouts (tenant_id, done_at DESC);

CREATE OR REPLACE FUNCTION appointment_checkouts_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY[]::text[];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR TRUE THEN
    RAISE EXCEPTION 'check-out não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS appointment_checkouts_guarda ON appointment_checkouts;
CREATE TRIGGER appointment_checkouts_guarda BEFORE UPDATE ON appointment_checkouts FOR EACH ROW EXECUTE FUNCTION appointment_checkouts_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['appointment_checkouts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON appointment_checkouts TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON appointment_checkouts FROM %I', r);
    END IF;
  END LOOP;
END $$;
