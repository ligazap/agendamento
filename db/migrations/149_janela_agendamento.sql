-- =====================================================================================
-- 149 · Janela de agendamento (ADR-163)
-- Antecedência mínima (horas) e máxima (dias) por procedimento ou por tipo de atendimento, para todos os canais ou só
-- para os automáticos (bot e portal). A regra do procedimento vale antes da regra do tipo. O encaixe e as séries
-- (ciclos, radioterapia, recorrente) não seguem a janela. A regra só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS booking_windows (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_type   appointment_type NOT NULL,
  procedure_id       uuid,
  min_lead_hours     integer NOT NULL DEFAULT 0 CHECK (min_lead_hours BETWEEN 0 AND 720),
  max_advance_days   integer CHECK (max_advance_days IS NULL OR max_advance_days BETWEEN 1 AND 365),
  channels           text NOT NULL CHECK (channels IN ('todos','automaticos')),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (min_lead_hours > 0 OR max_advance_days IS NOT NULL),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS booking_windows_ativa_uq ON booking_windows
  (tenant_id, appointment_type, coalesce(procedure_id, '00000000-0000-0000-0000-000000000000'), channels) WHERE active;
CREATE INDEX IF NOT EXISTS booking_windows_procedure_idx ON booking_windows (procedure_id) WHERE procedure_id IS NOT NULL;

CREATE OR REPLACE FUNCTION booking_windows_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'janela de agendamento não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS booking_windows_guarda ON booking_windows;
CREATE TRIGGER booking_windows_guarda BEFORE UPDATE ON booking_windows FOR EACH ROW EXECUTE FUNCTION booking_windows_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['booking_windows'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON booking_windows TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON booking_windows FROM %I', r);
    END IF;
  END LOOP;
END $$;
