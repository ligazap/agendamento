-- Regulação do SUS (ADR-713): vagas oferecidas à central e pacientes regulados. Sem integração com o SISREG: digitação ou planilha.
CREATE TABLE regulation_offers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  month        date NOT NULL CHECK (extract(day FROM month) = 1),
  procedure_id uuid NOT NULL,
  quantity     integer NOT NULL CHECK (quantity BETWEEN 1 AND 9999),
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, month, procedure_id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id)
);
-- vagas sem paciente devolvidas à central: só acrescenta
CREATE TABLE regulation_returns (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  offer_id     uuid NOT NULL,
  quantity     integer NOT NULL CHECK (quantity BETWEEN 1 AND 9999),
  reason       text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, offer_id) REFERENCES regulation_offers(tenant_id, id)
);
CREATE INDEX regulation_returns_oferta_idx ON regulation_returns (tenant_id, offer_id);

CREATE TABLE regulation_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  request_code     text NOT NULL CHECK (request_code ~ '^[0-9A-Z]{4,20}$'),
  patient_id       uuid NOT NULL,
  procedure_id     uuid NOT NULL,
  regulated_on     date NOT NULL,
  regulated_time   time,
  due_on           date NOT NULL,
  risk             text CHECK (risk IN ('vermelho', 'amarelo', 'verde', 'azul')),
  requesting_unit  text CHECK (length(btrim(requesting_unit)) BETWEEN 2 AND 160),
  notes            text CHECK (length(btrim(notes)) BETWEEN 2 AND 1000),
  origin           text NOT NULL CHECK (origin IN ('digitacao', 'planilha')),
  appointment_id   uuid,
  status           text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'concluida', 'devolvida')),
  attendance       text CHECK (attendance IN ('compareceu', 'faltou')),
  return_reason    text CHECK (return_reason IN ('paciente_desistiu', 'sem_contato', 'sem_condicao_clinica', 'documento_incompleto', 'duplicada', 'indisponibilidade_hospital', 'obito', 'outro')),
  close_note       text CHECK (length(btrim(close_note)) BETWEEN 2 AND 1000),
  closed_at        timestamptz,
  closed_by        text,
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, request_code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'concluida') = (attendance IS NOT NULL)),
  CHECK ((status = 'devolvida') = (return_reason IS NOT NULL)),
  CHECK ((status = 'aberta') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE INDEX regulation_requests_abertas_idx ON regulation_requests (tenant_id, due_on) WHERE status = 'aberta';
CREATE INDEX regulation_requests_mes_idx ON regulation_requests (tenant_id, regulated_on, procedure_id);
CREATE INDEX regulation_requests_paciente_idx ON regulation_requests (tenant_id, patient_id);
CREATE UNIQUE INDEX regulation_requests_agendamento_uq ON regulation_requests (tenant_id, appointment_id) WHERE appointment_id IS NOT NULL AND status <> 'devolvida';

-- o código e a origem não mudam; encerrada só volta a "aberta" (o administrador reabre)
CREATE FUNCTION regulation_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE muda text[] := ARRAY['status', 'attendance', 'return_reason', 'close_note', 'closed_at', 'closed_by', 'patient_id'];
BEGIN
  IF NEW.request_code <> OLD.request_code OR NEW.origin <> OLD.origin OR NEW.created_at <> OLD.created_at OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'a identificação da solicitação não muda' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'aberta' AND (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id')
     AND (NEW.status <> 'aberta' OR (to_jsonb(NEW) - muda) IS DISTINCT FROM (to_jsonb(OLD) - muda)) THEN
    RAISE EXCEPTION 'solicitação encerrada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER regulation_requests_guarda BEFORE UPDATE ON regulation_requests FOR EACH ROW EXECUTE FUNCTION regulation_requests_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['regulation_offers', 'regulation_returns', 'regulation_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON regulation_offers, regulation_requests TO ligasystem_app;
GRANT SELECT, INSERT ON regulation_returns TO ligasystem_app;
