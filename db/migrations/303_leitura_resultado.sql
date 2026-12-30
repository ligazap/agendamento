-- Resultados que ninguém leu (ADR-718): a leitura do médico, com a conduta, de cada laudo, exame de laboratório e biópsia.
-- A lista do que falta ler sai dos próprios resultados. Só acrescenta.
CREATE TABLE result_reads (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  exam_report_id   uuid,
  lab_order_id     uuid,
  pathology_exam_id uuid,
  action           text NOT NULL CHECK (action IN ('leitura', 'encaminhamento')),
  professional_id  uuid NOT NULL,   -- quem leu, ou para quem foi
  conduct          text CHECK (conduct IN ('nada_muda', 'consulta', 'exames', 'tratamento', 'encaminhar', 'outro')),
  patient_informed boolean,
  note             text CHECK (length(btrim(note)) BETWEEN 2 AND 1000),
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, exam_report_id) REFERENCES exam_reports(tenant_id, id),
  FOREIGN KEY (tenant_id, lab_order_id) REFERENCES lab_orders(tenant_id, id),
  FOREIGN KEY (tenant_id, pathology_exam_id) REFERENCES pathology_exams(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (num_nonnulls(exam_report_id, lab_order_id, pathology_exam_id) = 1),
  CHECK ((action = 'leitura') = (conduct IS NOT NULL) AND (action = 'leitura') = (patient_informed IS NOT NULL)),
  CHECK (action <> 'encaminhamento' OR note IS NOT NULL),
  CHECK (conduct IS NULL OR conduct = 'nada_muda' OR note IS NOT NULL)
);
CREATE INDEX result_reads_laudo_idx ON result_reads (tenant_id, exam_report_id, created_at) WHERE exam_report_id IS NOT NULL;
CREATE INDEX result_reads_lab_idx ON result_reads (tenant_id, lab_order_id, created_at) WHERE lab_order_id IS NOT NULL;
CREATE INDEX result_reads_patologia_idx ON result_reads (tenant_id, pathology_exam_id, created_at) WHERE pathology_exam_id IS NOT NULL;
CREATE INDEX result_reads_recentes_idx ON result_reads (tenant_id, created_at);

-- prazos do hospital e a data de início: resultado anterior ao módulo não entra na lista
CREATE TABLE result_read_settings (
  tenant_id     uuid PRIMARY KEY REFERENCES tenants(id),
  starts_at     timestamptz NOT NULL DEFAULT now(),
  urgent_hours  integer NOT NULL DEFAULT 24 CHECK (urgent_hours BETWEEN 1 AND 72),
  routine_days  integer NOT NULL DEFAULT 7 CHECK (routine_days BETWEEN 1 AND 30),
  updated_by    text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
INSERT INTO result_read_settings (tenant_id, updated_by) SELECT id, 'Instalação (ADR-718)' FROM tenants;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['result_reads', 'result_read_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT ON result_reads TO ligasystem_app;
GRANT SELECT, INSERT, UPDATE ON result_read_settings TO ligasystem_app;
