-- =====================================================================================
-- 285 · Cópia de segurança (ADR-696)
-- backup_runs: quem gerou, quando, quantas linhas e o hash do arquivo. O arquivo e a senha dele nunca ficam no sistema.
-- =====================================================================================
CREATE TABLE backup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  status text NOT NULL DEFAULT 'gerando' CHECK (status IN ('gerando','concluida')),
  actor_id text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  tables int NOT NULL CHECK (tables >= 0),
  finished_at timestamptz,
  total_rows bigint CHECK (total_rows >= 0),
  bytes bigint CHECK (bytes > 0),
  file_sha256 text CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  verified_at timestamptz,
  verified_by text,
  UNIQUE (tenant_id, id),
  CHECK ((status = 'concluida') = (finished_at IS NOT NULL)),
  CHECK ((finished_at IS NULL) = (file_sha256 IS NULL) AND (finished_at IS NULL) = (bytes IS NULL) AND (finished_at IS NULL) = (total_rows IS NULL)),
  CHECK ((verified_at IS NULL) = (verified_by IS NULL) AND (verified_at IS NULL OR finished_at IS NOT NULL))
);
CREATE INDEX backup_runs_data_idx ON backup_runs (tenant_id, created_at DESC);
ALTER TABLE backup_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON backup_runs USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT, UPDATE ON backup_runs TO ligasystem_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON backup_runs FROM %I', r); END IF;
  END LOOP;
END $$;
