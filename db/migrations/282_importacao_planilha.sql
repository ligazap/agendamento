-- =====================================================================================
-- 282 · Importar pacientes e agenda por planilha (ADR-693)
-- import_batches: a planilha conferida; nada entra no sistema antes da confirmação do administrador.
-- import_rows: uma linha da planilha, com o resultado da conferência. Os dados pessoais ficam cifrados (private.pii_enc) e
--   são apagados quando a linha é gravada, descartada ou quando a conferência vence (7 dias).
-- =====================================================================================
CREATE TABLE import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL CHECK (kind IN ('pacientes','agenda')),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 160),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'conferido' CHECK (status IN ('conferido','importando','concluido','cancelado','vencido')),
  total int NOT NULL CHECK (total BETWEEN 1 AND 2000),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_by text,
  confirmed_at timestamptz,
  finished_at timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((confirmed_at IS NULL) = (confirmed_by IS NULL)),
  CHECK (status NOT IN ('importando','concluido') OR confirmed_at IS NOT NULL),
  CHECK ((status IN ('concluido','cancelado','vencido')) = (finished_at IS NOT NULL))
);
CREATE INDEX import_batches_data_idx ON import_batches (tenant_id, created_at DESC);

CREATE TABLE import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  batch_id uuid NOT NULL,
  line int NOT NULL CHECK (line BETWEEN 2 AND 100000),
  status text NOT NULL CHECK (status IN ('ok','aviso','erro','duplicado','importado','falhou','descartado')),
  messages jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(messages) = 'array'),
  data_enc bytea,
  target_id uuid,
  UNIQUE (tenant_id, batch_id, line),
  CHECK ((status = 'importado') = (target_id IS NOT NULL)),
  CHECK (status NOT IN ('importado','descartado') OR data_enc IS NULL),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES import_batches(tenant_id, id)
);
CREATE INDEX import_rows_situacao_idx ON import_rows (tenant_id, batch_id, status, line);

ALTER TABLE import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_rows ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON import_batches USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
CREATE POLICY tenant_isolation ON import_rows USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT, UPDATE ON import_batches, import_rows TO ligasystem_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON import_batches, import_rows FROM %I', r);
    END IF;
  END LOOP;
END $$;
