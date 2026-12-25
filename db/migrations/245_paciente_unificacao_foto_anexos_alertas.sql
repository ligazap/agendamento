-- =====================================================================================
-- 245 · Paciente: unificação de cadastros, foto, documentos digitalizados, pré-cadastro por link, alertas e
--       conferência de elegibilidade (ADR-534 a ADR-538, ADR-540)
--  - patients_data.merged_into / merged_at: o cadastro duplicado aponta para o certo e sai das buscas (não é apagado).
--  - patient_merges: cada unificação, com motivo, quem fez, o que foi movido e o que ficou (documento assinado não muda).
--  - patient_merge(): move as linhas de toda tabela com a coluna patient_id, uma tabela por vez; a tabela que recusa
--    (documento congelado, registro único por paciente) fica no cadastro antigo e entra na lista do que ficou.
--  - patient_photos: a foto do paciente (JPEG/PNG/WebP até 300 KB); a mais recente ativa vale; remover não apaga.
--  - patient_attachments: RG, carteirinha, pedido médico, laudos (PDF ou imagem até 2 MB), com validade; remover não apaga.
--  - patient_preregistrations: link de pré-cadastro (token só em hash, 7 dias), os dados que o paciente preenche e a
--    conferência da recepção.
--  - patient_flags: alertas do paciente (intérprete, risco de queda, cadeirante, VIP…), ativos até serem retirados.
--  - eligibility_checks: cada conferência de elegibilidade do convênio, com o resultado e os motivos.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS merged_into uuid;
ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS merged_at timestamptz;
DO $$ BEGIN
  ALTER TABLE patients_data ADD CONSTRAINT patients_data_merge_chk CHECK ((merged_into IS NULL) = (merged_at IS NULL) AND merged_into IS DISTINCT FROM id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS patients_data_merged_idx ON patients_data (tenant_id, merged_into) WHERE merged_into IS NOT NULL;

CREATE TABLE IF NOT EXISTS patient_merges (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  source_id    uuid NOT NULL,
  target_id    uuid NOT NULL,
  reason       text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 500),
  moved        jsonb NOT NULL DEFAULT '{}',
  kept         jsonb NOT NULL DEFAULT '{}',
  merged_by    text NOT NULL,
  merged_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (source_id <> target_id),
  FOREIGN KEY (tenant_id, source_id) REFERENCES patients_data (tenant_id, id),
  FOREIGN KEY (tenant_id, target_id) REFERENCES patients_data (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_merges_source_ux ON patient_merges (tenant_id, source_id);
CREATE INDEX IF NOT EXISTS patient_merges_target_idx ON patient_merges (tenant_id, target_id);

-- Move as linhas do cadastro duplicado para o certo, tabela por tabela (com a RLS de quem chama: SECURITY INVOKER).
-- Devolve {movido: {tabela: n}, ficou: {tabela: motivo}}. Não mexe em patients_data nem nas tabelas desta migration.
CREATE OR REPLACE FUNCTION patient_merge(p_source uuid, p_target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE t text; n bigint; movido jsonb := '{}'; ficou jsonb := '{}';
BEGIN
  IF p_source = p_target THEN RAISE EXCEPTION 'cadastros iguais' USING ERRCODE = 'check_violation'; END IF;
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND x.table_type = 'BASE TABLE' AND c.column_name = 'patient_id'
       AND c.table_name NOT IN ('patients_data', 'patient_merges', 'patient_photos', 'patient_preregistrations', 'eligibility_checks')
     ORDER BY c.table_name
  LOOP
    BEGIN
      EXECUTE format('UPDATE %I SET patient_id = $1 WHERE patient_id = $2', t) USING p_target, p_source;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 THEN movido := movido || jsonb_build_object(t, n); END IF;
    EXCEPTION WHEN OTHERS THEN
      ficou := ficou || jsonb_build_object(t, left(SQLERRM, 200));
    END;
  END LOOP;
  RETURN jsonb_build_object('movido', movido, 'ficou', ficou);
END $$;
REVOKE ALL ON FUNCTION patient_merge(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION patient_merge(uuid, uuid) TO ligasystem_app;

CREATE TABLE IF NOT EXISTS patient_photos (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  patient_id   uuid NOT NULL,
  mime         text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  content      bytea NOT NULL CHECK (octet_length(content) BETWEEN 100 AND 307200),
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  removed_by   text,
  removed_at   timestamptz,
  CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS patient_photos_pac_idx ON patient_photos (tenant_id, patient_id, created_at DESC) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS patient_attachments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  patient_id     uuid NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('documento_identidade','cpf','carteirinha','comprovante_endereco','pedido_medico',
                                               'laudo','exame','termo','outro')),
  title          text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 120),
  file_name      text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 160),
  mime           text NOT NULL CHECK (mime IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes     integer NOT NULL CHECK (size_bytes BETWEEN 100 AND 2097152),
  content        bytea NOT NULL,
  sha256         text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  valid_until    date,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  removed_by     text,
  removed_at     timestamptz,
  removed_reason text CHECK (removed_reason IS NULL OR length(btrim(removed_reason)) BETWEEN 5 AND 300),
  CHECK (octet_length(content) = size_bytes),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL) AND (removed_at IS NULL) = (removed_reason IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS patient_attachments_pac_idx ON patient_attachments (tenant_id, patient_id, created_at DESC);

-- o arquivo anexado não muda (só a retirada, uma vez)
CREATE OR REPLACE FUNCTION patient_attachments_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.kind, NEW.title, NEW.file_name, NEW.mime, NEW.size_bytes, NEW.content, NEW.sha256, NEW.valid_until, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.kind, OLD.title, OLD.file_name, OLD.mime, OLD.size_bytes, OLD.content, OLD.sha256, OLD.valid_until, OLD.created_by, OLD.created_at)
     OR (OLD.removed_at IS NOT NULL AND NEW.removed_at IS DISTINCT FROM OLD.removed_at) THEN
    RAISE EXCEPTION 'documento anexado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS patient_attachments_imutavel ON patient_attachments;
CREATE TRIGGER patient_attachments_imutavel BEFORE UPDATE ON patient_attachments FOR EACH ROW EXECUTE FUNCTION patient_attachments_imutavel();

CREATE TABLE IF NOT EXISTS patient_preregistrations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  token_hash   text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  patient_id   uuid,
  name_hint    text NOT NULL CHECK (length(btrim(name_hint)) BETWEEN 2 AND 120),
  status       text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','preenchido','conferido','cancelado')),
  data         jsonb,
  expires_at   timestamptz NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  filled_at    timestamptz,
  reviewed_by  text,
  reviewed_at  timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days'),
  CHECK ((status IN ('preenchido','conferido')) = (filled_at IS NOT NULL AND data IS NOT NULL)),
  CHECK ((status = 'conferido') = (reviewed_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_preregistrations_token_ux ON patient_preregistrations (token_hash);
CREATE INDEX IF NOT EXISTS patient_preregistrations_status_idx ON patient_preregistrations (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS patient_flags (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  patient_id   uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('interprete','risco_queda','cadeirante','mobilidade_reduzida','deficiencia_auditiva',
                                             'deficiencia_visual','autismo','prefere_manha','prefere_tarde','vip','comportamento','outro')),
  note         text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 2 AND 300),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  removed_by   text,
  removed_at   timestamptz,
  CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  CHECK (kind <> 'outro' OR note IS NOT NULL),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_flags_ativo_ux ON patient_flags (tenant_id, patient_id, kind) WHERE removed_at IS NULL AND kind <> 'outro';
CREATE INDEX IF NOT EXISTS patient_flags_pac_idx ON patient_flags (tenant_id, patient_id) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS eligibility_checks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  patient_id   uuid NOT NULL,
  insurer_id   uuid,
  plan_id      uuid,
  procedure_id uuid,
  service_date date NOT NULL,
  result       text NOT NULL CHECK (result IN ('elegivel','atencao','inelegivel')),
  reasons      jsonb NOT NULL DEFAULT '[]',
  checked_by   text NOT NULL,
  checked_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS eligibility_checks_pac_idx ON eligibility_checks (tenant_id, patient_id, checked_at DESC);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['patient_merges','patient_photos','patient_attachments','patient_preregistrations','patient_flags','eligibility_checks'] LOOP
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

-- pré-cadastro pelo link público (sem login): a página só acha o convite pelo hash do token, sem ver outros dados
CREATE OR REPLACE FUNCTION preregistration_lookup(p_token_hash text)
RETURNS TABLE (id uuid, tenant_id uuid, name_hint text, status text, expired boolean, hospital text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.id, r.tenant_id, r.name_hint, r.status, r.expires_at < now(), t.name
    FROM patient_preregistrations r JOIN tenants t ON t.id = r.tenant_id
   WHERE r.token_hash = p_token_hash
$$;
REVOKE ALL ON FUNCTION preregistration_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION preregistration_lookup(text) TO ligasystem_app;

-- o paciente envia o formulário: grava os dados uma vez, se o convite está pendente e no prazo
CREATE OR REPLACE FUNCTION preregistration_fill(p_token_hash text, p_data jsonb)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF jsonb_typeof(p_data) <> 'object' OR octet_length(p_data::text) > 8000 THEN RETURN false; END IF;
  UPDATE patient_preregistrations SET status = 'preenchido', data = p_data, filled_at = now()
   WHERE token_hash = p_token_hash AND status = 'pendente' AND expires_at > now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;
REVOKE ALL ON FUNCTION preregistration_fill(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION preregistration_fill(text, jsonb) TO ligasystem_app;

-- No Supabase, função nova em public ganha EXECUTE para anon/authenticated por privilégio padrão: tira
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['patient_merge(uuid, uuid)', 'preregistration_lookup(text)', 'preregistration_fill(text, jsonb)', 'patient_attachments_imutavel()'] LOOP
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
    END LOOP;
  END LOOP;
END $$;
