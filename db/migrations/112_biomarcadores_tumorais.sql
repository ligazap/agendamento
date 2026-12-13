-- =====================================================================================
-- 112 · Biomarcadores tumorais (ADR-124)
-- Resultado estruturado de cada biomarcador (RE, RP, HER2, Ki-67, PD-L1, EGFR, ALK, ROS1, BRAF, KRAS, NRAS, MSI/MMR,
-- TMB, NTRK, BRCA somático, PIK3CA), com o método, a amostra e a origem (laudo de anatomia patológica do hospital ou
-- laboratório externo). O sistema interpreta (positivo, negativo, inconclusivo, HER2-low...) e mostra as terapias-alvo
-- elegíveis e as contraindicações. O registro não muda; o errado é invalidado com motivo e se registra outro.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS tumor_biomarkers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  biomarker          text NOT NULL CHECK (biomarker ~ '^[a-z0-9_]{2,20}$'),
  method             text NOT NULL CHECK (method IN ('ihq','ish','pcr','ngs','outro')),
  sample_date        date NOT NULL,
  tumor_site         text NOT NULL CHECK (length(tumor_site) BETWEEN 2 AND 80),
  sample_kind        text NOT NULL CHECK (sample_kind IN ('primario','metastase','biopsia_liquida')),
  pathology_exam_id  uuid,
  external_lab       text CHECK (external_lab IS NULL OR length(external_lab) BETWEEN 2 AND 120),
  result             jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  status             text NOT NULL CHECK (status IN ('positivo','negativo','inconclusivo')),
  interpretation     text NOT NULL CHECK (length(interpretation) BETWEEN 2 AND 200),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, pathology_exam_id) REFERENCES pathology_exams(tenant_id, id),
  CHECK ((pathology_exam_id IS NULL) <> (external_lab IS NULL)),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS tumor_biomarkers_patient_idx ON tumor_biomarkers (tenant_id, patient_id, biomarker, sample_date DESC);
CREATE INDEX IF NOT EXISTS tumor_biomarkers_pathology_idx ON tumor_biomarkers (pathology_exam_id);
CREATE INDEX IF NOT EXISTS tumor_biomarkers_recorded_idx ON tumor_biomarkers (tenant_id, recorded_at DESC);

-- o resultado registrado não muda; só a invalidação, uma vez
CREATE OR REPLACE FUNCTION tumor_biomarkers_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.invalidated_at IS NOT NULL
     OR (to_jsonb(NEW) - ARRAY['invalidated_at','invalidated_by','invalidate_reason']) <> (to_jsonb(OLD) - ARRAY['invalidated_at','invalidated_by','invalidate_reason']) THEN
    RAISE EXCEPTION 'biomarcador registrado não pode ser alterado: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tumor_biomarkers_guarda ON tumor_biomarkers;
CREATE TRIGGER tumor_biomarkers_guarda BEFORE UPDATE ON tumor_biomarkers FOR EACH ROW EXECUTE FUNCTION tumor_biomarkers_guarda();

ALTER TABLE tumor_biomarkers ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON tumor_biomarkers USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON tumor_biomarkers TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON tumor_biomarkers FROM %I', r);
    END IF;
  END LOOP;
END $$;
