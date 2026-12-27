-- ADR-636: orçamento avulso (rápido), inspirado no Conceive. Para quem ainda não é paciente cadastrado:
-- nome, CPF e telefone digitados, itens livres, total. Editável enquanto 'aberto'; "Agendar" leva à recepção.
CREATE TABLE quick_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  code text NOT NULL,
  patient_name text NOT NULL,
  cpf text,
  phone text,
  items jsonb NOT NULL DEFAULT '[]',                 -- [{descricao, quantidade, valor_unitario}]
  total numeric(12,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  note text,
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','fechado')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_by text,
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, code)
);
CREATE INDEX ON quick_quotes (tenant_id, status, created_at DESC);

DO $$ BEGIN
  CREATE TRIGGER quick_quotes_touch BEFORE UPDATE ON quick_quotes FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE quick_quotes ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON quick_quotes USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON quick_quotes TO ligasystem_app;   -- editável enquanto aberto; sem DELETE; worker sem grant
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON quick_quotes FROM %I', r);
    END IF;
  END LOOP;
END $$;
