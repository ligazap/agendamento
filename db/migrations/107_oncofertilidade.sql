-- =====================================================================================
-- 107 · Oncofertilidade (ADR-119)
-- Aconselhamento sobre fertilidade antes de tratamento com risco gonadotóxico, em idade reprodutiva: risco do
-- tratamento, aconselhamento com a decisão, encaminhamento ao serviço de reprodução e a preservação feita (método e data)
-- ou não realizada. Um em andamento por paciente; o encerrado não muda.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS fertility_counselings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  code              text NOT NULL,
  patient_id        uuid NOT NULL,
  sex               text NOT NULL CHECK (sex IN ('feminino','masculino')),
  age_years         smallint NOT NULL CHECK (age_years BETWEEN 0 AND 120),
  treatment_plan    text NOT NULL CHECK (length(treatment_plan) BETWEEN 3 AND 300),
  risk              text NOT NULL CHECK (risk IN ('alto','intermediario','baixo','desconhecido')),
  treatment_start   date,
  status            text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aconselhado','encaminhado','preservado','nao_deseja','nao_realizado')),
  counseled_on      date,
  counselor_id      uuid,
  decision          text CHECK (decision IN ('deseja_preservar','nao_deseja')),
  counseling_note   text CHECK (counseling_note IS NULL OR length(counseling_note) BETWEEN 3 AND 1000),
  referral_service  text CHECK (referral_service IS NULL OR length(referral_service) BETWEEN 3 AND 120),
  referred_on       date,
  method            text CHECK (method IN ('criopreservacao_oocitos','criopreservacao_embrioes','tecido_ovariano','supressao_gnrh','transposicao_ovariana',
                                           'criopreservacao_semen','tecido_testicular')),
  preserved_on      date,
  not_done_reason   text CHECK (not_done_reason IS NULL OR length(not_done_reason) BETWEEN 3 AND 500),
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by        text NOT NULL,
  updated_at        timestamptz,
  updated_by        text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, counselor_id) REFERENCES professionals(tenant_id, id),
  CHECK (status = 'pendente' OR (counseled_on IS NOT NULL AND counselor_id IS NOT NULL AND decision IS NOT NULL)),
  CHECK (status <> 'nao_deseja' OR decision = 'nao_deseja'),
  CHECK (status NOT IN ('encaminhado','preservado','nao_realizado') OR (decision = 'deseja_preservar' AND referred_on IS NOT NULL AND referral_service IS NOT NULL)),
  CHECK ((status = 'preservado') = (method IS NOT NULL AND preserved_on IS NOT NULL)),
  CHECK ((status = 'nao_realizado') = (not_done_reason IS NOT NULL)),
  CHECK (method IS NULL OR (sex = 'feminino') = (method IN ('criopreservacao_oocitos','criopreservacao_embrioes','tecido_ovariano','supressao_gnrh','transposicao_ovariana')))
);
CREATE INDEX IF NOT EXISTS fertility_counselings_paciente_idx ON fertility_counselings (tenant_id, patient_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS fertility_counselings_aberto_uq ON fertility_counselings (tenant_id, patient_id) WHERE status IN ('pendente','aconselhado','encaminhado');

-- encerrado não muda; o que foi registrado na abertura e no aconselhamento não muda
CREATE OR REPLACE FUNCTION fertility_counselings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status IN ('preservado','nao_deseja','nao_realizado') THEN
    RAISE EXCEPTION 'aconselhamento encerrado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.sex IS DISTINCT FROM OLD.sex
     OR NEW.age_years IS DISTINCT FROM OLD.age_years OR NEW.risk IS DISTINCT FROM OLD.risk OR NEW.treatment_plan IS DISTINCT FROM OLD.treatment_plan
     OR (OLD.counseled_on IS NOT NULL AND (NEW.counseled_on IS DISTINCT FROM OLD.counseled_on OR NEW.decision IS DISTINCT FROM OLD.decision))
     OR (OLD.referred_on IS NOT NULL AND NEW.referred_on IS DISTINCT FROM OLD.referred_on) THEN
    RAISE EXCEPTION 'o registrado no aconselhamento não muda' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fertility_counselings_guarda ON fertility_counselings;
CREATE TRIGGER fertility_counselings_guarda BEFORE UPDATE ON fertility_counselings FOR EACH ROW EXECUTE FUNCTION fertility_counselings_guarda();

ALTER TABLE fertility_counselings ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON fertility_counselings USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON fertility_counselings TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON fertility_counselings FROM %I', r);
    END IF;
  END LOOP;
END $$;
