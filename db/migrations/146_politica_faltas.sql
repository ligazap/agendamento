-- =====================================================================================
-- 146 · Política de faltas (ADR-160)
-- Depois de N faltas em X dias, o bot do WhatsApp e o portal do paciente não marcam sozinhos: o paciente é atendido
-- pela recepção, que pode liberá-lo com um motivo (a liberação zera a contagem a partir daquele momento). Uma política
-- ativa por hospital; a política só é desativada (o histórico fica). A liberação não muda.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS no_show_policies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  no_shows           integer NOT NULL CHECK (no_shows BETWEEN 1 AND 20),
  days               integer NOT NULL CHECK (days BETWEEN 30 AND 730),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS no_show_policies_ativa_uq ON no_show_policies (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS no_show_releases (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  no_shows           integer NOT NULL CHECK (no_shows >= 0),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 5 AND 300),
  released_by        text NOT NULL,
  released_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS no_show_releases_patient_idx ON no_show_releases (patient_id, released_at DESC);

CREATE OR REPLACE FUNCTION no_show_policies_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'política de faltas não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS no_show_policies_guarda ON no_show_policies;
CREATE TRIGGER no_show_policies_guarda BEFORE UPDATE ON no_show_policies FOR EACH ROW EXECUTE FUNCTION no_show_policies_guarda();

CREATE OR REPLACE FUNCTION no_show_releases_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY[]::text[];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR FALSE THEN
    RAISE EXCEPTION 'liberação de faltas não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS no_show_releases_guarda ON no_show_releases;
CREATE TRIGGER no_show_releases_guarda BEFORE UPDATE ON no_show_releases FOR EACH ROW EXECUTE FUNCTION no_show_releases_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['no_show_policies', 'no_show_releases'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON no_show_policies, no_show_releases TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON no_show_policies, no_show_releases FROM %I', r);
    END IF;
  END LOOP;
END $$;
