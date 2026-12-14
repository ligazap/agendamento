-- =====================================================================================
-- 182 · Agendamento em família (ADR-198)
-- Vários pacientes (pais e filhos, dependentes) em horários seguidos, num pedido só: tudo ou nada. Um aviso único
-- (appointment.family_booked) vai para quem responde pelo grupo, no lugar de um aviso por agendamento.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS family_bookings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_ids    uuid[] NOT NULL CHECK (cardinality(appointment_ids) BETWEEN 2 AND 6),
  contact_name       text CHECK (contact_name IS NULL OR length(contact_name) BETWEEN 2 AND 120),
  contact_phone      text,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS family_bookings_ids_idx ON family_bookings USING gin (appointment_ids);

CREATE OR REPLACE FUNCTION family_bookings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'agendamento em família não pode ser alterado' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS family_bookings_guarda ON family_bookings;
CREATE TRIGGER family_bookings_guarda BEFORE UPDATE ON family_bookings FOR EACH ROW EXECUTE FUNCTION family_bookings_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['family_bookings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON family_bookings TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['family_bookings'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
