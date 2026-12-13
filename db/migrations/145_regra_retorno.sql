-- =====================================================================================
-- 145 · Regra de retorno (ADR-159)
-- Prazo de retorno por convênio (ou particular) e especialidade: a consulta de retorno marcada dentro do prazo de uma
-- consulta realizada não é cobrada (valor previsto zero, situação financeira isenta) e fica ligada à consulta de origem.
-- Uma regra ativa por convênio e especialidade; a regra só é desativada (o histórico fica).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS return_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  insurer_id         uuid,
  specialty_id       uuid,
  days               integer NOT NULL CHECK (days BETWEEN 1 AND 90),
  same_professional  boolean NOT NULL DEFAULT false,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, insurer_id) REFERENCES insurers(tenant_id, id),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS return_rules_ativa_uq ON return_rules
  (tenant_id, coalesce(insurer_id, '00000000-0000-0000-0000-000000000000'), coalesce(specialty_id, '00000000-0000-0000-0000-000000000000')) WHERE active;
CREATE INDEX IF NOT EXISTS return_rules_insurer_idx ON return_rules (insurer_id) WHERE insurer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS return_rules_specialty_idx ON return_rules (specialty_id) WHERE specialty_id IS NOT NULL;

-- o retorno sem cobrança aponta a consulta de origem
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS return_of uuid;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_return_of_fk') THEN
    ALTER TABLE appointments ADD CONSTRAINT appointments_return_of_fk FOREIGN KEY (tenant_id, return_of) REFERENCES appointments(tenant_id, id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS appointments_return_of_idx ON appointments (return_of) WHERE return_of IS NOT NULL;

-- a regra só é desativada, uma vez
CREATE OR REPLACE FUNCTION return_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra de retorno não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS return_rules_guarda ON return_rules;
CREATE TRIGGER return_rules_guarda BEFORE UPDATE ON return_rules FOR EACH ROW EXECUTE FUNCTION return_rules_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['return_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON return_rules TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON return_rules FROM %I', r);
    END IF;
  END LOOP;
END $$;
