-- =====================================================================================
-- 132 · Transporte do paciente (ADR-144)
-- Pedido de transporte ligado ao agendamento: TFD, ambulância, van da prefeitura, carro do hospital ou outro, com o
-- local e o horário de embarque, a volta, o acompanhante e a mobilidade (deambula, cadeira de rodas, maca). Fluxo:
-- solicitado, confirmado (com a referência do transportador), realizado ou cancelado. Quando o agendamento é cancelado,
-- remarcado ou marcado como falta, um gatilho marca o transporte pendente para revisão; a recepção transfere o pedido
-- para o novo agendamento, mantém ou cancela.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS transport_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^TRP-\d{4}-\d{6}$'),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('tfd','ambulancia','van_prefeitura','carro_hospital','outro')),
  provider           text CHECK (provider IS NULL OR length(provider) BETWEEN 2 AND 120),
  pickup_place       text NOT NULL CHECK (length(pickup_place) BETWEEN 3 AND 200),
  pickup_at          timestamptz NOT NULL,
  return_trip        boolean NOT NULL DEFAULT true,
  companion          boolean NOT NULL DEFAULT false,
  mobility           text NOT NULL DEFAULT 'deambula' CHECK (mobility IN ('deambula','cadeira_de_rodas','maca')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 500),
  status             text NOT NULL DEFAULT 'solicitado' CHECK (status IN ('solicitado','confirmado','realizado','cancelado')),
  requested_by       text NOT NULL,
  requested_at       timestamptz NOT NULL DEFAULT now(),
  confirmed_by       text,
  confirmed_at       timestamptz,
  confirmation_ref   text CHECK (confirmation_ref IS NULL OR length(confirmation_ref) BETWEEN 2 AND 80),
  done_at            timestamptz,
  cancel_reason      text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 5 AND 300),
  needs_review       boolean NOT NULL DEFAULT false,
  review_reason      text CHECK (review_reason IS NULL OR length(review_reason) <= 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((confirmed_at IS NULL) = (confirmed_by IS NULL)),
  CHECK (status <> 'confirmado' OR confirmed_at IS NOT NULL),
  CHECK ((status = 'realizado') = (done_at IS NOT NULL)),
  CHECK ((status = 'cancelado') = (cancel_reason IS NOT NULL)),
  CHECK (needs_review = (review_reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS transport_requests_appointment_idx ON transport_requests (appointment_id);
CREATE INDEX IF NOT EXISTS transport_requests_patient_idx ON transport_requests (tenant_id, patient_id);
CREATE INDEX IF NOT EXISTS transport_requests_pickup_idx ON transport_requests (tenant_id, pickup_at) WHERE status IN ('solicitado','confirmado');

CREATE OR REPLACE FUNCTION transport_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['appointment_id','pickup_at','status','confirmed_by','confirmed_at','confirmation_ref','done_at','cancel_reason','needs_review','review_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status IN ('realizado','cancelado') THEN
    RAISE EXCEPTION 'pedido de transporte não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS transport_requests_guarda ON transport_requests;
CREATE TRIGGER transport_requests_guarda BEFORE UPDATE ON transport_requests FOR EACH ROW EXECUTE FUNCTION transport_requests_guarda();

-- Agendamento cancelado, remarcado ou com falta: o transporte pendente vai para revisão.
CREATE OR REPLACE FUNCTION transport_requests_revisao() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status::text IN ('cancelado','reagendado','faltou') THEN
    UPDATE transport_requests SET needs_review = true,
           review_reason = 'Agendamento ' || NEW.protocol || ' ' || CASE NEW.status::text WHEN 'reagendado' THEN 'remarcado' WHEN 'faltou' THEN 'com falta' ELSE 'cancelado' END
     WHERE appointment_id = NEW.id AND status IN ('solicitado','confirmado');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS appointments_transporte_revisao ON appointments;
CREATE TRIGGER appointments_transporte_revisao AFTER UPDATE OF status ON appointments FOR EACH ROW EXECUTE FUNCTION transport_requests_revisao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['transport_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON transport_requests TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON transport_requests FROM %I', r);
    END IF;
  END LOOP;
END $$;
