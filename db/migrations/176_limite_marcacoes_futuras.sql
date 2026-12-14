-- =====================================================================================
-- 176 · Limite de marcações futuras por paciente (ADR-191)
-- Máximo de agendamentos futuros (agendados ou confirmados) por paciente: geral, por tipo ou por especialidade.
-- O bot e o portal não marcam acima do limite; a equipe marca com o aviso. Uma regra ativa por escopo; só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS future_booking_limits (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_type   text CHECK (appointment_type IS NULL OR appointment_type IN ('consulta','exame','cirurgia','medicacao')),
  specialty_id       uuid,
  max_future         integer NOT NULL CHECK (max_future BETWEEN 1 AND 30),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties(tenant_id, id),
  CHECK (appointment_type IS NULL OR specialty_id IS NULL),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS future_booking_limits_ativa_uq ON future_booking_limits
  (tenant_id, coalesce(appointment_type, ''), coalesce(specialty_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE active;

CREATE OR REPLACE FUNCTION future_booking_limits_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra de limite não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS future_booking_limits_guarda ON future_booking_limits;
CREATE TRIGGER future_booking_limits_guarda BEFORE UPDATE ON future_booking_limits FOR EACH ROW EXECUTE FUNCTION future_booking_limits_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['future_booking_limits'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON future_booking_limits TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON future_booking_limits FROM %I', r);
    END IF;
  END LOOP;
END $$;
