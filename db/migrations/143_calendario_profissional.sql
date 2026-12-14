-- =====================================================================================
-- 143 · Calendário do profissional (ADR-156)
-- Link privado (iCal) com a agenda de um profissional para o Google Agenda ou o celular, sem nome de paciente nem dado
-- clínico. O token é guardado só como hash; calendar_feed_lookup (SECURITY DEFINER) devolve apenas o hospital, o link
-- e o profissional, e o resto roda com RLS. O link é revogável.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS calendar_feeds (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid NOT NULL,
  label              text NOT NULL CHECK (length(label) BETWEEN 3 AND 80),
  token_hash         text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_access_at     timestamptz,
  access_count       integer NOT NULL DEFAULT 0 CHECK (access_count >= 0),
  revoked_at         timestamptz,
  revoked_by         text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE INDEX IF NOT EXISTS calendar_feeds_professional_idx ON calendar_feeds (tenant_id, professional_id);

CREATE OR REPLACE FUNCTION calendar_feed_lookup(p_hash text)
RETURNS TABLE (feed_id uuid, tenant_id uuid, professional_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT f.id, f.tenant_id, f.professional_id FROM calendar_feeds f JOIN tenants t ON t.id = f.tenant_id AND t.active
   WHERE f.token_hash = p_hash AND f.revoked_at IS NULL
$$;
REVOKE ALL ON FUNCTION calendar_feed_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION calendar_feed_lookup(text) TO ligasystem_app;

-- o link só registra o acesso e a revogação (final)
CREATE OR REPLACE FUNCTION calendar_feeds_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['last_access_at','access_count','revoked_at','revoked_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'link de calendário não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS calendar_feeds_guarda ON calendar_feeds;
CREATE TRIGGER calendar_feeds_guarda BEFORE UPDATE ON calendar_feeds FOR EACH ROW EXECUTE FUNCTION calendar_feeds_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_feeds'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON calendar_feeds TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON calendar_feeds FROM %I', r);
    END IF;
  END LOOP;
END $$;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION calendar_feed_lookup(text) FROM %I', r);
    END IF;
  END LOOP;
END $$;
