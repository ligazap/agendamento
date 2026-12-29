-- =====================================================================================
-- 290 · Checagem da medicação pela pulseira (ADR-701)
-- med_orders.code: o código que vai na etiqueta de cada dose (MED-AAAA-NNNNNN-dose). Nasce no banco.
-- bedside_scans: toda leitura da pulseira com a etiqueta, a que bateu e a que foi barrada. Só inserção; a unificação muda só o paciente.
-- A administração aponta para a leitura que a autorizou (uma vez) ou diz por que foi feita sem leitura.
-- bedside_settings: se o hospital exige a leitura. Sem linha, não exige.
-- =====================================================================================
ALTER TABLE med_orders ADD COLUMN code text;
ALTER TABLE med_orders DISABLE TRIGGER med_orders_guarda;
WITH n AS (
  SELECT o.id, to_char(o.created_at AT TIME ZONE t.timezone, 'YYYY') AS ano,
         row_number() OVER (PARTITION BY o.tenant_id, to_char(o.created_at AT TIME ZONE t.timezone, 'YYYY') ORDER BY o.created_at, o.id) AS k
    FROM med_orders o JOIN tenants t ON t.id = o.tenant_id)
UPDATE med_orders o SET code = 'MED-' || n.ano || '-' || lpad(n.k::text, 6, '0') FROM n WHERE n.id = o.id;
ALTER TABLE med_orders ENABLE TRIGGER med_orders_guarda;
-- a unificação de cadastros (ADR-536) também precisa levar a prescrição para o cadastro que fica: sem isso a pulseira nunca bateria
CREATE FUNCTION med_orders_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE fim text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - 'patient_id') = (to_jsonb(OLD) - 'patient_id') THEN RETURN NEW; END IF;
  IF (to_jsonb(NEW) - fim) <> (to_jsonb(OLD) - fim) OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'regra (%) só pode ser desativada', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER med_orders_guarda ON med_orders;
CREATE TRIGGER med_orders_guarda BEFORE UPDATE ON med_orders FOR EACH ROW EXECUTE FUNCTION med_orders_guarda();
INSERT INTO tenant_counters (tenant_id, name, value)
  SELECT tenant_id, 'med_' || substr(code, 5, 4), count(*) FROM med_orders GROUP BY 1, 2
  ON CONFLICT (tenant_id, name) DO UPDATE SET value = greatest(tenant_counters.value, EXCLUDED.value);
ALTER TABLE med_orders ALTER COLUMN code SET NOT NULL, ADD CONSTRAINT med_orders_code_uk UNIQUE (tenant_id, code);

CREATE FUNCTION med_orders_codigo() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE ano text; k bigint;
BEGIN
  IF NEW.code IS NULL THEN
    SELECT to_char(now() AT TIME ZONE timezone, 'YYYY') INTO ano FROM tenants WHERE id = NEW.tenant_id;
    INSERT INTO tenant_counters (tenant_id, name, value) VALUES (NEW.tenant_id, 'med_' || ano, 1)
      ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value INTO k;
    NEW.code := 'MED-' || ano || '-' || lpad(k::text, 6, '0');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER med_orders_codigo BEFORE INSERT ON med_orders FOR EACH ROW EXECUTE FUNCTION med_orders_codigo();

CREATE TABLE bedside_scans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text CHECK (kind IN ('medicacao','quimioterapia')),
  patient_id uuid,
  order_id uuid,
  scheduled_at timestamptz,
  compounding_id uuid,
  wristband text NOT NULL CHECK (length(wristband) BETWEEN 1 AND 60),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  method text NOT NULL CHECK (method IN ('camera','leitor')),
  allowed boolean NOT NULL,
  block_code text,
  message text,
  recorded_by text NOT NULL,
  recorded_user text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (allowed = (block_code IS NULL)),
  CHECK (NOT allowed OR (patient_id IS NOT NULL AND ((order_id IS NOT NULL AND scheduled_at IS NOT NULL) OR compounding_id IS NOT NULL))),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES med_orders(tenant_id, id),
  FOREIGN KEY (tenant_id, compounding_id) REFERENCES chemo_compoundings(tenant_id, id)
);
CREATE INDEX bedside_scans_em_idx ON bedside_scans (tenant_id, recorded_at DESC);
CREATE INDEX bedside_scans_pac_idx ON bedside_scans (tenant_id, patient_id) WHERE patient_id IS NOT NULL;
CREATE INDEX bedside_scans_ord_idx ON bedside_scans (tenant_id, order_id) WHERE order_id IS NOT NULL;
CREATE INDEX bedside_scans_mqt_idx ON bedside_scans (tenant_id, compounding_id) WHERE compounding_id IS NOT NULL;

CREATE FUNCTION bedside_scans_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id') THEN
    RAISE EXCEPTION 'leitura à beira do leito não muda depois de gravada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bedside_scans_imutavel BEFORE UPDATE ON bedside_scans FOR EACH ROW EXECUTE FUNCTION bedside_scans_imutavel();

ALTER TABLE med_administrations ADD COLUMN scan_id uuid, ADD COLUMN no_scan_reason text CHECK (length(btrim(no_scan_reason)) BETWEEN 5 AND 300),
  ADD CONSTRAINT med_administrations_scan_uk UNIQUE (tenant_id, scan_id),
  ADD CONSTRAINT med_administrations_scan_fk FOREIGN KEY (tenant_id, scan_id) REFERENCES bedside_scans(tenant_id, id),
  ADD CONSTRAINT med_administrations_scan_ou_motivo CHECK (scan_id IS NULL OR no_scan_reason IS NULL);
ALTER TABLE drug_administrations ADD COLUMN scan_id uuid, ADD COLUMN no_scan_reason text CHECK (length(btrim(no_scan_reason)) BETWEEN 5 AND 300),
  ADD CONSTRAINT drug_administrations_scan_uk UNIQUE (tenant_id, scan_id),
  ADD CONSTRAINT drug_administrations_scan_fk FOREIGN KEY (tenant_id, scan_id) REFERENCES bedside_scans(tenant_id, id),
  ADD CONSTRAINT drug_administrations_scan_ou_motivo CHECK (scan_id IS NULL OR no_scan_reason IS NULL);

CREATE TABLE bedside_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  require_scan boolean NOT NULL DEFAULT false,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE bedside_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE bedside_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON bedside_scans USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
CREATE POLICY tenant_isolation ON bedside_settings USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT, UPDATE ON bedside_scans, bedside_settings TO ligasystem_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON bedside_scans, bedside_settings FROM %I', r); END IF;
  END LOOP;
END $$;
