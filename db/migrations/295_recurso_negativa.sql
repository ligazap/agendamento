-- Recurso de negativa de autorização do convênio (ADR-710). Não é o recurso de glosa (cobrança já feita, claim_denials).
--  - authorization_appeals: um recurso aberto por agendamento; indeferido, dá para recorrer de novo em outra instância.
--  - authorization_appeal_events: o andamento, só com inclusão.
CREATE TABLE authorization_appeals (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  code              text NOT NULL CHECK (code ~ '^RNG-\d{4}-\d{6}$'),
  appointment_id    uuid NOT NULL,
  patient_id        uuid NOT NULL,
  insurer_id        uuid,
  request_id        uuid,
  previous_id       uuid,
  instance          text NOT NULL CHECK (instance IN ('reanalise', 'ouvidoria', 'junta_medica', 'ans', 'judicial')),
  denial_kind       text NOT NULL CHECK (denial_kind IN ('fora_do_rol', 'carencia', 'cobertura', 'indicacao', 'documentacao', 'rede', 'outro')),
  denial_reason     text NOT NULL CHECK (length(btrim(denial_reason)) BETWEEN 3 AND 500),
  denied_on         date NOT NULL,
  due_on            date NOT NULL,
  needed_by         date NOT NULL,
  owner_name        text NOT NULL CHECK (length(btrim(owner_name)) BETWEEN 2 AND 120),
  argument          text CHECK (length(argument) BETWEEN 20 AND 5000),
  medical_report_id uuid,
  documents         jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(documents) = 'array' AND jsonb_array_length(documents) <= 20),
  status            text NOT NULL DEFAULT 'em_preparo' CHECK (status IN ('em_preparo', 'enviado', 'deferido', 'indeferido', 'encerrado')),
  operator_protocol text CHECK (length(operator_protocol) BETWEEN 1 AND 60),
  sent_at           timestamptz,
  sent_by           text,
  answer_due_on     date,
  result_at         timestamptz,
  result_by         text,
  result_note       text CHECK (length(btrim(result_note)) BETWEEN 3 AND 500),
  created_by        text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, insurer_id) REFERENCES insurers(tenant_id, id),
  FOREIGN KEY (tenant_id, previous_id) REFERENCES authorization_appeals(tenant_id, id),
  FOREIGN KEY (tenant_id, medical_report_id) REFERENCES medical_reports(tenant_id, id),
  FOREIGN KEY (request_id) REFERENCES authorization_requests(id),
  CHECK ((sent_at IS NULL) = (sent_by IS NULL) AND (sent_at IS NULL) = (answer_due_on IS NULL)),
  CHECK (status NOT IN ('enviado', 'deferido', 'indeferido') OR (sent_at IS NOT NULL AND argument IS NOT NULL)),
  CHECK ((status IN ('deferido', 'indeferido', 'encerrado')) = (result_at IS NOT NULL)),
  CHECK ((result_at IS NULL) = (result_by IS NULL) AND (status NOT IN ('indeferido', 'encerrado') OR result_note IS NOT NULL))
);
CREATE UNIQUE INDEX authorization_appeals_aberto_uq ON authorization_appeals (tenant_id, appointment_id) WHERE status IN ('em_preparo', 'enviado');
CREATE INDEX authorization_appeals_situacao_idx ON authorization_appeals (tenant_id, status, due_on);
CREATE INDEX authorization_appeals_agendamento_idx ON authorization_appeals (tenant_id, appointment_id, created_at);
CREATE INDEX authorization_appeals_paciente_idx ON authorization_appeals (tenant_id, patient_id);

CREATE TABLE authorization_appeal_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  appeal_id  uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('aberto', 'preparo', 'enviado', 'andamento', 'deferido', 'indeferido', 'encerrado')),
  note       text CHECK (length(note) BETWEEN 1 AND 1000),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appeal_id) REFERENCES authorization_appeals(tenant_id, id)
);
CREATE INDEX authorization_appeal_events_idx ON authorization_appeal_events (tenant_id, appeal_id, created_at);

-- depois de enviado, o que foi alegado não muda; depois do resultado, nada muda (só a unificação de cadastros)
CREATE FUNCTION authorization_appeals_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE muda text[];
BEGIN
  muda := CASE OLD.status
    WHEN 'em_preparo' THEN ARRAY['patient_id','status','argument','medical_report_id','documents','owner_name','due_on','needed_by','operator_protocol','sent_at','sent_by','answer_due_on','result_at','result_by','result_note']
    WHEN 'enviado' THEN ARRAY['patient_id','status','owner_name','needed_by','operator_protocol','answer_due_on','result_at','result_by','result_note']
    ELSE ARRAY['patient_id'] END;
  IF (to_jsonb(NEW) - muda) IS DISTINCT FROM (to_jsonb(OLD) - muda) OR (OLD.status = 'enviado' AND NEW.status = 'em_preparo') THEN
    RAISE EXCEPTION 'recurso enviado ou encerrado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER authorization_appeals_guarda BEFORE UPDATE ON authorization_appeals FOR EACH ROW EXECUTE FUNCTION authorization_appeals_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['authorization_appeals', 'authorization_appeal_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON authorization_appeals TO ligasystem_app;
GRANT SELECT, INSERT ON authorization_appeal_events TO ligasystem_app;
