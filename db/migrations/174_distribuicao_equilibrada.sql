-- =====================================================================================
-- 174 · Distribuição equilibrada entre profissionais (ADR-189)
-- Regra por especialidade (ou geral): quando o paciente não escolhe o profissional, a busca de horários põe primeiro
-- quem tem menos agendamentos nos próximos N dias. Uma regra ativa por especialidade (e uma geral); só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS balanced_distribution_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  specialty_id       uuid,
  window_days        integer NOT NULL DEFAULT 7 CHECK (window_days BETWEEN 1 AND 31),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS balanced_distribution_rules_ativa_uq ON balanced_distribution_rules (tenant_id, coalesce(specialty_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE active;

CREATE OR REPLACE FUNCTION balanced_distribution_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra de distribuição não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS balanced_distribution_rules_guarda ON balanced_distribution_rules;
CREATE TRIGGER balanced_distribution_rules_guarda BEFORE UPDATE ON balanced_distribution_rules FOR EACH ROW EXECUTE FUNCTION balanced_distribution_rules_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['balanced_distribution_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON balanced_distribution_rules TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON balanced_distribution_rules FROM %I', r);
    END IF;
  END LOOP;
END $$;
