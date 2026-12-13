-- =====================================================================================
-- 113 · Resposta ao tratamento pelo RECIST 1.1 (ADR-125)
-- No exame de base, o médico define até 5 lesões-alvo (no máximo 2 por órgão; não linfonodo ≥ 10 mm no maior eixo,
-- linfonodo ≥ 15 mm no menor eixo) e as lesões não-alvo. Em cada reavaliação, mede as lesões-alvo e diz como estão as
-- não-alvo e se há lesão nova; o sistema calcula a soma, a variação desde a base e desde o nadir e a resposta (RC, RP,
-- DE, DP ou NA). A série e as reavaliações não mudam; a reavaliação errada é invalidada com motivo.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS recist_series (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL CHECK (code ~ '^RCT-\d{4}-\d{6}$'),
  patient_id      uuid NOT NULL,
  physician_id    uuid NOT NULL,
  treatment       text NOT NULL CHECK (length(treatment) BETWEEN 3 AND 200),
  baseline_date   date NOT NULL,
  modality        text NOT NULL CHECK (modality IN ('tc','rm','pet_tc','rx')),
  lesions         jsonb NOT NULL CHECK (jsonb_typeof(lesions) = 'array' AND jsonb_array_length(lesions) BETWEEN 1 AND 5),
  baseline_sum_mm numeric(6,1) NOT NULL CHECK (baseline_sum_mm > 0),
  non_target      text[] NOT NULL DEFAULT '{}',
  notes           text CHECK (notes IS NULL OR length(notes) <= 1000),
  status          text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','encerrada')),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  closed_by       text,
  close_reason    text CHECK (close_reason IS NULL OR close_reason IN ('progressao','fim_tratamento','troca_linha','obito','perda_seguimento')),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, physician_id) REFERENCES professionals(tenant_id, id),
  CHECK ((status = 'encerrada') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS recist_series_patient_idx ON recist_series (tenant_id, patient_id, baseline_date DESC);
CREATE INDEX IF NOT EXISTS recist_series_physician_idx ON recist_series (physician_id);

CREATE TABLE IF NOT EXISTS recist_assessments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  series_id          uuid NOT NULL,
  patient_id         uuid NOT NULL,
  exam_date          date NOT NULL,
  modality           text NOT NULL CHECK (modality IN ('tc','rm','pet_tc','rx')),
  measurements       jsonb NOT NULL CHECK (jsonb_typeof(measurements) = 'object'),
  sum_mm             numeric(6,1),
  nadir_mm           numeric(6,1) NOT NULL,
  pct_baseline       numeric(6,1),
  pct_nadir          numeric(6,1),
  non_target         text NOT NULL CHECK (non_target IN ('ausente','presente','progressao','nao_avaliado','sem_lesao')),
  new_lesions        boolean NOT NULL,
  new_lesions_desc   text CHECK (new_lesions_desc IS NULL OR length(new_lesions_desc) BETWEEN 3 AND 300),
  response           text NOT NULL CHECK (response IN ('RC','RP','DE','DP','NA')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, series_id) REFERENCES recist_series(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (new_lesions = (new_lesions_desc IS NOT NULL)),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS recist_assessments_series_idx ON recist_assessments (series_id, exam_date);
CREATE INDEX IF NOT EXISTS recist_assessments_patient_idx ON recist_assessments (tenant_id, patient_id);
CREATE INDEX IF NOT EXISTS recist_assessments_recorded_idx ON recist_assessments (tenant_id, recorded_at DESC);

-- a série não muda: só o encerramento, uma vez
CREATE OR REPLACE FUNCTION recist_series_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','closed_at','closed_by','close_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'ativa' THEN
    RAISE EXCEPTION 'série RECIST não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS recist_series_guarda ON recist_series;
CREATE TRIGGER recist_series_guarda BEFORE UPDATE ON recist_series FOR EACH ROW EXECUTE FUNCTION recist_series_guarda();

-- a reavaliação não muda: só a invalidação, uma vez
CREATE OR REPLACE FUNCTION recist_assessments_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'reavaliação RECIST não pode ser alterada: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS recist_assessments_guarda ON recist_assessments;
CREATE TRIGGER recist_assessments_guarda BEFORE UPDATE ON recist_assessments FOR EACH ROW EXECUTE FUNCTION recist_assessments_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['recist_series', 'recist_assessments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON recist_series, recist_assessments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON recist_series, recist_assessments FROM %I', r);
    END IF;
  END LOOP;
END $$;
