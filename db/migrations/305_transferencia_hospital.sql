-- Transferência entre hospitais (ADR-720): o pedido de entrada ou de saída, os contatos, o aceite, a viagem e a chegada.
CREATE TABLE hospital_transfers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL CHECK (code ~ '^TRF-\d{4}-\d{6}$'),
  direction       text NOT NULL CHECK (direction IN ('entrada', 'saida')),
  patient_id      uuid,
  patient_name    text CHECK (length(btrim(patient_name)) BETWEEN 3 AND 160),   -- só na entrada, até o cadastro
  reason          text NOT NULL CHECK (reason IN ('recurso', 'especialidade', 'uti', 'convenio', 'familia', 'continuidade', 'outro')),
  priority        text NOT NULL CHECK (priority IN ('emergencia', 'urgente', 'eletiva')),
  bed_need        text NOT NULL CHECK (bed_need IN ('enfermaria', 'uti', 'isolamento', 'emergencia', 'procedimento')),
  needs           text CHECK (length(btrim(needs)) BETWEEN 2 AND 500),
  summary         text CHECK (length(btrim(summary)) BETWEEN 20 AND 6000),
  physician       text CHECK (length(btrim(physician)) BETWEEN 3 AND 160),   -- médico que pede, com o CRM
  status          text NOT NULL DEFAULT 'procurando' CHECK (status IN ('procurando', 'aceita', 'a_caminho', 'concluida', 'cancelada')),
  other_hospital  text CHECK (length(btrim(other_hospital)) BETWEEN 2 AND 160),
  accepted_by     text CHECK (length(btrim(accepted_by)) BETWEEN 3 AND 160),   -- médico que aceita, com o CRM
  zero_vacancy    boolean NOT NULL DEFAULT false,   -- vaga zero: a central manda, sem aceite do destino
  regulation_ref  text CHECK (length(btrim(regulation_ref)) BETWEEN 2 AND 60),
  bed             text CHECK (length(btrim(bed)) BETWEEN 1 AND 60),
  transport       text CHECK (transport IN ('ambulancia_basica', 'uti_movel', 'aereo', 'proprio', 'outro')),
  crew            text CHECK (length(btrim(crew)) BETWEEN 3 AND 200),
  consent         text CHECK (consent IN ('paciente', 'responsavel', 'risco_iminente')),
  requested_at    timestamptz NOT NULL DEFAULT now(),
  accepted_at     timestamptz,
  departed_at     timestamptz,
  arrived_at      timestamptz,
  closed_at       timestamptz,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (patient_id IS NOT NULL OR (direction = 'entrada' AND patient_name IS NOT NULL)),
  CHECK (status NOT IN ('aceita', 'a_caminho', 'concluida') OR (accepted_at IS NOT NULL AND accepted_by IS NOT NULL AND other_hospital IS NOT NULL)),
  CHECK (NOT zero_vacancy OR (priority = 'emergencia' AND regulation_ref IS NOT NULL)),
  CHECK (status NOT IN ('a_caminho', 'concluida') OR direction = 'entrada' OR (departed_at IS NOT NULL AND transport IS NOT NULL AND summary IS NOT NULL AND physician IS NOT NULL AND consent IS NOT NULL)),
  CHECK (status <> 'concluida' OR (arrived_at IS NOT NULL AND patient_id IS NOT NULL)),
  CHECK ((status IN ('concluida', 'cancelada')) = (closed_at IS NOT NULL))
);
CREATE INDEX hospital_transfers_abertas_idx ON hospital_transfers (tenant_id, status) WHERE status NOT IN ('concluida', 'cancelada');
CREATE INDEX hospital_transfers_paciente_idx ON hospital_transfers (tenant_id, patient_id);

CREATE TABLE hospital_transfer_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  transfer_id  uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('pedido', 'contato', 'recusa', 'aceite', 'desistencia', 'saida', 'chegada', 'cancelamento', 'nota')),
  hospital     text CHECK (length(btrim(hospital)) BETWEEN 2 AND 160),
  person       text CHECK (length(btrim(person)) BETWEEN 2 AND 160),
  happened_at  timestamptz NOT NULL,
  note         text CHECK (length(btrim(note)) BETWEEN 2 AND 1000),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, transfer_id) REFERENCES hospital_transfers(tenant_id, id),
  CHECK (kind NOT IN ('recusa', 'desistencia', 'cancelamento', 'nota') OR note IS NOT NULL),
  CHECK (kind NOT IN ('contato', 'recusa') OR hospital IS NOT NULL)
);
CREATE INDEX hospital_transfer_events_idx ON hospital_transfer_events (tenant_id, transfer_id, happened_at);

-- quem viajou com o resumo tem de encontrar o mesmo resumo aqui: depois da saída o texto não muda; encerrada não muda mais
CREATE FUNCTION hospital_transfers_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.code, NEW.direction, NEW.created_by, NEW.created_at, NEW.requested_at) IS DISTINCT FROM (OLD.code, OLD.direction, OLD.created_by, OLD.created_at, OLD.requested_at)
     OR (OLD.departed_at IS NOT NULL AND (NEW.summary, NEW.physician, NEW.departed_at, NEW.consent) IS DISTINCT FROM (OLD.summary, OLD.physician, OLD.departed_at, OLD.consent))
     OR (OLD.status IN ('concluida', 'cancelada') AND (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id')) THEN
    RAISE EXCEPTION 'transferência não pode ser alterada assim' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hospital_transfers_guarda BEFORE UPDATE ON hospital_transfers FOR EACH ROW EXECUTE FUNCTION hospital_transfers_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hospital_transfers', 'hospital_transfer_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON hospital_transfers TO ligasystem_app;
GRANT SELECT, INSERT ON hospital_transfer_events TO ligasystem_app;
