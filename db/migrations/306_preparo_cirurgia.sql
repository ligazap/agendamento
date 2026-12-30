-- Preparo para a cirurgia (ADR-721): o que falta para cada cirurgia marcada, os remédios a suspender e a orientação.
CREATE TABLE surgery_prep_settings (
  tenant_id       uuid PRIMARY KEY REFERENCES tenants(id),
  ready_days      smallint NOT NULL DEFAULT 5 CHECK (ready_days BETWEEN 1 AND 30),
  exam_valid_days smallint NOT NULL DEFAULT 90 CHECK (exam_valid_days BETWEEN 7 AND 365),
  arrive_minutes  smallint NOT NULL DEFAULT 120 CHECK (arrive_minutes BETWEEN 30 AND 720),
  updated_by      text NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- só acrescenta: vale a última linha de cada item
CREATE TABLE surgery_prep_checks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  surgery_id uuid NOT NULL,
  item       text NOT NULL CHECK (item IN ('exames', 'risco', 'anestesia', 'autorizacao', 'consentimento', 'remedios', 'orientacao', 'sangue', 'leito', 'opme')),
  status     text NOT NULL CHECK (status IN ('feito', 'dispensado', 'problema', 'pendente')),
  done_on    date NOT NULL,
  note       text CHECK (length(btrim(note)) BETWEEN 2 AND 500),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id),
  CHECK (status = 'feito' OR note IS NOT NULL)
);
CREATE INDEX surgery_prep_checks_idx ON surgery_prep_checks (tenant_id, surgery_id, item, created_at DESC);

CREATE TABLE surgery_prep_meds (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  surgery_id     uuid NOT NULL,
  drug           text NOT NULL CHECK (length(btrim(drug)) BETWEEN 2 AND 160),
  action         text NOT NULL CHECK (action IN ('suspender', 'manter', 'ajustar')),
  days_before    smallint CHECK (days_before BETWEEN 1 AND 60),
  instruction    text CHECK (length(btrim(instruction)) BETWEEN 2 AND 500),
  prescriber     text NOT NULL CHECK (length(btrim(prescriber)) BETWEEN 3 AND 160),
  -- a confirmação do paciente vale para a data da cirurgia em que foi feita
  stopped_on     date,
  confirmed_for  uuid,
  confirmed_by   text,
  confirmed_at   timestamptz,
  removed_at     timestamptz,
  removed_by     text,
  remove_reason  text CHECK (length(btrim(remove_reason)) BETWEEN 3 AND 300),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id),
  FOREIGN KEY (tenant_id, confirmed_for) REFERENCES surgeries(tenant_id, id),
  CHECK ((action = 'suspender') = (days_before IS NOT NULL)),
  CHECK (action <> 'ajustar' OR instruction IS NOT NULL),
  CHECK ((stopped_on IS NULL) = (confirmed_for IS NULL) AND (stopped_on IS NULL) = (confirmed_by IS NULL) AND (stopped_on IS NULL) = (confirmed_at IS NULL)),
  CHECK (stopped_on IS NULL OR action = 'suspender'),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL) AND (removed_at IS NULL) = (remove_reason IS NULL))
);
CREATE INDEX surgery_prep_meds_idx ON surgery_prep_meds (tenant_id, surgery_id);

-- a orientação do médico não muda depois de dada: retira e inclui de novo
CREATE FUNCTION surgery_prep_meds_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.removed_at IS NOT NULL
     OR (NEW.tenant_id, NEW.surgery_id, NEW.drug, NEW.action, NEW.days_before, NEW.instruction, NEW.prescriber, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM (OLD.tenant_id, OLD.surgery_id, OLD.drug, OLD.action, OLD.days_before, OLD.instruction, OLD.prescriber, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'orientação de remédio não pode ser alterada assim' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER surgery_prep_meds_guarda BEFORE UPDATE ON surgery_prep_meds FOR EACH ROW EXECUTE FUNCTION surgery_prep_meds_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['surgery_prep_settings', 'surgery_prep_checks', 'surgery_prep_meds'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON surgery_prep_settings, surgery_prep_meds TO ligasystem_app;
GRANT SELECT, INSERT ON surgery_prep_checks TO ligasystem_app;
