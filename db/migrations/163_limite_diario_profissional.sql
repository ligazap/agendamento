-- =====================================================================================
-- 163 · Limite diário por profissional (ADR-177)
-- Teto de atendimentos do profissional por dia, manhã ou tarde (nos dias da semana escolhidos), além da grade: o bot e o
-- portal deixam de oferecer o turno cheio; a equipe só marca com justificativa. O encaixe não conta nem é barrado.
-- Uma regra ativa por profissional e turno; só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS professional_daily_limits (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid NOT NULL,
  weekdays           integer[] NOT NULL CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[0,1,2,3,4,5,6]),
  shift              text NOT NULL CHECK (shift IN ('dia','manha','tarde')),
  max_appointments   integer NOT NULL CHECK (max_appointments BETWEEN 1 AND 200),
  reason             text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS professional_daily_limits_ativa_uq ON professional_daily_limits (tenant_id, professional_id, shift) WHERE active;

CREATE OR REPLACE FUNCTION professional_daily_limits_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'limite diário não pode ser alterado: desative e crie outro' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS professional_daily_limits_guarda ON professional_daily_limits;
CREATE TRIGGER professional_daily_limits_guarda BEFORE UPDATE ON professional_daily_limits FOR EACH ROW EXECUTE FUNCTION professional_daily_limits_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['professional_daily_limits'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON professional_daily_limits TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON professional_daily_limits FROM %I', r);
    END IF;
  END LOOP;
END $$;
