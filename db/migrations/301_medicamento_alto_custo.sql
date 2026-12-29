-- Medicamento de alto custo por outra via (ADR-716): farmácia do Estado, ação judicial, doação ou programa do laboratório.
-- O remédio é do paciente: o saldo daqui não entra no estoque do hospital.
CREATE TABLE drug_access_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL CHECK (code ~ '^MED-\d{4}-\d{6}$'),
  patient_id      uuid NOT NULL,
  drug            text NOT NULL CHECK (length(btrim(drug)) BETWEEN 2 AND 200),
  route           text NOT NULL CHECK (route IN ('estado', 'judicial', 'doacao', 'programa', 'outra')),
  unit            text NOT NULL CHECK (unit IN ('frasco', 'comprimido', 'capsula', 'ampola', 'seringa', 'caixa')),
  per_use         integer NOT NULL CHECK (per_use BETWEEN 1 AND 1000),
  interval_days   integer CHECK (interval_days BETWEEN 1 AND 365),
  needed_by       date,
  documents       jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(documents) = 'array' AND jsonb_array_length(documents) <= 20),
  responsible     text CHECK (length(btrim(responsible)) BETWEEN 2 AND 120),
  notes           text CHECK (length(btrim(notes)) BETWEEN 2 AND 1000),
  status          text NOT NULL DEFAULT 'montando' CHECK (status IN ('montando', 'enviado', 'aprovado', 'negado', 'encerrado')),
  external_number text CHECK (length(btrim(external_number)) BETWEEN 2 AND 60),
  sent_on         date,
  answer_due      date,
  answered_on     date,
  valid_until     date,
  closed_at       timestamptz,
  closed_by       text,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (status NOT IN ('enviado', 'negado') OR sent_on IS NOT NULL),
  CHECK (status NOT IN ('aprovado', 'negado') OR answered_on IS NOT NULL),
  CHECK ((status = 'encerrado') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE INDEX drug_access_requests_abertos_idx ON drug_access_requests (tenant_id, status) WHERE status <> 'encerrado';
CREATE INDEX drug_access_requests_paciente_idx ON drug_access_requests (tenant_id, patient_id);

-- andamento, entrega, uso e acerto de saldo: só acrescenta. O saldo é a soma das quantidades.
CREATE TABLE drug_access_log (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  request_id      uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('andamento', 'entrega', 'uso', 'acerto')),
  status          text CHECK (status IN ('montando', 'enviado', 'aprovado', 'negado', 'encerrado')),
  happened_on     date NOT NULL,
  quantity        integer CHECK (quantity <> 0 AND abs(quantity) <= 100000),
  batch           text CHECK (length(btrim(batch)) BETWEEN 1 AND 60),
  expires_on      date,
  note            text CHECK (length(btrim(note)) BETWEEN 2 AND 1000),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, request_id) REFERENCES drug_access_requests(tenant_id, id),
  CHECK ((kind = 'andamento') = (quantity IS NULL)),
  CHECK (kind <> 'entrega' OR (quantity > 0 AND batch IS NOT NULL AND expires_on IS NOT NULL)),
  CHECK (kind <> 'uso' OR quantity < 0),
  CHECK (kind = 'entrega' OR (batch IS NULL AND expires_on IS NULL)),
  CHECK (kind <> 'acerto' OR note IS NOT NULL),
  CHECK (kind = 'andamento' OR status IS NULL)
);
CREATE INDEX drug_access_log_pedido_idx ON drug_access_log (tenant_id, request_id, happened_on, created_at);

-- a identificação não muda; encerrado não muda mais (só o paciente, na unificação de cadastros)
CREATE FUNCTION drug_access_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.code, NEW.route, NEW.unit, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.code, OLD.route, OLD.unit, OLD.created_by, OLD.created_at)
     OR (OLD.status = 'encerrado' AND (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id')) THEN
    RAISE EXCEPTION 'pedido de medicamento não pode ser alterado assim' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER drug_access_requests_guarda BEFORE UPDATE ON drug_access_requests FOR EACH ROW EXECUTE FUNCTION drug_access_requests_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['drug_access_requests', 'drug_access_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON drug_access_requests TO ligasystem_app;
GRANT SELECT, INSERT ON drug_access_log TO ligasystem_app;
