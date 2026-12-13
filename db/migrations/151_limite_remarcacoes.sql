-- =====================================================================================
-- 151 · Limite de remarcações (ADR-165)
-- O bot e o portal remarcam um agendamento até N vezes (contadas na cadeia de remarcações feitas por esses canais);
-- depois, só a recepção. Uma política ativa por hospital; só é desativada. O agendamento guarda o canal da remarcação.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS reschedule_policies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  max_reschedules    integer NOT NULL CHECK (max_reschedules BETWEEN 1 AND 10),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS reschedule_policies_ativa_uq ON reschedule_policies (tenant_id) WHERE active;

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS reschedule_channel text CHECK (reschedule_channel IN ('recepcao','whatsapp','portal','sistema'));
CREATE INDEX IF NOT EXISTS appointments_rescheduled_from_idx ON appointments (rescheduled_from) WHERE rescheduled_from IS NOT NULL;

CREATE OR REPLACE FUNCTION reschedule_policies_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'política de remarcações não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reschedule_policies_guarda ON reschedule_policies;
CREATE TRIGGER reschedule_policies_guarda BEFORE UPDATE ON reschedule_policies FOR EACH ROW EXECUTE FUNCTION reschedule_policies_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['reschedule_policies'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON reschedule_policies TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON reschedule_policies FROM %I', r);
    END IF;
  END LOOP;
END $$;
