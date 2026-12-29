-- Cuidador e luto (ADR-714): sobrecarga de quem cuida (questionário próprio do Croft) e contatos com a família depois do óbito.
CREATE TABLE caregiver_assessments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL CHECK (code ~ '^CUI-\d{4}-\d{6}$'),
  patient_id     uuid NOT NULL,
  caregiver_name text NOT NULL CHECK (length(btrim(caregiver_name)) BETWEEN 3 AND 120),
  relationship   text NOT NULL CHECK (relationship IN ('conjuge', 'filho', 'mae', 'pai', 'irmao', 'neto', 'amigo', 'profissional', 'outro')),
  form_version   smallint NOT NULL DEFAULT 1,
  answers        jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
  score          smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  level          text NOT NULL CHECK (level IN ('leve', 'moderada', 'alta')),
  previous_score smallint CHECK (previous_score BETWEEN 0 AND 100),
  needs_review   boolean NOT NULL,
  reasons        text[] NOT NULL DEFAULT '{}',
  note           text CHECK (length(btrim(note)) BETWEEN 2 AND 1000),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  reviewed_at    timestamptz,
  reviewed_by    text,
  review_note    text CHECK (length(btrim(review_note)) BETWEEN 3 AND 1000),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (needs_review = (cardinality(reasons) > 0)),
  CHECK ((reviewed_at IS NULL) = (reviewed_by IS NULL) AND (reviewed_at IS NULL) = (review_note IS NULL)),
  CHECK (reviewed_at IS NULL OR needs_review)
);
CREATE INDEX caregiver_assessments_paciente_idx ON caregiver_assessments (tenant_id, patient_id, created_at DESC);
CREATE INDEX caregiver_assessments_revisar_idx ON caregiver_assessments (tenant_id, created_at) WHERE needs_review AND reviewed_at IS NULL;

CREATE FUNCTION caregiver_assessments_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE muda text[] := ARRAY['patient_id', 'reviewed_at', 'reviewed_by', 'review_note'];
BEGIN
  IF (to_jsonb(NEW) - muda) IS DISTINCT FROM (to_jsonb(OLD) - muda)
     OR (OLD.reviewed_at IS NOT NULL AND (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id')) THEN
    RAISE EXCEPTION 'avaliação do cuidador não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER caregiver_assessments_guarda BEFORE UPDATE ON caregiver_assessments FOR EACH ROW EXECUTE FUNCTION caregiver_assessments_guarda();

-- acompanhamento da família: um por óbito; o telefone fica cifrado, como o dos responsáveis
CREATE TABLE bereavement_followups (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  code          text NOT NULL CHECK (code ~ '^LUT-\d{4}-\d{6}$'),
  patient_id    uuid NOT NULL,
  death_id      uuid NOT NULL,
  family_name   text CHECK (length(btrim(family_name)) BETWEEN 3 AND 120),
  relationship  text CHECK (relationship IN ('conjuge', 'filho', 'mae', 'pai', 'irmao', 'neto', 'amigo', 'outro')),
  phone_enc     bytea,
  status        text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'concluido', 'encerrado', 'recusado')),
  close_note    text CHECK (length(btrim(close_note)) BETWEEN 2 AND 500),
  closed_at     timestamptz,
  closed_by     text,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, death_id) REFERENCES patient_deaths(tenant_id, id),
  CHECK (status = 'recusado' OR (family_name IS NOT NULL AND relationship IS NOT NULL AND phone_enc IS NOT NULL)),
  CHECK ((status = 'ativo') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE UNIQUE INDEX bereavement_followups_obito_uq ON bereavement_followups (tenant_id, death_id);
CREATE INDEX bereavement_followups_paciente_idx ON bereavement_followups (tenant_id, patient_id);

CREATE TABLE bereavement_contacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  followup_id  uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('condolencias', 'um_mes', 'tres_meses', 'seis_meses', 'um_ano', 'extra')),
  due_on       date NOT NULL,
  status       text NOT NULL DEFAULT 'previsto' CHECK (status IN ('previsto', 'feito', 'cancelado')),
  attempts     smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 99),
  last_attempt_at timestamptz,
  signals      text[] NOT NULL DEFAULT '{}',
  note         text CHECK (length(btrim(note)) BETWEEN 2 AND 1000),
  referral     text CHECK (length(btrim(referral)) BETWEEN 3 AND 500),
  done_at      timestamptz,
  done_by      text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, followup_id) REFERENCES bereavement_followups(tenant_id, id),
  CHECK ((status = 'previsto') = (done_at IS NULL) AND (done_at IS NULL) = (done_by IS NULL)),
  CHECK (NOT ('ideia_morte' = ANY (signals)) OR referral IS NOT NULL)
);
CREATE UNIQUE INDEX bereavement_contacts_tipo_uq ON bereavement_contacts (tenant_id, followup_id, kind) WHERE kind <> 'extra';
CREATE INDEX bereavement_contacts_previstos_idx ON bereavement_contacts (tenant_id, due_on) WHERE status = 'previsto';

-- contato feito ou cancelado não muda
CREATE FUNCTION bereavement_contacts_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'previsto' AND to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN
    RAISE EXCEPTION 'contato já registrado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bereavement_contacts_guarda BEFORE UPDATE ON bereavement_contacts FOR EACH ROW EXECUTE FUNCTION bereavement_contacts_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['caregiver_assessments', 'bereavement_followups', 'bereavement_contacts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON caregiver_assessments, bereavement_followups, bereavement_contacts TO ligasystem_app;
