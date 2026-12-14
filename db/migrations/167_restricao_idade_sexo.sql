-- =====================================================================================
-- 167 · Restrição de idade e sexo (ADR-181)
-- Faixa etária e sexo aceitos por procedimento ou por profissional (ex.: pediatria até 14 anos, mamografia só F a
-- partir de 40). O bot não marca fora da regra (nem sem o dado: pede o nascimento ou o sexo); a equipe só com
-- justificativa. O sexo do paciente (F/M, para regra de agenda) fica em patients_data, fora da view cifrada.
-- =====================================================================================
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS sex text CHECK (sex IS NULL OR sex IN ('F','M'));

CREATE TABLE IF NOT EXISTS booking_restrictions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid,
  professional_id    uuid,
  min_age            integer CHECK (min_age IS NULL OR min_age BETWEEN 0 AND 130),
  max_age            integer CHECK (max_age IS NULL OR max_age BETWEEN 0 AND 130),
  sex                text CHECK (sex IS NULL OR sex IN ('F','M')),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 3 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (num_nonnulls(procedure_id, professional_id) = 1),
  CHECK (num_nonnulls(min_age, max_age, sex) >= 1),
  CHECK (min_age IS NULL OR max_age IS NULL OR min_age <= max_age),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS booking_restrictions_ativa_uq ON booking_restrictions (tenant_id, coalesce(procedure_id, professional_id)) WHERE active;

CREATE OR REPLACE FUNCTION booking_restrictions_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'restrição de agenda não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS booking_restrictions_guarda ON booking_restrictions;
CREATE TRIGGER booking_restrictions_guarda BEFORE UPDATE ON booking_restrictions FOR EACH ROW EXECUTE FUNCTION booking_restrictions_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['booking_restrictions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON booking_restrictions TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON booking_restrictions FROM %I', r);
    END IF;
  END LOOP;
END $$;
