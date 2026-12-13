-- =====================================================================================
-- 156 · Saldo de sessões autorizadas (ADR-170)
-- A guia do convênio autoriza N sessões de um procedimento (fisioterapia, quimioterapia, radioterapia) num período. Cada
-- agendamento pelo convênio consome uma sessão (agendado, confirmado, em atendimento ou realizado; cancelado, falta e
-- remarcado devolvem). Sem saldo ou com a guia vencida, o bot não marca e a equipe é avisada. A guia só é encerrada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS session_authorizations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  procedure_id       uuid NOT NULL,
  insurer_id         uuid NOT NULL,
  guide_number       text NOT NULL CHECK (length(guide_number) BETWEEN 3 AND 40),
  sessions           integer NOT NULL CHECK (sessions BETWEEN 1 AND 200),
  valid_from         date NOT NULL,
  valid_until        date NOT NULL CHECK (valid_until >= valid_from),
  notes              text CHECK (notes IS NULL OR length(notes) <= 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  closed_by          text,
  close_reason       text CHECK (close_reason IS NULL OR length(close_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, insurer_id) REFERENCES insurers(tenant_id, id),
  CHECK (active = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS session_authorizations_guia_uq ON session_authorizations (tenant_id, insurer_id, guide_number, procedure_id) WHERE active;
CREATE INDEX IF NOT EXISTS session_authorizations_busca_idx ON session_authorizations (patient_id, procedure_id, insurer_id) WHERE active;

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS session_authorization_id uuid;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_session_authorization_fk') THEN
    ALTER TABLE appointments ADD CONSTRAINT appointments_session_authorization_fk FOREIGN KEY (tenant_id, session_authorization_id) REFERENCES session_authorizations(tenant_id, id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS appointments_session_authorization_idx ON appointments (session_authorization_id) WHERE session_authorization_id IS NOT NULL;

CREATE OR REPLACE FUNCTION session_authorizations_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','closed_at','closed_by','close_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'guia de sessões não pode ser alterada: encerre e cadastre outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS session_authorizations_guarda ON session_authorizations;
CREATE TRIGGER session_authorizations_guarda BEFORE UPDATE ON session_authorizations FOR EACH ROW EXECUTE FUNCTION session_authorizations_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['session_authorizations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON session_authorizations TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON session_authorizations FROM %I', r);
    END IF;
  END LOOP;
END $$;
