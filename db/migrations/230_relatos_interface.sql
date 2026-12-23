-- =====================================================================================
-- 230 · Relato de problema na interface (ADR-370)
--  - interface_reports: o que a pessoa descreveu, a tela, o navegador, a versão e os últimos erros do console.
--  - O administrador lê e encerra com uma nota. Texto livre limitado; a tela pede para não colocar dado de paciente.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS interface_reports (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  screen          text NOT NULL CHECK (screen ~ '^[a-z0-9_-]{1,60}$'),
  description     text NOT NULL CHECK (length(description) BETWEEN 10 AND 2000),
  browser         text CHECK (browser IS NULL OR length(browser) <= 300),
  app_version     text CHECK (app_version IS NULL OR length(app_version) <= 60),
  console_errors  jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(console_errors) = 'array' AND jsonb_array_length(console_errors) <= 10),
  reported_by     text NOT NULL,
  reported_at     timestamptz NOT NULL DEFAULT now(),
  status          text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','resolvido')),
  resolved_by     text,
  resolved_at     timestamptz,
  resolution_note text,
  CHECK ((status = 'aberto' AND resolved_at IS NULL) OR
         (status = 'resolvido' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND length(resolution_note) >= 3))
);
CREATE INDEX IF NOT EXISTS interface_reports_abertos_ix ON interface_reports (tenant_id, reported_at) WHERE status = 'aberto';

ALTER TABLE interface_reports ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'interface_reports' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON interface_reports USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON interface_reports TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON interface_reports FROM %I', r);
    END IF;
  END LOOP;
END $$;
