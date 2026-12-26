-- =====================================================================================
-- 258 · Feriados locais do hospital (ADR-629)
-- Feriados estaduais/municipais e datas próprias (recesso, padroeiro, aniversário da cidade), além dos nacionais
-- (que são calculados em código). Cada feriado tem nome e uma data; se recorrente, vale todo ano no mesmo dia/mês.
-- Da aba Feriados dá para bloquear o hospital inteiro na data, o dia todo. Não se edita: desativa e cria de novo.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS tenant_holidays (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  name           text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  holiday_date   date NOT NULL,
  recurring      boolean NOT NULL DEFAULT false,
  active         boolean NOT NULL DEFAULT true,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  deactivated_at timestamptz,
  deactivated_by text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
-- um feriado local por nome e data (recorrente guarda a data-base; a comparação por dia/mês fica no serviço)
CREATE UNIQUE INDEX IF NOT EXISTS tenant_holidays_unico ON tenant_holidays (tenant_id, lower(name), holiday_date) WHERE active;
CREATE INDEX IF NOT EXISTS tenant_holidays_data_idx ON tenant_holidays (tenant_id, holiday_date) WHERE active;

CREATE OR REPLACE FUNCTION tenant_holidays_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'feriado local não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tenant_holidays_guarda ON tenant_holidays;
CREATE TRIGGER tenant_holidays_guarda BEFORE UPDATE ON tenant_holidays FOR EACH ROW EXECUTE FUNCTION tenant_holidays_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenant_holidays'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON tenant_holidays TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON tenant_holidays FROM %I', r);
    END IF;
  END LOOP;
END $$;
