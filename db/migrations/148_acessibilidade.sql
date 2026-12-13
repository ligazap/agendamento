-- =====================================================================================
-- 148 · Necessidades de acessibilidade (ADR-162)
-- Necessidades do paciente para o atendimento (intérprete de Libras, cadeira de rodas, maca, acompanhante etc.), um
-- registro por paciente. Aparecem na busca de horários e no agendamento, e numa lista do dia para a recepção preparar.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS patient_accessibility (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  needs              text[] NOT NULL DEFAULT '{}' CHECK (needs <@ ARRAY['libras','cadeira_rodas','maca','acompanhante','baixa_visao','surdez','obesidade','tea','mobilidade_reduzida']::text[] AND cardinality(needs) <= 9),
  notes              text CHECK (notes IS NULL OR length(notes) <= 300),
  updated_by         text NOT NULL,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, patient_id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);

CREATE OR REPLACE FUNCTION patient_accessibility_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['needs','notes','updated_by','updated_at'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR FALSE THEN
    RAISE EXCEPTION 'o paciente do registro de acessibilidade não muda' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS patient_accessibility_guarda ON patient_accessibility;
CREATE TRIGGER patient_accessibility_guarda BEFORE UPDATE ON patient_accessibility FOR EACH ROW EXECUTE FUNCTION patient_accessibility_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['patient_accessibility'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON patient_accessibility TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON patient_accessibility FROM %I', r);
    END IF;
  END LOOP;
END $$;
