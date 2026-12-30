-- Recolhimento de lote (ADR-724): o alerta, os produtos atingidos com o saldo separado e o aviso a cada paciente.
CREATE TABLE lot_recalls (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  code             text NOT NULL CHECK (code ~ '^REC-\d{4}-\d{6}$'),
  lot              text NOT NULL CHECK (length(btrim(lot)) BETWEEN 2 AND 60),
  -- só letras e números, em maiúsculas: "ab-12 3" e "AB123" são o mesmo lote
  lot_key          text NOT NULL CHECK (lot_key ~ '^[A-Z0-9]{2,60}$'),
  product          text NOT NULL CHECK (length(btrim(product)) BETWEEN 2 AND 200),
  origin           text NOT NULL CHECK (origin IN ('anvisa', 'fabricante', 'fornecedor', 'interno')),
  alert_number     text CHECK (length(btrim(alert_number)) BETWEEN 1 AND 80),
  risk             text NOT NULL CHECK (risk IN ('alto', 'medio', 'baixo')),
  reason           text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 1000),
  notify_patients  boolean NOT NULL DEFAULT true,
  guidance         text CHECK (length(btrim(guidance)) BETWEEN 5 AND 1000),
  -- liberado: o alerta não valia para o hospital, e o lote volta a ser usado
  status           text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'encerrado', 'liberado')),
  destination      text CHECK (destination IN ('devolvido', 'descartado', 'sem_saldo', 'liberado')),
  close_note       text CHECK (length(btrim(close_note)) BETWEEN 5 AND 1000),
  closed_at        timestamptz,
  closed_by        text,
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK ((status = 'aberto') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (destination IS NULL) AND (closed_at IS NULL) = (close_note IS NULL)),
  CHECK ((status = 'liberado') = (destination IS NOT DISTINCT FROM 'liberado'))
);
CREATE INDEX lot_recalls_lote_idx ON lot_recalls (tenant_id, lot_key);

-- estoque e vacina apontam para o lote; registro é o nome que aparece só no que foi dado ao paciente
CREATE TABLE lot_recall_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  recall_id        uuid NOT NULL,
  source           text NOT NULL CHECK (source IN ('estoque', 'vacina', 'registro')),
  inventory_lot_id uuid,
  vaccine_lot_id   uuid,
  name             text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  unit             text,
  quarantined      numeric(14,3) NOT NULL DEFAULT 0 CHECK (quarantined >= 0),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, recall_id) REFERENCES lot_recalls(tenant_id, id),
  FOREIGN KEY (tenant_id, inventory_lot_id) REFERENCES inventory_lots(tenant_id, id),
  FOREIGN KEY (tenant_id, vaccine_lot_id) REFERENCES vaccine_lots(tenant_id, id),
  CHECK ((source = 'estoque') = (inventory_lot_id IS NOT NULL) AND (source = 'vacina') = (vaccine_lot_id IS NOT NULL)),
  CHECK (source <> 'registro' OR quarantined = 0)
);
CREATE INDEX lot_recall_items_idx ON lot_recall_items (tenant_id, recall_id);

-- só acrescenta: vale o último contato de cada paciente
CREATE TABLE lot_recall_contacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  recall_id    uuid NOT NULL,
  patient_id   uuid NOT NULL,
  outcome      text NOT NULL CHECK (outcome IN ('avisado', 'reacao', 'nao_localizado', 'nao_precisa')),
  note         text CHECK (length(btrim(note)) BETWEEN 2 AND 1000),
  happened_on  date NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, recall_id) REFERENCES lot_recalls(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (outcome NOT IN ('reacao', 'nao_precisa') OR note IS NOT NULL)
);
CREATE INDEX lot_recall_contacts_idx ON lot_recall_contacts (tenant_id, recall_id, patient_id, created_at DESC);

CREATE INDEX inventory_movements_lote_idx ON inventory_movements (tenant_id, lot_id) WHERE lot_id IS NOT NULL;

-- o alerta não muda, e o encerrado não reabre
CREATE FUNCTION lot_recalls_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'aberto' OR (to_jsonb(NEW) - ARRAY['status', 'destination', 'close_note', 'closed_at', 'closed_by', 'guidance', 'notify_patients'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'destination', 'close_note', 'closed_at', 'closed_by', 'guidance', 'notify_patients']) THEN
    RAISE EXCEPTION 'recolhimento de lote não pode ser alterado assim' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lot_recalls_guarda BEFORE UPDATE ON lot_recalls FOR EACH ROW EXECUTE FUNCTION lot_recalls_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lot_recalls', 'lot_recall_items', 'lot_recall_contacts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON lot_recalls TO ligasystem_app;
GRANT SELECT, INSERT ON lot_recall_items, lot_recall_contacts TO ligasystem_app;
