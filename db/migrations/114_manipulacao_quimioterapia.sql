-- =====================================================================================
-- 114 · Manipulação de quimioterapia na farmácia oncológica (ADR-126)
-- Cada droga da prescrição validada vira uma ordem de manipulação: o farmacêutico registra o lote e a validade do
-- medicamento, o diluente, os volumes, a estabilidade e o armazenamento; outro farmacêutico faz a dupla checagem e
-- libera a bolsa, com a etiqueta. A enfermagem só administra a bolsa liberada e dentro da validade. O registro não
-- muda: só a liberação e o descarte (com motivo), uma vez cada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS chemo_compoundings (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id),
  code                 text NOT NULL CHECK (code ~ '^MQT-\d{4}-\d{6}$'),
  prescription_item_id uuid NOT NULL,
  prescription_id      uuid NOT NULL,
  appointment_id       uuid NOT NULL,
  patient_id           uuid NOT NULL,
  drug                 text NOT NULL,
  dose_mg              numeric(10,2) NOT NULL CHECK (dose_mg > 0),
  drug_batch           text NOT NULL CHECK (length(drug_batch) BETWEEN 2 AND 40),
  drug_expiry          date NOT NULL,
  diluent              text NOT NULL CHECK (diluent IN ('sf09','sg5','ad','nenhum')),
  diluent_ml           numeric(7,1) NOT NULL CHECK (diluent_ml BETWEEN 0 AND 3000),
  final_volume_ml      numeric(7,1) NOT NULL CHECK (final_volume_ml > 0 AND final_volume_ml <= 3000),
  stability_hours      int NOT NULL CHECK (stability_hours BETWEEN 1 AND 168),
  storage              text NOT NULL CHECK (storage IN ('ambiente','refrigerado')),
  light_protection     boolean NOT NULL DEFAULT false,
  notes                text CHECK (notes IS NULL OR length(notes) <= 500),
  preparer_id          uuid NOT NULL,
  prepared_by          text NOT NULL,
  prepared_at          timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL,
  status               text NOT NULL DEFAULT 'preparada' CHECK (status IN ('preparada','liberada','descartada')),
  checker_id           uuid,
  checked_by           text,
  checked_at           timestamptz,
  checklist            jsonb,
  discarded_at         timestamptz,
  discarded_by         text,
  discard_reason       text CHECK (discard_reason IS NULL OR length(discard_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, prescription_item_id) REFERENCES chemo_prescription_items(tenant_id, id),
  FOREIGN KEY (tenant_id, prescription_id) REFERENCES chemo_prescriptions(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, preparer_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, checker_id) REFERENCES professionals(tenant_id, id),
  CHECK (checker_id IS NULL OR checker_id <> preparer_id),
  CHECK ((checked_at IS NULL) = (checker_id IS NULL) AND (checked_at IS NULL) = (checked_by IS NULL) AND (checked_at IS NULL) = (checklist IS NULL)),
  CHECK (status <> 'liberada' OR checked_at IS NOT NULL),
  CHECK ((status = 'descartada') = (discarded_at IS NOT NULL) AND (discarded_at IS NULL) = (discarded_by IS NULL) AND (discarded_at IS NULL) = (discard_reason IS NULL)),
  CHECK (expires_at > prepared_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS chemo_compoundings_item_uq ON chemo_compoundings (tenant_id, prescription_item_id) WHERE status <> 'descartada';
CREATE INDEX IF NOT EXISTS chemo_compoundings_item_idx ON chemo_compoundings (prescription_item_id);
CREATE INDEX IF NOT EXISTS chemo_compoundings_prescription_idx ON chemo_compoundings (prescription_id);
CREATE INDEX IF NOT EXISTS chemo_compoundings_appointment_idx ON chemo_compoundings (appointment_id);
CREATE INDEX IF NOT EXISTS chemo_compoundings_patient_idx ON chemo_compoundings (patient_id);
CREATE INDEX IF NOT EXISTS chemo_compoundings_preparer_idx ON chemo_compoundings (preparer_id);
CREATE INDEX IF NOT EXISTS chemo_compoundings_checker_idx ON chemo_compoundings (checker_id);
CREATE INDEX IF NOT EXISTS chemo_compoundings_prepared_idx ON chemo_compoundings (tenant_id, prepared_at DESC);

-- a manipulação registrada não muda: só a liberação (da preparada) e o descarte, uma vez cada
CREATE OR REPLACE FUNCTION chemo_compoundings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','checker_id','checked_by','checked_at','checklist','discarded_at','discarded_by','discard_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status = 'descartada'
     OR (OLD.checked_at IS NOT NULL AND (NEW.checker_id, NEW.checked_by, NEW.checked_at, NEW.checklist) IS DISTINCT FROM (OLD.checker_id, OLD.checked_by, OLD.checked_at, OLD.checklist))
     OR (OLD.status = 'liberada' AND NEW.status = 'preparada') THEN
    RAISE EXCEPTION 'manipulação registrada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chemo_compoundings_guarda ON chemo_compoundings;
CREATE TRIGGER chemo_compoundings_guarda BEFORE UPDATE ON chemo_compoundings FOR EACH ROW EXECUTE FUNCTION chemo_compoundings_guarda();

ALTER TABLE chemo_compoundings ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON chemo_compoundings USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON chemo_compoundings TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON chemo_compoundings FROM %I', r);
    END IF;
  END LOOP;
END $$;
