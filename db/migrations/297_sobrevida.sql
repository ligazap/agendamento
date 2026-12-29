-- Sobrevida (ADR-712): contatos de acompanhamento das fichas do registro de câncer. O óbito não é digitado aqui: vem do
-- registro de óbito do paciente (patient_deaths). O contato não muda depois de gravado; engano é anulado, com motivo.
CREATE TABLE cancer_follow_ups (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  case_id      uuid NOT NULL,
  patient_id   uuid NOT NULL,
  contact_on   date NOT NULL,
  outcome      text NOT NULL CHECK (outcome IN ('vivo_sem_doenca', 'vivo_com_doenca', 'vivo_sem_informacao', 'nao_localizado')),
  source       text NOT NULL CHECK (source IN ('consulta', 'telefone', 'familia', 'outro_servico', 'outro')),
  notes        text CHECK (length(btrim(notes)) BETWEEN 2 AND 1000),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  voided_at    timestamptz,
  voided_by    text,
  void_reason  text CHECK (length(btrim(void_reason)) BETWEEN 5 AND 500),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cancer_cases(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((voided_at IS NULL) = (voided_by IS NULL) AND (voided_at IS NULL) = (void_reason IS NULL))
);
CREATE INDEX cancer_follow_ups_ficha_idx ON cancer_follow_ups (tenant_id, case_id, contact_on DESC) WHERE voided_at IS NULL;
CREATE INDEX cancer_follow_ups_paciente_idx ON cancer_follow_ups (tenant_id, patient_id);

CREATE FUNCTION cancer_follow_ups_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE muda text[] := ARRAY['patient_id', 'voided_at', 'voided_by', 'void_reason'];
BEGIN
  IF (to_jsonb(NEW) - muda) IS DISTINCT FROM (to_jsonb(OLD) - muda)
     OR (OLD.voided_at IS NOT NULL AND (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id')) THEN
    RAISE EXCEPTION 'contato de acompanhamento não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cancer_follow_ups_guarda BEFORE UPDATE ON cancer_follow_ups FOR EACH ROW EXECUTE FUNCTION cancer_follow_ups_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cancer_follow_ups'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON cancer_follow_ups TO ligasystem_app;
