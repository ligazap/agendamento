-- =====================================================================================
-- 100 · Escalas de risco: queda (Morse) e lesão por pressão (Braden) (ADR-112)
-- A enfermagem avalia na admissão e reavalia no prazo; risco que não é baixo pede o plano de prevenção. Na internação,
-- o acompanhamento abre sozinho e fecha na alta. A avaliação não muda depois de gravada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS risk_followups (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  patient_id   uuid NOT NULL,
  unit         text CHECK (unit IS NULL OR length(unit) BETWEEN 2 AND 60),
  opened_at    timestamptz NOT NULL DEFAULT now(),
  opened_by    text NOT NULL,
  closed_at    timestamptz,
  closed_by    text,
  close_reason text CHECK (close_reason IN ('alta','obito','transferencia','outro')),
  close_note   text CHECK (close_note IS NULL OR length(close_note) BETWEEN 3 AND 500),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((closed_at IS NULL) = (close_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS risk_followups_aberto_uq ON risk_followups (tenant_id, patient_id) WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS risk_assessments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  patient_id      uuid NOT NULL,
  followup_id     uuid,
  scale           text NOT NULL CHECK (scale IN ('morse','braden')),
  setting         text NOT NULL CHECK (setting IN ('internacao','central_infusao','pronto_atendimento','ambulatorio','home_care')),
  items           jsonb NOT NULL,
  score           smallint NOT NULL,
  risk            text NOT NULL CHECK (risk IN ('sem_risco','baixo','moderado','alto','muito_alto')),
  interventions   text[] NOT NULL DEFAULT '{}',
  professional_id uuid NOT NULL,
  notes           text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 1000),
  assessed_at     timestamptz NOT NULL DEFAULT now(),
  recorded_by     text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, followup_id) REFERENCES risk_followups(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (scale <> 'morse' OR (score BETWEEN 0 AND 125 AND risk IN ('baixo','moderado','alto'))),
  CHECK (scale <> 'braden' OR (score BETWEEN 6 AND 23)),
  CHECK (risk IN ('sem_risco','baixo') OR cardinality(interventions) >= 1),
  CHECK ((setting = 'internacao') = (followup_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS risk_assessments_paciente_idx ON risk_assessments (tenant_id, patient_id, scale, assessed_at DESC);
CREATE INDEX IF NOT EXISTS risk_assessments_acomp_idx ON risk_assessments (tenant_id, followup_id, scale, assessed_at DESC) WHERE followup_id IS NOT NULL;

-- acompanhamento encerrado não muda; só o encerramento, uma vez
CREATE OR REPLACE FUNCTION risk_followups_fechado() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'acompanhamento encerrado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.opened_at IS DISTINCT FROM OLD.opened_at THEN
    RAISE EXCEPTION 'o acompanhamento não muda de paciente' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS risk_followups_fechado ON risk_followups;
CREATE TRIGGER risk_followups_fechado BEFORE UPDATE ON risk_followups FOR EACH ROW EXECUTE FUNCTION risk_followups_fechado();

-- a avaliação não muda; avaliação de internação só entra com o acompanhamento aberto
CREATE OR REPLACE FUNCTION risk_assessments_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'avaliação de risco não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.followup_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM risk_followups f WHERE f.id = NEW.followup_id AND f.closed_at IS NULL AND f.patient_id = NEW.patient_id) THEN
    RAISE EXCEPTION 'acompanhamento encerrado ou de outro paciente' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS risk_assessments_imutavel ON risk_assessments;
CREATE TRIGGER risk_assessments_imutavel BEFORE INSERT OR UPDATE ON risk_assessments FOR EACH ROW EXECUTE FUNCTION risk_assessments_imutavel();

ALTER TABLE risk_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE risk_assessments ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON risk_followups USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON risk_assessments USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON risk_followups TO ligasystem_app;
GRANT SELECT, INSERT ON risk_assessments TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON risk_followups, risk_assessments FROM %I', r);
    END IF;
  END LOOP;
END $$;
