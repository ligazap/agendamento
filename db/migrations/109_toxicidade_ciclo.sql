-- =====================================================================================
-- 109 · Avaliação de toxicidade antes de cada ciclo de quimioterapia (ADR-121)
-- O médico gradua os eventos adversos pela CTCAE (0 a 4) antes do ciclo, com o ECOG e o hemograma (neutrófilos,
-- plaquetas e hemoglobina graduados automaticamente), e decide: liberar, reduzir a dose, adiar ou suspender o
-- tratamento. A partir do 2º ciclo, a prescrição de QT só sai com a avaliação liberando (ou reduzindo, com a redução
-- aplicada). A avaliação não muda; uma nova substitui a vigente do mesmo atendimento.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS chemo_toxicity_assessments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL,                                    -- TOX-AAAA-000001
  appointment_id uuid NOT NULL,
  patient_id     uuid NOT NULL,
  protocol_id    uuid NOT NULL,
  cycle          int NOT NULL CHECK (cycle BETWEEN 1 AND 99),
  physician_id   uuid NOT NULL,
  ecog           int NOT NULL CHECK (ecog BETWEEN 0 AND 4),
  events         jsonb NOT NULL CHECK (jsonb_typeof(events) = 'array'),
  labs           jsonb NOT NULL DEFAULT '{}',
  max_grade      int NOT NULL CHECK (max_grade BETWEEN 0 AND 4),
  decision       text NOT NULL CHECK (decision IN ('liberar','reduzir','adiar','suspender')),
  reduction_pct  int CHECK (reduction_pct BETWEEN 10 AND 50),
  postpone_days  int CHECK (postpone_days BETWEEN 1 AND 28),
  justification  text CHECK (justification IS NULL OR length(justification) BETWEEN 10 AND 1000),
  notes          text CHECK (notes IS NULL OR length(notes) <= 2000),
  status         text NOT NULL DEFAULT 'vigente' CHECK (status IN ('vigente','substituida')),
  assessed_at    timestamptz NOT NULL DEFAULT now(),
  assessed_by    text NOT NULL,
  replaced_by    text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, protocol_id) REFERENCES therapy_protocols(tenant_id, id),
  FOREIGN KEY (tenant_id, physician_id) REFERENCES professionals(tenant_id, id),
  CHECK ((decision = 'reduzir') = (reduction_pct IS NOT NULL)),
  CHECK ((decision = 'adiar') = (postpone_days IS NOT NULL)),
  CHECK (decision <> 'suspender' OR justification IS NOT NULL),
  CHECK ((status = 'substituida') = (replaced_by IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS chemo_toxicity_vigente_uq ON chemo_toxicity_assessments (tenant_id, appointment_id) WHERE status = 'vigente';
CREATE INDEX IF NOT EXISTS chemo_toxicity_patient_idx ON chemo_toxicity_assessments (tenant_id, patient_id, assessed_at DESC);
CREATE INDEX IF NOT EXISTS chemo_toxicity_appointment_idx ON chemo_toxicity_assessments (appointment_id);
CREATE INDEX IF NOT EXISTS chemo_toxicity_protocol_idx ON chemo_toxicity_assessments (protocol_id);
CREATE INDEX IF NOT EXISTS chemo_toxicity_physician_idx ON chemo_toxicity_assessments (physician_id);

-- a avaliação registrada não muda; só passa a substituída, uma vez
CREATE OR REPLACE FUNCTION chemo_toxicity_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'vigente' OR (to_jsonb(NEW) - ARRAY['status','replaced_by']) <> (to_jsonb(OLD) - ARRAY['status','replaced_by']) THEN
    RAISE EXCEPTION 'avaliação de toxicidade registrada não pode ser alterada: registre uma nova' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chemo_toxicity_guarda ON chemo_toxicity_assessments;
CREATE TRIGGER chemo_toxicity_guarda BEFORE UPDATE ON chemo_toxicity_assessments FOR EACH ROW EXECUTE FUNCTION chemo_toxicity_guarda();

ALTER TABLE chemo_toxicity_assessments ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON chemo_toxicity_assessments USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON chemo_toxicity_assessments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON chemo_toxicity_assessments FROM %I', r);
    END IF;
  END LOOP;
END $$;
