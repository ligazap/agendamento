-- =====================================================================================
-- 180 · Fila virtual do dia (ADR-195)
-- Com a regra ativa, o portal mostra ao paciente com senha a posição na fila da sala e, se ligado, a previsão de
-- espera (média do intervalo entre as chamadas da sala no dia; sem histórico, os minutos padrão). Uma regra ativa
-- por hospital; só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS virtual_queue_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  show_estimate      boolean NOT NULL DEFAULT true,
  default_minutes    integer NOT NULL DEFAULT 15 CHECK (default_minutes BETWEEN 3 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS virtual_queue_settings_ativa_uq ON virtual_queue_settings (tenant_id) WHERE active;

CREATE OR REPLACE FUNCTION virtual_queue_settings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra da fila virtual não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS virtual_queue_settings_guarda ON virtual_queue_settings;
CREATE TRIGGER virtual_queue_settings_guarda BEFORE UPDATE ON virtual_queue_settings FOR EACH ROW EXECUTE FUNCTION virtual_queue_settings_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['virtual_queue_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON virtual_queue_settings TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['virtual_queue_settings'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
