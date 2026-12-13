-- =====================================================================================
-- 117 · Cardio-oncologia: vigilância da FEVE com antraciclina e anti-HER2 (ADR-129)
-- Caso por paciente em tratamento cardiotóxico, com o risco basal (HFA-ICOS) e o intervalo dos ecocardiogramas. O
-- primeiro exame válido é a base; nos seguintes o sistema calcula a queda em pontos e classifica (normal, alerta:
-- queda ≥ 10 pontos ou FEVE < 50%; disfunção: queda ≥ 10 pontos com FEVE < 50%, FEVE < 40% ou sintomas). Alerta ou
-- disfunção com anti-HER2 suspende o anti-HER2 (bloqueia a prescrição) até a liberação pelo médico. O exame não muda
-- (o errado é invalidado); o caso só muda a suspensão e o encerramento.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS cardio_onc_cases (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^CDO-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  agents             text[] NOT NULL CHECK (cardinality(agents) BETWEEN 1 AND 3 AND agents <@ ARRAY['antraciclina','anti_her2','outro']),
  baseline_risk      text NOT NULL CHECK (baseline_risk IN ('baixo','moderado','alto','muito_alto')),
  echo_interval_days integer NOT NULL CHECK (echo_interval_days BETWEEN 30 AND 180),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  status             text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrado')),
  opened_by          text NOT NULL,
  opened_at          timestamptz NOT NULL DEFAULT now(),
  her2_hold          boolean NOT NULL DEFAULT false,
  hold_since         timestamptz,
  hold_reason        text CHECK (hold_reason IS NULL OR length(hold_reason) <= 300),
  released_at        timestamptz,
  released_by        text,
  release_reason     text CHECK (release_reason IS NULL OR length(release_reason) BETWEEN 5 AND 300),
  closed_at          timestamptz,
  closed_by          text,
  close_reason       text CHECK (close_reason IS NULL OR close_reason IN ('fim_tratamento','alta','obito','transferencia')),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (her2_hold = (hold_since IS NOT NULL) AND her2_hold = (hold_reason IS NOT NULL) AND (NOT her2_hold OR 'anti_her2' = ANY(agents))),
  CHECK ((released_at IS NULL) = (released_by IS NULL) AND (released_at IS NULL) = (release_reason IS NULL)),
  CHECK ((status = 'encerrado') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS cardio_onc_cases_ativo_uq ON cardio_onc_cases (tenant_id, patient_id) WHERE status = 'ativo';
CREATE INDEX IF NOT EXISTS cardio_onc_cases_patient_idx ON cardio_onc_cases (patient_id);

CREATE TABLE IF NOT EXISTS cardio_onc_echos (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  case_id            uuid NOT NULL,
  patient_id         uuid NOT NULL,
  professional_id    uuid NOT NULL,
  exam_date          date NOT NULL,
  method             text NOT NULL CHECK (method IN ('eco','eco_3d','rm','ventriculografia')),
  lvef               numeric(4,1) NOT NULL CHECK (lvef BETWEEN 10 AND 90),
  gls                numeric(4,1) CHECK (gls IS NULL OR gls BETWEEN -35 AND 0),
  symptomatic        boolean NOT NULL DEFAULT false,
  baseline_lvef      numeric(4,1),
  drop_points        numeric(4,1),
  classification     text NOT NULL CHECK (classification IN ('base','normal','alerta','disfuncao')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cardio_onc_cases(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK ((classification = 'base') = (baseline_lvef IS NULL) AND (baseline_lvef IS NULL) = (drop_points IS NULL)),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS cardio_onc_echos_case_idx ON cardio_onc_echos (case_id, exam_date);
CREATE INDEX IF NOT EXISTS cardio_onc_echos_patient_idx ON cardio_onc_echos (tenant_id, patient_id);
CREATE INDEX IF NOT EXISTS cardio_onc_echos_professional_idx ON cardio_onc_echos (professional_id);

-- o caso só muda a suspensão do anti-HER2 e o encerramento (uma vez)

CREATE OR REPLACE FUNCTION cardio_onc_cases_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['her2_hold','hold_since','hold_reason','released_at','released_by','release_reason','status','closed_at','closed_by','close_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'ativo' THEN
    RAISE EXCEPTION 'caso de cardio-oncologia não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cardio_onc_cases_guarda ON cardio_onc_cases;
CREATE TRIGGER cardio_onc_cases_guarda BEFORE UPDATE ON cardio_onc_cases FOR EACH ROW EXECUTE FUNCTION cardio_onc_cases_guarda();

-- o exame não muda: só a invalidação, uma vez

CREATE OR REPLACE FUNCTION cardio_onc_echos_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'ecocardiograma registrado não pode ser alterado: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cardio_onc_echos_guarda ON cardio_onc_echos;
CREATE TRIGGER cardio_onc_echos_guarda BEFORE UPDATE ON cardio_onc_echos FOR EACH ROW EXECUTE FUNCTION cardio_onc_echos_guarda();


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cardio_onc_cases', 'cardio_onc_echos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON cardio_onc_cases, cardio_onc_echos TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON cardio_onc_cases, cardio_onc_echos FROM %I', r);
    END IF;
  END LOOP;
END $$;
