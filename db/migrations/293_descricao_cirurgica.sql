-- =====================================================================================
-- 293 · Descrição cirúrgica e implantes (ADR-706)
-- surgical_note_templates: modelos de texto, por procedimento ou gerais.
-- surgical_notes: o relato do cirurgião, congelado (hash e gatilho), com código de verificação; só aceita o cancelamento.
-- surgical_implants: cada implante da descrição, com lote, série e validade, para achar os pacientes num recolhimento.
-- =====================================================================================
CREATE TABLE surgical_note_templates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  name         text NOT NULL CHECK (length(name) BETWEEN 3 AND 120),
  procedure_id uuid,
  findings     text CHECK (length(findings) BETWEEN 3 AND 4000),
  technique    text NOT NULL CHECK (length(technique) BETWEEN 20 AND 8000),
  postop       text CHECK (length(postop) BETWEEN 3 AND 3000),
  active       boolean NOT NULL DEFAULT true,
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id)
);
CREATE UNIQUE INDEX surgical_note_templates_nome_uq ON surgical_note_templates (tenant_id, lower(name)) WHERE active;

CREATE TABLE surgical_notes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  code              text NOT NULL CHECK (code ~ '^CIR-\d{4}-\d{6}$'),
  surgery_id        uuid NOT NULL,
  patient_id        uuid NOT NULL,
  surgeon_id        uuid NOT NULL,
  surgeon_name      text NOT NULL,
  surgeon_council   text NOT NULL,
  team              jsonb NOT NULL DEFAULT '[]',            -- a equipe no momento da emissão: [{papel, nome}]
  started_at        timestamptz NOT NULL,
  ended_at          timestamptz NOT NULL,
  preop_diagnosis   text NOT NULL CHECK (length(preop_diagnosis) BETWEEN 3 AND 1000),
  postop_diagnosis  text NOT NULL CHECK (length(postop_diagnosis) BETWEEN 3 AND 1000),
  performed         text NOT NULL CHECK (length(performed) BETWEEN 3 AND 1000),
  findings          text CHECK (length(findings) BETWEEN 3 AND 4000),
  technique         text NOT NULL CHECK (length(technique) BETWEEN 20 AND 8000),
  complications     text CHECK (length(complications) BETWEEN 3 AND 2000),   -- nulo = sem intercorrências
  blood_loss_ml     integer CHECK (blood_loss_ml BETWEEN 0 AND 30000),
  specimens         text CHECK (length(specimens) BETWEEN 3 AND 1000),
  drains            text CHECK (length(drains) BETWEEN 3 AND 1000),
  postop            text CHECK (length(postop) BETWEEN 3 AND 3000),
  content           text NOT NULL CHECK (length(content) BETWEEN 40 AND 60000),
  content_sha256    text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  verification_code text NOT NULL UNIQUE CHECK (verification_code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  issued_by         text NOT NULL,
  issued_at         timestamptz NOT NULL DEFAULT now(),
  cancelled_at      timestamptz,
  cancelled_by      text,
  cancel_reason     text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (started_at < ended_at),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancelled_at IS NULL) = (cancel_reason IS NULL)),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, surgeon_id) REFERENCES professionals(tenant_id, id)
);
CREATE UNIQUE INDEX surgical_notes_uma_valida_uq ON surgical_notes (tenant_id, surgery_id) WHERE cancelled_at IS NULL;
CREATE INDEX surgical_notes_paciente_idx ON surgical_notes (tenant_id, patient_id, issued_at DESC);

CREATE TABLE surgical_implants (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  note_id           uuid NOT NULL,
  surgery_id        uuid NOT NULL,
  patient_id        uuid NOT NULL,
  inventory_item_id uuid,
  name              text NOT NULL CHECK (length(name) BETWEEN 2 AND 200),
  manufacturer      text CHECK (length(manufacturer) BETWEEN 2 AND 120),
  anvisa            text CHECK (anvisa ~ '^\d{11}$'),
  lot               text CHECK (length(lot) BETWEEN 1 AND 60),
  serial            text CHECK (length(serial) BETWEEN 1 AND 60),
  expires_on        date,
  quantity          smallint NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 99),
  site              text CHECK (length(site) BETWEEN 2 AND 120),
  expired_ack       boolean NOT NULL DEFAULT false,          -- vencido na data da cirurgia, com a ciência de quem registrou
  stock_out         boolean NOT NULL DEFAULT false,          -- a baixa do estoque foi feita por esta descrição
  UNIQUE (tenant_id, id),
  CHECK (lot IS NOT NULL OR serial IS NOT NULL),
  CHECK (serial IS NULL OR quantity = 1),
  FOREIGN KEY (tenant_id, note_id) REFERENCES surgical_notes(tenant_id, id),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id)
);
CREATE INDEX surgical_implants_nota_idx ON surgical_implants (tenant_id, note_id);
CREATE INDEX surgical_implants_cirurgia_idx ON surgical_implants (tenant_id, surgery_id);
CREATE INDEX surgical_implants_lote_idx ON surgical_implants (tenant_id, upper(lot));
CREATE INDEX surgical_implants_serie_idx ON surgical_implants (tenant_id, upper(serial));
CREATE INDEX surgical_implants_paciente_idx ON surgical_implants (tenant_id, patient_id);

-- o que foi emitido não muda: só o cancelamento, uma vez, e o paciente na unificação de cadastros (ADR-536)
CREATE FUNCTION surgical_notes_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE fim text[] := ARRAY['cancelled_at','cancelled_by','cancel_reason'];
BEGIN
  IF (to_jsonb(NEW) - 'patient_id') = (to_jsonb(OLD) - 'patient_id') THEN RETURN NEW; END IF;
  IF OLD.cancelled_at IS NOT NULL OR (to_jsonb(NEW) - fim) IS DISTINCT FROM (to_jsonb(OLD) - fim) THEN
    RAISE EXCEPTION 'descrição cirúrgica emitida não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER surgical_notes_guarda BEFORE UPDATE ON surgical_notes FOR EACH ROW EXECUTE FUNCTION surgical_notes_guarda();
CREATE FUNCTION surgical_implants_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id') THEN
    RAISE EXCEPTION 'implante registrado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER surgical_implants_guarda BEFORE UPDATE ON surgical_implants FOR EACH ROW EXECUTE FUNCTION surgical_implants_guarda();

-- conferência pública, sem login: do código à descrição e ao hospital
CREATE FUNCTION surgical_note_lookup(p_code text) RETURNS TABLE (surgical_note_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.id, d.tenant_id FROM surgical_notes d JOIN tenants t ON t.id = d.tenant_id AND t.active WHERE d.verification_code = p_code
$$;
REVOKE ALL ON FUNCTION surgical_note_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION surgical_note_lookup(text) TO ligasystem_app;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['surgical_note_templates', 'surgical_notes', 'surgical_implants'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
        EXECUTE format('REVOKE ALL ON FUNCTION surgical_note_lookup(text) FROM %I', r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
-- o UPDATE nos implantes serve só à unificação de cadastros: a guarda recusa qualquer outra coluna
GRANT SELECT, INSERT, UPDATE ON surgical_note_templates, surgical_notes, surgical_implants TO ligasystem_app;
