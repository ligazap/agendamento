-- =====================================================================================
-- 097 · Cuidados paliativos (ADR-109)
-- Acompanhamento paliativo (objetivos do cuidado e intervalo de revisão), avaliação de sintomas pela ESAS-r (0 a 10)
-- com a PPS, e diretivas antecipadas de vontade (Res. CFM 1.995/2012). A avaliação não muda; a diretiva não muda, só é
-- revogada (com motivo) e substituída por outra.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS palliative_followups (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  patient_id       uuid NOT NULL,
  referral_reason  text NOT NULL CHECK (length(referral_reason) BETWEEN 5 AND 1000),
  goals            text NOT NULL CHECK (length(goals) BETWEEN 5 AND 2000),
  review_days      smallint NOT NULL DEFAULT 14 CHECK (review_days BETWEEN 1 AND 90),
  status           text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrado')),
  started_at       timestamptz NOT NULL DEFAULT now(),
  started_by       text NOT NULL,
  end_reason       text CHECK (end_reason IN ('obito','alta','transferencia','recusa')),
  end_note         text CHECK (end_note IS NULL OR length(end_note) BETWEEN 5 AND 1000),
  ended_at         timestamptz,
  ended_by         text,
  updated_by       text,
  updated_at       timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (status <> 'encerrado' OR (end_reason IS NOT NULL AND ended_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS palliative_followups_ativo_uq ON palliative_followups (tenant_id, patient_id) WHERE status = 'ativo';

CREATE TABLE IF NOT EXISTS palliative_assessments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  patient_id       uuid NOT NULL,
  followup_id      uuid,
  professional_id  uuid NOT NULL,
  respondent       text NOT NULL CHECK (respondent IN ('paciente','cuidador','profissional')),
  pain smallint NOT NULL CHECK (pain BETWEEN 0 AND 10),
  tiredness smallint NOT NULL CHECK (tiredness BETWEEN 0 AND 10),
  drowsiness smallint NOT NULL CHECK (drowsiness BETWEEN 0 AND 10),
  nausea smallint NOT NULL CHECK (nausea BETWEEN 0 AND 10),
  appetite smallint NOT NULL CHECK (appetite BETWEEN 0 AND 10),
  dyspnea smallint NOT NULL CHECK (dyspnea BETWEEN 0 AND 10),
  depression smallint NOT NULL CHECK (depression BETWEEN 0 AND 10),
  anxiety smallint NOT NULL CHECK (anxiety BETWEEN 0 AND 10),
  wellbeing smallint NOT NULL CHECK (wellbeing BETWEEN 0 AND 10),
  other_problem    text CHECK (other_problem IS NULL OR length(other_problem) BETWEEN 2 AND 80),
  other_score      smallint CHECK (other_score BETWEEN 0 AND 10),
  pps              smallint CHECK (pps BETWEEN 0 AND 100 AND pps % 10 = 0),
  notes            text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 2000),
  assessed_at      timestamptz NOT NULL DEFAULT now(),
  created_by       text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, followup_id) REFERENCES palliative_followups(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK ((other_problem IS NULL) = (other_score IS NULL))
);
CREATE INDEX IF NOT EXISTS palliative_assessments_paciente_idx ON palliative_assessments (tenant_id, patient_id, assessed_at DESC);

CREATE TABLE IF NOT EXISTS advance_directives (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  patient_id            uuid NOT NULL,
  physician_id          uuid NOT NULL,
  cpr                   text NOT NULL CHECK (cpr IN ('deseja','nao_deseja','nao_decidido')),
  mechanical_ventilation text NOT NULL CHECK (mechanical_ventilation IN ('deseja','nao_deseja','nao_decidido')),
  icu                   text NOT NULL CHECK (icu IN ('deseja','nao_deseja','nao_decidido')),
  artificial_nutrition  text NOT NULL CHECK (artificial_nutrition IN ('deseja','nao_deseja','nao_decidido')),
  dialysis              text NOT NULL CHECK (dialysis IN ('deseja','nao_deseja','nao_decidido')),
  place_of_death        text NOT NULL CHECK (place_of_death IN ('domicilio','hospital','nao_decidido')),
  proxy_name            text CHECK (proxy_name IS NULL OR length(proxy_name) BETWEEN 3 AND 120),
  proxy_relation        text CHECK (proxy_relation IS NULL OR length(proxy_relation) BETWEEN 3 AND 60),
  statement             text NOT NULL CHECK (length(statement) BETWEEN 10 AND 3000),
  declared_by           text NOT NULL CHECK (declared_by IN ('paciente','representante')),
  status                text NOT NULL DEFAULT 'vigente' CHECK (status IN ('vigente','revogada')),
  recorded_at           timestamptz NOT NULL DEFAULT now(),
  recorded_by           text NOT NULL,
  revoked_at            timestamptz,
  revoked_by            text,
  revoke_reason         text CHECK (revoke_reason IS NULL OR length(revoke_reason) BETWEEN 5 AND 500),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, physician_id) REFERENCES professionals(tenant_id, id),
  CHECK ((proxy_name IS NULL) = (proxy_relation IS NULL)),
  CHECK (declared_by <> 'representante' OR proxy_name IS NOT NULL),
  CHECK (status <> 'revogada' OR (revoked_at IS NOT NULL AND revoke_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS advance_directives_vigente_uq ON advance_directives (tenant_id, patient_id) WHERE status = 'vigente';

-- avaliação não muda
CREATE OR REPLACE FUNCTION palliative_assessments_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'avaliação paliativa não pode ser alterada' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS palliative_assessments_imutavel ON palliative_assessments;
CREATE TRIGGER palliative_assessments_imutavel BEFORE UPDATE ON palliative_assessments FOR EACH ROW EXECUTE FUNCTION palliative_assessments_imutavel();

-- diretiva: só a revogação, uma vez
CREATE OR REPLACE FUNCTION advance_directives_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'vigente' AND NEW.status = 'revogada'
     AND (to_jsonb(NEW) - 'status' - 'revoked_at' - 'revoked_by' - 'revoke_reason') = (to_jsonb(OLD) - 'status' - 'revoked_at' - 'revoked_by' - 'revoke_reason') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'diretiva antecipada não pode ser alterada: revogue e registre outra' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS advance_directives_imutavel ON advance_directives;
CREATE TRIGGER advance_directives_imutavel BEFORE UPDATE ON advance_directives FOR EACH ROW EXECUTE FUNCTION advance_directives_imutavel();

-- acompanhamento encerrado não muda
CREATE OR REPLACE FUNCTION palliative_followups_encerrado() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'encerrado' THEN
    RAISE EXCEPTION 'acompanhamento encerrado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.started_at IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'o acompanhamento não muda de paciente' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS palliative_followups_encerrado ON palliative_followups;
CREATE TRIGGER palliative_followups_encerrado BEFORE UPDATE ON palliative_followups FOR EACH ROW EXECUTE FUNCTION palliative_followups_encerrado();

ALTER TABLE palliative_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE palliative_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE advance_directives ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON palliative_followups USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON palliative_assessments USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON advance_directives USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON palliative_followups, advance_directives TO ligasystem_app;
GRANT SELECT, INSERT ON palliative_assessments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON palliative_followups, palliative_assessments, advance_directives FROM %I', r);
    END IF;
  END LOOP;
END $$;
