-- =====================================================================================
-- 157 · Documentos exigidos (ADR-171)
-- Documentos que o paciente traz para cada procedimento (pedido médico, guia, exames anteriores), obrigatórios ou
-- recomendados: vão na mensagem do agendamento. Na chegada, a recepção confere o que foi entregue; cada conferência é um
-- registro novo (vale a última) e não muda. O documento do procedimento só é desativado.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS procedure_documents (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  name               text NOT NULL CHECK (length(name) BETWEEN 3 AND 80),
  required           boolean NOT NULL DEFAULT true,
  notes              text CHECK (notes IS NULL OR length(notes) <= 200),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS procedure_documents_ativo_uq ON procedure_documents (tenant_id, procedure_id, lower(name)) WHERE active;
CREATE INDEX IF NOT EXISTS procedure_documents_proc_idx ON procedure_documents (procedure_id) WHERE active;

CREATE TABLE IF NOT EXISTS document_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  delivered          uuid[] NOT NULL DEFAULT '{}',
  missing            uuid[] NOT NULL DEFAULT '{}',
  missing_required   integer NOT NULL CHECK (missing_required >= 0),
  notes              text CHECK (notes IS NULL OR length(notes) <= 300),
  checked_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS document_checks_appt_idx ON document_checks (appointment_id, created_at DESC);

CREATE OR REPLACE FUNCTION procedure_documents_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'documento do procedimento não pode ser alterado: desative e crie outro' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS procedure_documents_guarda ON procedure_documents;
CREATE TRIGGER procedure_documents_guarda BEFORE UPDATE ON procedure_documents FOR EACH ROW EXECUTE FUNCTION procedure_documents_guarda();

CREATE OR REPLACE FUNCTION document_checks_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['id'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR TRUE THEN
    RAISE EXCEPTION 'conferência de documentos não pode ser alterada: registre outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS document_checks_guarda ON document_checks;
CREATE TRIGGER document_checks_guarda BEFORE UPDATE ON document_checks FOR EACH ROW EXECUTE FUNCTION document_checks_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['procedure_documents', 'document_checks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON procedure_documents, document_checks TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON procedure_documents, document_checks FROM %I', r);
    END IF;
  END LOOP;
END $$;
