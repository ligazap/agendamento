-- =====================================================================================
-- 173 · Avisos da agenda (ADR-187)
-- Recado na agenda de um profissional, de uma sala ou geral, num período (ex.: 'Dra. Ana atende só retornos hoje').
-- Aparece na busca de horários, no agendamento e na agenda do dia; o aviso público vai também para o bot e o
-- portal. Só é desativado.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS schedule_notices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid,
  room_id            uuid,
  date_from          date NOT NULL,
  date_until         date NOT NULL,
  message            text NOT NULL CHECK (length(message) BETWEEN 3 AND 300),
  public             boolean NOT NULL DEFAULT false,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, room_id) REFERENCES rooms(tenant_id, id),
  CHECK (date_until >= date_from AND date_until - date_from <= 366),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE INDEX IF NOT EXISTS schedule_notices_periodo_idx ON schedule_notices (tenant_id, date_from, date_until) WHERE active;

CREATE OR REPLACE FUNCTION schedule_notices_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'aviso da agenda não pode ser alterado: desative e crie outro' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS schedule_notices_guarda ON schedule_notices;
CREATE TRIGGER schedule_notices_guarda BEFORE UPDATE ON schedule_notices FOR EACH ROW EXECUTE FUNCTION schedule_notices_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['schedule_notices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON schedule_notices TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON schedule_notices FROM %I', r);
    END IF;
  END LOOP;
END $$;
