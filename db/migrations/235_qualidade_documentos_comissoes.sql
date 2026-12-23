-- =====================================================================================
-- 235 · Documentos da qualidade e reuniões de comissões (ADR-430 a ADR-439)
--  - quality_documents / quality_document_versions / quality_document_reads: POPs, protocolos, manuais e políticas com
--    código, versões (rascunho → vigente → obsoleta), texto congelado por hash depois de aprovado, leitura da equipe.
--  - committee_meetings / meeting_actions: reuniões de comissões com ata (congelada ao encerrar) e encaminhamentos.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS quality_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL CHECK (code ~ '^(POP|PRT|MAN|POL|FOR)-[0-9]{3}$'),
  kind           text NOT NULL CHECK (kind IN ('pop','protocolo','manual','politica','formulario')),
  title          text NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  sector         text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  review_months  int NOT NULL DEFAULT 24 CHECK (review_months BETWEEN 6 AND 60),
  active         boolean NOT NULL DEFAULT true,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS quality_document_versions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  document_id     uuid NOT NULL REFERENCES quality_documents(id),
  version         int NOT NULL CHECK (version BETWEEN 1 AND 999),
  content         text NOT NULL CHECK (length(content) BETWEEN 20 AND 50000),
  content_sha256  text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  change_note     text NOT NULL CHECK (length(change_note) BETWEEN 3 AND 500),
  status          text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','vigente','obsoleta','descartada')),
  written_by_id   text NOT NULL,
  written_by      text NOT NULL,
  written_at      timestamptz NOT NULL DEFAULT now(),
  approved_by_id  text,
  approved_by     text,
  approved_at     timestamptz,
  review_due      date,
  CHECK ((status IN ('vigente','obsoleta')) = (approved_at IS NOT NULL)),
  CHECK (approved_at IS NULL OR (approved_by_id IS NOT NULL AND approved_by_id <> written_by_id AND review_due IS NOT NULL)),
  UNIQUE (document_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS quality_document_versions_vigente_ux ON quality_document_versions (document_id) WHERE status = 'vigente';
CREATE UNIQUE INDEX IF NOT EXISTS quality_document_versions_rascunho_ux ON quality_document_versions (document_id) WHERE status = 'rascunho';

CREATE OR REPLACE FUNCTION quality_document_versions_congelada() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'rascunho' AND (NEW.content IS DISTINCT FROM OLD.content OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256
      OR NEW.version IS DISTINCT FROM OLD.version OR NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.approved_by_id IS DISTINCT FROM OLD.approved_by_id) THEN
    RAISE EXCEPTION 'versão aprovada do documento não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'obsoleta' AND NEW.status <> 'obsoleta' THEN
    RAISE EXCEPTION 'versão obsoleta não volta a valer' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.content_sha256 <> encode(sha256(convert_to(NEW.content, 'UTF8')), 'hex') THEN
    RAISE EXCEPTION 'hash do texto não confere' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS quality_document_versions_congelada ON quality_document_versions;
CREATE TRIGGER quality_document_versions_congelada BEFORE UPDATE ON quality_document_versions FOR EACH ROW EXECUTE FUNCTION quality_document_versions_congelada();

CREATE TABLE IF NOT EXISTS quality_document_reads (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  version_id   uuid NOT NULL REFERENCES quality_document_versions(id),
  reader_id    text NOT NULL,
  reader_name  text NOT NULL,
  read_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version_id, reader_id)
);

CREATE TABLE IF NOT EXISTS committee_meetings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  committee       text NOT NULL CHECK (length(committee) BETWEEN 3 AND 80),
  held_on         date NOT NULL,
  agenda          text NOT NULL CHECK (length(agenda) BETWEEN 5 AND 2000),
  attendees       text[] NOT NULL CHECK (cardinality(attendees) BETWEEN 1 AND 60),
  minutes         text CHECK (minutes IS NULL OR length(minutes) <= 20000),
  status          text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','encerrada')),
  created_by_id   text NOT NULL,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  closed_by       text,
  closed_at       timestamptz,
  minutes_sha256  text,
  CHECK ((status = 'encerrada') = (closed_at IS NOT NULL)),
  CHECK (status = 'aberta' OR (length(minutes) >= 20 AND closed_by IS NOT NULL AND minutes_sha256 ~ '^[0-9a-f]{64}$'))
);

CREATE OR REPLACE FUNCTION committee_meetings_congelada() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'encerrada' THEN
    RAISE EXCEPTION 'ata encerrada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'encerrada' AND NEW.minutes_sha256 <> encode(sha256(convert_to(NEW.minutes, 'UTF8')), 'hex') THEN
    RAISE EXCEPTION 'hash da ata não confere' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS committee_meetings_congelada ON committee_meetings;
CREATE TRIGGER committee_meetings_congelada BEFORE UPDATE ON committee_meetings FOR EACH ROW EXECUTE FUNCTION committee_meetings_congelada();

CREATE TABLE IF NOT EXISTS meeting_actions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  meeting_id   uuid NOT NULL REFERENCES committee_meetings(id),
  what         text NOT NULL CHECK (length(what) BETWEEN 5 AND 500),
  owner        text NOT NULL CHECK (length(owner) BETWEEN 3 AND 120),
  due_on       date NOT NULL,
  status       text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','concluido','cancelado')),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  done_note    text,
  done_by      text,
  done_at      timestamptz,
  CHECK ((status = 'pendente') = (done_at IS NULL)),
  CHECK (status = 'pendente' OR (length(done_note) >= 3 AND done_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS meeting_actions_pendentes_ix ON meeting_actions (tenant_id, due_on) WHERE status = 'pendente';

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quality_documents','quality_document_versions','quality_document_reads','committee_meetings','meeting_actions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
