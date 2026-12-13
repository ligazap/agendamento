-- =====================================================================================
-- 159 · Vagas protegidas (ADR-173)
-- Parte da grade de um profissional (dias da semana e faixa de horário) fica reservada para a equipe (ex.: urgência
-- oncológica): o bot e o portal não veem nem marcam esses horários até N horas antes, quando a vaga não usada se abre
-- para todos. Só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS protected_slot_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid NOT NULL,
  weekdays           integer[] NOT NULL CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[0,1,2,3,4,5,6]),
  start_time         time NOT NULL,
  end_time           time NOT NULL CHECK (end_time > start_time),
  release_hours      integer NOT NULL CHECK (release_hours BETWEEN 0 AND 336),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 3 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE INDEX IF NOT EXISTS protected_slot_rules_prof_idx ON protected_slot_rules (professional_id) WHERE active;

CREATE OR REPLACE FUNCTION protected_slot_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra de vagas protegidas não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protected_slot_rules_guarda ON protected_slot_rules;
CREATE TRIGGER protected_slot_rules_guarda BEFORE UPDATE ON protected_slot_rules FOR EACH ROW EXECUTE FUNCTION protected_slot_rules_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['protected_slot_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON protected_slot_rules TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON protected_slot_rules FROM %I', r);
    END IF;
  END LOOP;
END $$;
