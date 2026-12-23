-- =====================================================================================
-- 238 · Pertences do paciente, achados e perdidos e uniformes (ADR-460 a ADR-469)
--  - patient_belongings: guarda dos pertences na internação ou exame (GV-NNNNNN), saco com lacre, lista de itens e
--    valores no cofre com testemunha; devolução com conferência; os itens e o lacre não mudam depois do registro.
--  - lost_found_items: achados e perdidos (AP-NNNNNN), devolução ao dono com identificação e destino após o prazo
--    (doação, descarte ou entrega à autoridade), com regras por categoria.
--  - staff_uniform_issues: entrega de uniformes por pessoa, devolução e baixa por perda ou dano.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS patient_belongings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  code              text NOT NULL CHECK (code ~ '^GV-[0-9]{6}$'),
  patient_id        uuid NOT NULL,
  seal              text NOT NULL CHECK (length(seal) BETWEEN 2 AND 30),
  storage           text NOT NULL CHECK (length(storage) BETWEEN 2 AND 80),
  items             jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 30),
  valuables         text CHECK (valuables IS NULL OR length(valuables) BETWEEN 3 AND 500),
  witness           text CHECK (witness IS NULL OR length(witness) BETWEEN 3 AND 120),
  received_by       text NOT NULL,
  received_at       timestamptz NOT NULL DEFAULT now(),
  status            text NOT NULL DEFAULT 'guardado' CHECK (status IN ('guardado','devolvido','achados')),
  returned_to       text CHECK (returned_to IS NULL OR length(returned_to) BETWEEN 3 AND 120),
  returned_relation text CHECK (returned_relation IS NULL OR returned_relation IN ('paciente','acompanhante','responsavel_legal','familiar')),
  returned_doc      text CHECK (returned_doc IS NULL OR returned_doc ~ '^[0-9A-Za-z]{4}$'),
  divergence        text CHECK (divergence IS NULL OR length(divergence) BETWEEN 5 AND 500),
  closed_by         text,
  closed_at         timestamptz,
  CHECK ((valuables IS NULL) = (witness IS NULL)),
  CHECK ((status = 'guardado') = (closed_at IS NULL) AND (status = 'guardado') = (closed_by IS NULL)),
  CHECK ((status = 'devolvido') = (returned_to IS NOT NULL) AND (status = 'devolvido') = (returned_relation IS NOT NULL) AND (status = 'devolvido') = (returned_doc IS NOT NULL)),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS patient_belongings_guardados_ix ON patient_belongings (tenant_id, received_at) WHERE status = 'guardado';

-- O que foi guardado (itens, lacre, valores, paciente) não muda depois do registro.
CREATE OR REPLACE FUNCTION patient_belongings_congelado() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.items IS DISTINCT FROM OLD.items OR NEW.seal IS DISTINCT FROM OLD.seal OR NEW.valuables IS DISTINCT FROM OLD.valuables
     OR NEW.witness IS DISTINCT FROM OLD.witness OR NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.code IS DISTINCT FROM OLD.code
     OR NEW.received_at IS DISTINCT FROM OLD.received_at OR NEW.received_by IS DISTINCT FROM OLD.received_by THEN
    RAISE EXCEPTION 'o registro dos pertences não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'guardado' THEN
    RAISE EXCEPTION 'pertences já devolvidos ou encaminhados' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS patient_belongings_congelado ON patient_belongings;
CREATE TRIGGER patient_belongings_congelado BEFORE UPDATE ON patient_belongings FOR EACH ROW EXECUTE FUNCTION patient_belongings_congelado();

CREATE TABLE IF NOT EXISTS lost_found_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL CHECK (code ~ '^AP-[0-9]{6}$'),
  category       text NOT NULL CHECK (category IN ('documento','dinheiro','joia','eletronico','oculos','chave','bolsa','roupa','medicamento','outro')),
  description    text NOT NULL CHECK (length(description) BETWEEN 5 AND 300),
  found_place    text NOT NULL CHECK (length(found_place) BETWEEN 2 AND 120),
  found_on       date NOT NULL,
  found_by       text NOT NULL CHECK (length(found_by) BETWEEN 3 AND 120),
  storage        text NOT NULL CHECK (length(storage) BETWEEN 2 AND 80),
  belonging_id   uuid REFERENCES patient_belongings(id),
  registered_by  text NOT NULL,
  registered_at  timestamptz NOT NULL DEFAULT now(),
  status         text NOT NULL DEFAULT 'guardado' CHECK (status IN ('guardado','devolvido','doado','descartado','entregue_autoridade')),
  returned_to    text CHECK (returned_to IS NULL OR length(returned_to) BETWEEN 3 AND 120),
  returned_doc   text CHECK (returned_doc IS NULL OR returned_doc ~ '^[0-9A-Za-z]{4}$'),
  claim          text CHECK (claim IS NULL OR length(claim) BETWEEN 10 AND 300),
  close_note     text CHECK (close_note IS NULL OR length(close_note) BETWEEN 5 AND 300),
  closed_by      text,
  closed_at      timestamptz,
  CHECK ((status = 'guardado') = (closed_at IS NULL) AND (status = 'guardado') = (closed_by IS NULL)),
  CHECK ((status = 'devolvido') = (returned_to IS NOT NULL) AND (status = 'devolvido') = (returned_doc IS NOT NULL) AND (status = 'devolvido') = (claim IS NOT NULL)),
  CHECK (status IN ('guardado','devolvido') OR close_note IS NOT NULL),
  UNIQUE (tenant_id, code)
);
CREATE UNIQUE INDEX IF NOT EXISTS lost_found_items_pertence_ux ON lost_found_items (belonging_id) WHERE belonging_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS staff_uniform_issues (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  person       text NOT NULL CHECK (length(person) BETWEEN 3 AND 120),
  sector       text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  item         text NOT NULL CHECK (item IN ('jaleco','pijama_cirurgico','calca','camisa','avental','sapato','touca')),
  size         text NOT NULL CHECK (size ~ '^(PP|P|M|G|GG|XG|XGG|[0-9]{2})$'),
  quantity     int NOT NULL CHECK (quantity BETWEEN 1 AND 5),
  issued_by    text NOT NULL,
  issued_at    timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL DEFAULT 'em_uso' CHECK (status IN ('em_uso','devolvido','baixado')),
  loss_reason  text CHECK (loss_reason IS NULL OR loss_reason IN ('perda','dano','desgaste','contaminacao')),
  closed_note  text CHECK (closed_note IS NULL OR length(closed_note) <= 300),
  closed_by    text,
  closed_at    timestamptz,
  CHECK ((status = 'em_uso') = (closed_at IS NULL) AND (status = 'em_uso') = (closed_by IS NULL)),
  CHECK ((status = 'baixado') = (loss_reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS staff_uniform_issues_pessoa_ix ON staff_uniform_issues (tenant_id, lower(person)) WHERE status = 'em_uso';

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['patient_belongings','lost_found_items','staff_uniform_issues'] LOOP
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
