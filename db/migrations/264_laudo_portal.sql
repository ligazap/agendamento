-- =====================================================================================
-- 264 · Laudo de exame no portal do paciente (ADR-652)
-- O texto do laudo fica no RIS/PACS (ver 014_laudos.sql): aqui guardamos só o ARQUIVO (PDF) do laudo, anexado pela
-- equipe a um exame já LIBERADO e SEM achado crítico, para o paciente baixar pelo portal. Achado crítico não vai ao
-- portal: o médico comunica antes (a mesma regra do painel). Arquivo imutável (só a retirada, uma vez); o sinalizador
-- `portal` liga/desliga a disponibilidade sem apagar o arquivo.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS exam_report_files (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  appointment_id uuid NOT NULL,
  patient_id     uuid NOT NULL,
  file_name      text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 160),
  mime           text NOT NULL CHECK (mime = 'application/pdf'),
  size_bytes     integer NOT NULL CHECK (size_bytes BETWEEN 100 AND 2097152),
  content        bytea NOT NULL,
  sha256         text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  portal         boolean NOT NULL DEFAULT true,
  uploaded_by    text NOT NULL,
  uploaded_at    timestamptz NOT NULL DEFAULT now(),
  removed_by     text,
  removed_at     timestamptz,
  removed_reason text CHECK (removed_reason IS NULL OR length(btrim(removed_reason)) BETWEEN 5 AND 300),
  CHECK (octet_length(content) = size_bytes),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL) AND (removed_at IS NULL) = (removed_reason IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS exam_report_files_exame_idx ON exam_report_files (tenant_id, appointment_id, uploaded_at DESC);

-- o arquivo e seus metadados não mudam; só o sinalizador `portal` (enquanto não retirado) e a retirada (uma vez)
CREATE OR REPLACE FUNCTION exam_report_files_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.tenant_id, NEW.appointment_id, NEW.patient_id, NEW.file_name, NEW.mime, NEW.size_bytes, NEW.content, NEW.sha256, NEW.uploaded_by, NEW.uploaded_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.appointment_id, OLD.patient_id, OLD.file_name, OLD.mime, OLD.size_bytes, OLD.content, OLD.sha256, OLD.uploaded_by, OLD.uploaded_at)
     OR (OLD.removed_at IS NOT NULL AND (NEW.removed_at, NEW.removed_by, NEW.removed_reason, NEW.portal)
                                        IS DISTINCT FROM (OLD.removed_at, OLD.removed_by, OLD.removed_reason, OLD.portal)) THEN
    RAISE EXCEPTION 'arquivo de laudo não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS exam_report_files_imutavel ON exam_report_files;
CREATE TRIGGER exam_report_files_imutavel BEFORE UPDATE ON exam_report_files FOR EACH ROW EXECUTE FUNCTION exam_report_files_imutavel();

ALTER TABLE exam_report_files ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON exam_report_files USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON exam_report_files TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON exam_report_files FROM %I', r);
    END IF;
  END LOOP;
END $$;
