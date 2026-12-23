-- =====================================================================================
-- 240 · Prestadores terceirizados, obras com avaliação de risco (ICRA) e capelania (ADR-481 a ADR-490)
--  - contractor_companies / contractor_workers / contractor_access: empresas com contrato vigente, trabalhadores com ASO
--    e treinamento NR-32 válidos, entrada e saída na portaria (um acesso aberto por trabalhador).
--  - works / work_inspections: obra com classe ICRA (tipo da obra x grupo de risco da área), medidas exigidas, liberação
--    da CCIH nas classes III e IV, inspeção diária; falha suspende a obra.
--  - chaplaincy_requests: pedido de visita da capelania com consentimento do paciente, prazo e registro sem dado clínico.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS contractor_companies (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  name           text NOT NULL CHECK (length(name) BETWEEN 3 AND 120),
  cnpj           text NOT NULL CHECK (cnpj ~ '^[0-9]{14}$'),
  service        text NOT NULL CHECK (service IN ('limpeza','manutencao','obras','seguranca','alimentacao','engenharia_clinica','ti','outro')),
  contract_until date NOT NULL,
  active         boolean NOT NULL DEFAULT true,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS contractor_companies_cnpj_ux ON contractor_companies (tenant_id, cnpj);

CREATE TABLE IF NOT EXISTS contractor_workers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  company_id  uuid NOT NULL REFERENCES contractor_companies(id),
  name        text NOT NULL CHECK (length(name) BETWEEN 3 AND 120),
  doc_last4   text NOT NULL CHECK (doc_last4 ~ '^[0-9A-Za-z]{4}$'),
  job         text NOT NULL CHECK (length(job) BETWEEN 2 AND 60),
  aso_until   date NOT NULL,
  nr32_until  date NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS contractor_workers_ux ON contractor_workers (company_id, lower(name), doc_last4) WHERE active;

CREATE TABLE IF NOT EXISTS contractor_access (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  worker_id   uuid NOT NULL REFERENCES contractor_workers(id),
  area        text NOT NULL CHECK (length(area) BETWEEN 2 AND 80),
  entered_at  timestamptz NOT NULL DEFAULT now(),
  entered_by  text NOT NULL,
  exited_at   timestamptz,
  exited_by   text,
  CHECK ((exited_at IS NULL) = (exited_by IS NULL) AND (exited_at IS NULL OR exited_at >= entered_at))
);
CREATE UNIQUE INDEX IF NOT EXISTS contractor_access_aberto_ux ON contractor_access (worker_id) WHERE exited_at IS NULL;

CREATE TABLE IF NOT EXISTS works (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL CHECK (code ~ '^OB-[0-9]{6}$'),
  title          text NOT NULL CHECK (length(title) BETWEEN 5 AND 120),
  location       text NOT NULL CHECK (length(location) BETWEEN 2 AND 80),
  work_type      text NOT NULL CHECK (work_type IN ('A','B','C','D')),
  risk_group     text NOT NULL CHECK (risk_group IN ('baixo','medio','alto','altissimo')),
  icra_class     text NOT NULL CHECK (icra_class IN ('I','II','III','IV')),
  measures       text[] NOT NULL CHECK (cardinality(measures) BETWEEN 1 AND 12),
  company_id     uuid REFERENCES contractor_companies(id),
  planned_start  date NOT NULL,
  planned_end    date NOT NULL,
  status         text NOT NULL DEFAULT 'planejada' CHECK (status IN ('planejada','liberada','em_andamento','suspensa','concluida','cancelada')),
  approved_by    text,
  approved_at    timestamptz,
  started_at     timestamptz,
  finished_at    timestamptz,
  status_note    text CHECK (status_note IS NULL OR length(status_note) BETWEEN 5 AND 300),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (planned_end >= planned_start AND planned_end <= planned_start + 730),
  CHECK ((approved_at IS NULL) = (approved_by IS NULL)),
  CHECK (status NOT IN ('concluida') OR finished_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS works_code_ux ON works (tenant_id, code);

CREATE TABLE IF NOT EXISTS work_inspections (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  work_id       uuid NOT NULL REFERENCES works(id),
  checks        jsonb NOT NULL CHECK (jsonb_typeof(checks) = 'object'),
  ok            boolean NOT NULL,
  note          text CHECK (note IS NULL OR length(note) BETWEEN 5 AND 300),
  inspected_by  text NOT NULL,
  inspected_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ok OR note IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS chaplaincy_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL CHECK (code ~ '^CP-[0-9]{6}$'),
  patient_id     uuid NOT NULL,
  location       text NOT NULL CHECK (length(location) BETWEEN 2 AND 80),
  faith          text CHECK (faith IS NULL OR length(faith) BETWEEN 2 AND 60),
  requested_by   text NOT NULL CHECK (requested_by IN ('paciente','familiar','equipe')),
  consent        boolean NOT NULL CHECK (consent),
  priority       text NOT NULL CHECK (priority IN ('rotina','urgente')),
  due_at         timestamptz NOT NULL,
  status         text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','atendido','recusado','cancelado')),
  support        text[] CHECK (support IS NULL OR (cardinality(support) BETWEEN 1 AND 5 AND support <@ ARRAY['escuta','oracao','sacramento','apoio_familia','encaminhamento_lider'])),
  closing_note   text CHECK (closing_note IS NULL OR length(closing_note) BETWEEN 3 AND 300),
  closed_by      text,
  closed_at      timestamptz,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id),
  CHECK ((status = 'aberto') = (closed_at IS NULL) AND (status = 'aberto') = (closed_by IS NULL)),
  CHECK ((status = 'atendido') = (support IS NOT NULL)),
  CHECK (status NOT IN ('recusado','cancelado') OR closing_note IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS chaplaincy_requests_code_ux ON chaplaincy_requests (tenant_id, code);
CREATE UNIQUE INDEX IF NOT EXISTS chaplaincy_requests_aberto_ux ON chaplaincy_requests (patient_id) WHERE status = 'aberto';

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contractor_companies','contractor_workers','contractor_access','works','work_inspections','chaplaincy_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
