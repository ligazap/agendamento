-- =====================================================================================
-- 139 · Preferências de agendamento do paciente (ADR-152)
-- Dias da semana, turno e profissional preferidos, um registro por paciente. A busca de horários (recepção e bot) marca e põe primeiro
-- os horários que atendem às preferências; a remarcação em lote também as usa, e o bot, o turno na lista de espera.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS patient_preferences (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  weekdays           smallint[] NOT NULL DEFAULT '{}' CHECK (cardinality(weekdays) <= 6 AND 1 <= ALL(weekdays) AND 6 >= ALL(weekdays)),
  shift              text NOT NULL DEFAULT 'qualquer' CHECK (shift IN ('manha','tarde','qualquer')),
  professional_id    uuid,
  notes              text CHECK (notes IS NULL OR length(notes) <= 300),
  updated_by         text NOT NULL,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, patient_id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS patient_preferences_professional_idx ON patient_preferences (professional_id) WHERE professional_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['patient_preferences'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON patient_preferences TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON patient_preferences FROM %I', r);
    END IF;
  END LOOP;
END $$;
