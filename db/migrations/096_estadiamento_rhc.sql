-- =====================================================================================
-- 096 · Estadiamento e Registro Hospitalar de Câncer (ADR-108)
-- Uma ficha por tumor primário do paciente: topografia e morfologia (CID-O-3), lateralidade, data e base do diagnóstico,
-- situação na chegada, estadiamento TNM (clínico e patológico) com o grupo, ECOG, o primeiro tratamento e o estado da
-- doença ao fim dele. A ficha fechada não muda; reabrir exige motivo.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS cancer_cases (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  code                  text NOT NULL,
  patient_id            uuid NOT NULL,
  pathology_exam_id     uuid,
  topography            text NOT NULL CHECK (topography ~ '^C[0-9]{2}\.[0-9]$'),
  morphology            text CHECK (morphology IS NULL OR morphology ~ '^[89][0-9]{3}/[0-3]$'),
  laterality            text CHECK (laterality IN ('direita','esquerda','bilateral','nao_se_aplica')),
  diagnosis_date        date NOT NULL,
  diagnosis_basis       text NOT NULL CHECK (diagnosis_basis IN ('clinica','imagem','marcador','citologia','histologia_metastase','histologia_primario','autopsia')),
  first_visit_date      date,
  arrival_status        text CHECK (arrival_status IN ('sem_diagnostico','diagnostico_sem_tratamento','diagnostico_com_tratamento')),
  tnm_edition           smallint NOT NULL DEFAULT 8 CHECK (tnm_edition BETWEEN 6 AND 9),
  ct text CHECK (ct IS NULL OR ct ~ '^T(X|0|is|[1-4](mi|[a-e])?)$'),
  cn text CHECK (cn IS NULL OR cn ~ '^N(X|0|[1-3][a-c]?)$'),
  cm text CHECK (cm IS NULL OR cm ~ '^M(X|0|1[a-e]?)$'),
  pt text CHECK (pt IS NULL OR pt ~ '^T(X|0|is|[1-4](mi|[a-e])?)$'),
  pn text CHECK (pn IS NULL OR pn ~ '^N(X|0|[1-3][a-c]?)$'),
  pm text CHECK (pm IS NULL OR pm ~ '^M(X|0|1[a-e]?)$'),
  stage_group           text CHECK (stage_group IN ('0','I','IA','IB','IC','II','IIA','IIB','IIC','III','IIIA','IIIB','IIIC','IV','IVA','IVB','IVC','nao_se_aplica','desconhecido')),
  ecog                  smallint CHECK (ecog BETWEEN 0 AND 4),
  first_treatment_date  date,
  first_treatment_types text[] NOT NULL DEFAULT '{}' CHECK (first_treatment_types <@ ARRAY['cirurgia','quimioterapia','radioterapia','hormonioterapia','imunoterapia','transplante','nenhum','outro']::text[]),
  no_treatment_reason   text CHECK (no_treatment_reason IS NULL OR length(no_treatment_reason) BETWEEN 5 AND 500),
  end_state             text CHECK (end_state IN ('sem_evidencia','remissao_parcial','doenca_estavel','progressao','suporte','obito','nao_se_aplica')),
  status                text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','fechada')),
  closed_at             timestamptz,
  closed_by             text,
  reopen_reason         text CHECK (reopen_reason IS NULL OR length(reopen_reason) BETWEEN 5 AND 500),
  created_by            text NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_by            text,
  updated_at            timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, pathology_exam_id) REFERENCES pathology_exams(tenant_id, id),
  CHECK (first_treatment_date IS NULL OR first_treatment_date >= diagnosis_date - 30),
  CHECK (status <> 'fechada' OR (closed_at IS NOT NULL AND stage_group IS NOT NULL AND end_state IS NOT NULL AND arrival_status IS NOT NULL
                                 AND (first_treatment_date IS NOT NULL OR no_treatment_reason IS NOT NULL)))
);
-- um tumor primário por topografia (3 caracteres) e paciente
CREATE UNIQUE INDEX IF NOT EXISTS cancer_cases_primario_uq ON cancer_cases (tenant_id, patient_id, left(topography, 3));
CREATE INDEX IF NOT EXISTS cancer_cases_diagnostico_idx ON cancer_cases (tenant_id, diagnosis_date DESC);

CREATE OR REPLACE FUNCTION cancer_cases_fechada() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a ficha não muda de paciente' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'fechada' THEN
    -- só a reabertura, com motivo
    IF NEW.status = 'aberta' AND NEW.reopen_reason IS NOT NULL AND NEW.reopen_reason IS DISTINCT FROM OLD.reopen_reason
       AND (to_jsonb(NEW) - 'status' - 'reopen_reason' - 'closed_at' - 'closed_by' - 'updated_by' - 'updated_at')
         = (to_jsonb(OLD) - 'status' - 'reopen_reason' - 'closed_at' - 'closed_by' - 'updated_by' - 'updated_at') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'ficha do RHC fechada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cancer_cases_fechada ON cancer_cases;
CREATE TRIGGER cancer_cases_fechada BEFORE UPDATE ON cancer_cases FOR EACH ROW EXECUTE FUNCTION cancer_cases_fechada();

ALTER TABLE cancer_cases ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON cancer_cases USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON cancer_cases TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON cancer_cases FROM %I', r);
    END IF;
  END LOOP;
END $$;
