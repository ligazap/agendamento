-- =====================================================================================
-- 190 · Segunda opinião (ADR-206)
-- Pedido de segunda opinião oncológica vindo de fora: a pergunta clínica, a origem e a lista dos exames trazidos
-- (só a descrição, sem arquivo). Um especialista faz a triagem (aceita com prioridade e prazo, ou recusa com o motivo)
-- e a recepção marca a consulta da especialidade. Prazo de marcação: urgente 3 dias, alta 7, normal 15.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS second_opinion_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  specialty_id       uuid NOT NULL,
  origin_institution text CHECK (origin_institution IS NULL OR length(origin_institution) <= 200),
  origin_physician   text CHECK (origin_physician IS NULL OR length(origin_physician) <= 120),
  question           text NOT NULL CHECK (length(question) BETWEEN 10 AND 2000),
  informed_diagnosis text CHECK (informed_diagnosis IS NULL OR length(informed_diagnosis) <= 300),
  documents          jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(documents) = 'array' AND jsonb_array_length(documents) <= 30),
  status             text NOT NULL DEFAULT 'recebido' CHECK (status IN ('recebido','aceito','recusado','agendado','cancelado')),
  priority           waitlist_priority,
  due_date           date,
  professional_id    uuid,
  triage_note        text CHECK (triage_note IS NULL OR length(triage_note) <= 500),
  triaged_at         timestamptz,
  triaged_by         text,
  appointment_id     uuid,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  closed_by          text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'recebido') = (triaged_at IS NULL) OR status = 'cancelado'),
  CHECK ((triaged_at IS NULL) = (triaged_by IS NULL)),
  CHECK (status NOT IN ('aceito','agendado') OR (priority IS NOT NULL AND due_date IS NOT NULL)),
  CHECK (status <> 'recusado' OR triage_note IS NOT NULL),
  CHECK ((status = 'agendado') = (appointment_id IS NOT NULL)),
  CHECK ((status IN ('recusado','agendado','cancelado')) = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE INDEX IF NOT EXISTS second_opinion_requests_sit_idx ON second_opinion_requests (tenant_id, status, created_at);
CREATE INDEX IF NOT EXISTS second_opinion_requests_paciente_idx ON second_opinion_requests (tenant_id, patient_id);

-- Só andam para a frente: recebido → aceito/recusado/cancelado; aceito → agendado/cancelado. Os dados do pedido não mudam.
CREATE OR REPLACE FUNCTION second_opinion_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','priority','due_date','professional_id','triage_note','triaged_at','triaged_by','appointment_id','closed_at','closed_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis)
     OR NOT ((OLD.status = 'recebido' AND NEW.status IN ('aceito','recusado','cancelado'))
          OR (OLD.status = 'aceito' AND NEW.status IN ('agendado','cancelado'))) THEN
    RAISE EXCEPTION 'segunda opinião encerrada ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'aceito' AND (NEW.priority, NEW.due_date, NEW.triaged_at, NEW.triaged_by) IS DISTINCT FROM (OLD.priority, OLD.due_date, OLD.triaged_at, OLD.triaged_by) THEN
    RAISE EXCEPTION 'a triagem não pode ser refeita' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS second_opinion_requests_guarda ON second_opinion_requests;
CREATE TRIGGER second_opinion_requests_guarda BEFORE UPDATE ON second_opinion_requests FOR EACH ROW EXECUTE FUNCTION second_opinion_requests_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['second_opinion_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON second_opinion_requests TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['second_opinion_requests'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
