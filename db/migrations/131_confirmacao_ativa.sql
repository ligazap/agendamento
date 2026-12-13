-- =====================================================================================
-- 131 · Risco de falta e confirmação ativa (ADR-143)
-- Lista de confirmação dos próximos dias priorizada pelo risco de falta (faltas nos últimos 12 meses, primeira
-- consulta, agendado com muita antecedência, ainda não confirmado). Cada ligação registra o resultado (confirmou,
-- cancelou, pediu para remarcar, sem contato, recado) com o escore do momento; confirmar e cancelar passam pelo núcleo
-- da agenda. Horário de consulta de risco alto aparece como sugestão de encaixe.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS confirmation_calls (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  risk_score         integer NOT NULL CHECK (risk_score BETWEEN 0 AND 20),
  risk_level         text NOT NULL CHECK (risk_level IN ('baixo','medio','alto')),
  result             text NOT NULL CHECK (result IN ('confirmado','cancelado','remarcar','sem_contato','recado')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 500),
  called_by          text NOT NULL,
  called_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS confirmation_calls_appointment_idx ON confirmation_calls (appointment_id, called_at);
CREATE INDEX IF NOT EXISTS confirmation_calls_patient_idx ON confirmation_calls (tenant_id, patient_id);

CREATE OR REPLACE FUNCTION confirmation_calls_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY[]::text[];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR TRUE THEN
    RAISE EXCEPTION 'ligação de confirmação não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS confirmation_calls_guarda ON confirmation_calls;
CREATE TRIGGER confirmation_calls_guarda BEFORE UPDATE ON confirmation_calls FOR EACH ROW EXECUTE FUNCTION confirmation_calls_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['confirmation_calls'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT ON confirmation_calls TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON confirmation_calls FROM %I', r);
    END IF;
  END LOOP;
END $$;
