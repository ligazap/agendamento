-- =====================================================================================
-- 140 · Pedido de encaixe (ADR-153)
-- A recepção ou o bot pedem um encaixe (paciente, consulta, profissional, data desejada, turno, urgência e motivo); a
-- coordenação aprova com o horário (o encaixe é criado pelo núcleo da agenda e o paciente recebe a confirmação) ou
-- recusa com motivo (o paciente é avisado). Um pedido pendente por paciente, profissional e data.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS fit_in_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^PEC-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  procedure_id       uuid NOT NULL,
  professional_id    uuid NOT NULL,
  desired_date       date NOT NULL,
  shift              text NOT NULL DEFAULT 'qualquer' CHECK (shift IN ('manha','tarde','qualquer')),
  urgency            text NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal','urgente')),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 5 AND 300),
  source             text NOT NULL CHECK (source IN ('recepcao','bot')),
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovado','recusado','cancelado')),
  appointment_id     uuid,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  decided_at         timestamptz,
  decided_by         text,
  decision_note      text CHECK (decision_note IS NULL OR length(decision_note) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'pendente') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL)),
  CHECK ((status = 'aprovado') = (appointment_id IS NOT NULL)),
  CHECK (status NOT IN ('recusado','cancelado') OR decision_note IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS fit_in_requests_pendente ON fit_in_requests (tenant_id, patient_id, professional_id, desired_date) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS fit_in_requests_status_idx ON fit_in_requests (tenant_id, status, desired_date);
CREATE INDEX IF NOT EXISTS fit_in_requests_patient_idx ON fit_in_requests (patient_id);
CREATE INDEX IF NOT EXISTS fit_in_requests_procedure_idx ON fit_in_requests (procedure_id);
CREATE INDEX IF NOT EXISTS fit_in_requests_professional_idx ON fit_in_requests (professional_id);
CREATE INDEX IF NOT EXISTS fit_in_requests_appointment_idx ON fit_in_requests (appointment_id) WHERE appointment_id IS NOT NULL;

-- o pedido só recebe a decisão, uma vez
CREATE OR REPLACE FUNCTION fit_in_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','appointment_id','decided_at','decided_by','decision_note'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'pendente' THEN
    RAISE EXCEPTION 'pedido de encaixe não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fit_in_requests_guarda ON fit_in_requests;
CREATE TRIGGER fit_in_requests_guarda BEFORE UPDATE ON fit_in_requests FOR EACH ROW EXECUTE FUNCTION fit_in_requests_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fit_in_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON fit_in_requests TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON fit_in_requests FROM %I', r);
    END IF;
  END LOOP;
END $$;
