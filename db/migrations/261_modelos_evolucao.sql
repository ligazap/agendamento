-- ADR-648: modelos de evolução (SOAP) reutilizáveis no PEP, inspirados nos textos padrão / "smart phrases" do Tasy e do
-- Amigo. O profissional escolhe um modelo e os campos S/O/A/P do formulário de evolução são preenchidos; a evolução em si
-- continua assinada e imutável (clinical_notes). O modelo é só um ponto de partida editável.
CREATE TABLE note_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  code text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'evolucao' CHECK (kind IN ('consulta','evolucao','intercorrencia','orientacao')),
  specialty text,
  subjective text,
  objective text,
  assessment text,
  plan text,
  active boolean NOT NULL DEFAULT true,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, code),
  CHECK (coalesce(subjective,'') <> '' OR coalesce(objective,'') <> '' OR coalesce(assessment,'') <> '' OR coalesce(plan,'') <> '')
);
CREATE INDEX ON note_templates (tenant_id, active, name);

DO $$ BEGIN
  CREATE TRIGGER note_templates_touch BEFORE UPDATE ON note_templates FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE note_templates ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON note_templates USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON note_templates TO ligasystem_app;   -- cria e inativa; sem DELETE; worker sem grant
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON note_templates FROM %I', r);
    END IF;
  END LOOP;
END $$;
