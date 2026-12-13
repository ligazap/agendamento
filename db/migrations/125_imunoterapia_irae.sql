-- =====================================================================================
-- 125 · Imunoterapia: eventos adversos imunomediados (ADR-137)
-- Evento imunomediado (irAE) de anti-PD-1, anti-PD-L1 ou anti-CTLA-4 por órgão e grau CTCAE. O sistema recomenda a conduta
-- (ASCO 2021): manter (grau 1), suspender com corticoide (grau 2 e 3), descontinuar de vez (grau 4; miocardite a partir do
-- grau 2; pneumonite, nefrite, neurológico e hepatite a partir do grau 3) ou reposição hormonal (endocrinopatias). Conduta
-- diferente da recomendada exige motivo. A resolução (grau 0 ou 1) é registrada uma vez. Na prescrição de QT, evento suspenso
-- sem resolução ou imunoterapia descontinuada bloqueia o inibidor de checkpoint.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS irae_events (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^IRA-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  onset_on           date NOT NULL,
  organ              text NOT NULL CHECK (organ IN ('pele','colite','hepatite','pneumonite','tireoide','hipofise','adrenal','diabetes','nefrite','miocardite','neurologico','artrite','outro')),
  grade              integer NOT NULL CHECK (grade BETWEEN 1 AND 4),
  description        text CHECK (description IS NULL OR length(description) <= 500),
  recommended        text NOT NULL CHECK (recommended IN ('manter','suspender','suspender_corticoide','descontinuar','reposicao_hormonal')),
  conduct            text NOT NULL CHECK (conduct IN ('manter','suspender','suspender_corticoide','descontinuar','reposicao_hormonal')),
  steroid            text CHECK (steroid IS NULL OR length(steroid) BETWEEN 3 AND 200),
  conduct_reason     text CHECK (conduct_reason IS NULL OR length(conduct_reason) BETWEEN 5 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  resolved_on        date,
  resolved_grade     integer CHECK (resolved_grade IS NULL OR resolved_grade BETWEEN 0 AND 1),
  resolved_by        text,
  resolved_at        timestamptz,
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (conduct = recommended OR conduct_reason IS NOT NULL),
  CHECK ((resolved_on IS NULL) = (resolved_grade IS NULL) AND (resolved_on IS NULL) = (resolved_by IS NULL) AND (resolved_on IS NULL) = (resolved_at IS NULL)),
  CHECK (resolved_on IS NULL OR resolved_on >= onset_on),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS irae_events_patient_idx ON irae_events (tenant_id, patient_id, onset_on);

CREATE OR REPLACE FUNCTION irae_events_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['resolved_on','resolved_grade','resolved_by','resolved_at','invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL OR (OLD.resolved_at IS NOT NULL AND (NEW.resolved_on, NEW.resolved_grade, NEW.resolved_by, NEW.resolved_at) IS DISTINCT FROM (OLD.resolved_on, OLD.resolved_grade, OLD.resolved_by, OLD.resolved_at)) THEN
    RAISE EXCEPTION 'evento imunomediado não pode ser alterado: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS irae_events_guarda ON irae_events;
CREATE TRIGGER irae_events_guarda BEFORE UPDATE ON irae_events FOR EACH ROW EXECUTE FUNCTION irae_events_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['irae_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON irae_events TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON irae_events FROM %I', r);
    END IF;
  END LOOP;
END $$;
