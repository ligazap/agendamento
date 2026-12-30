-- Aproveitamento de frascos na quimioterapia (ADR-719): o tamanho do frasco e a estabilidade de cada droga, a abertura de
-- frascos, o que saiu para cada bolsa e o que foi descartado. O saldo é a conta; abertura e saída só acrescentam.
CREATE TABLE vial_settings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  inventory_item_id uuid NOT NULL,
  amount_per_vial   numeric(12,3) NOT NULL CHECK (amount_per_vial > 0),   -- mg ou UI, a mesma unidade da prescrição
  stability_hours   integer NOT NULL CHECK (stability_hours BETWEEN 1 AND 720),
  price             numeric(12,2) CHECK (price >= 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, inventory_item_id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id)
);
CREATE TABLE vial_openings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  inventory_item_id uuid NOT NULL,
  vials             integer NOT NULL CHECK (vials BETWEEN 1 AND 200),
  amount_per_vial   numeric(12,3) NOT NULL CHECK (amount_per_vial > 0),
  price             numeric(12,2) CHECK (price >= 0),
  batch             text NOT NULL CHECK (length(btrim(batch)) BETWEEN 2 AND 40),
  opened_at         timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  created_by        text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id),
  CHECK (expires_at > opened_at)
);
CREATE INDEX vial_openings_item_idx ON vial_openings (tenant_id, inventory_item_id, opened_at);
CREATE TABLE vial_uses (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  opening_id     uuid NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('bolsa', 'descarte')),
  compounding_id uuid,
  amount         numeric(12,3) NOT NULL CHECK (amount > 0),
  reason         text CHECK (length(btrim(reason)) BETWEEN 3 AND 300),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, opening_id) REFERENCES vial_openings(tenant_id, id),
  FOREIGN KEY (tenant_id, compounding_id) REFERENCES chemo_compoundings(tenant_id, id),
  UNIQUE (tenant_id, opening_id, compounding_id),
  CHECK ((kind = 'bolsa') = (compounding_id IS NOT NULL)),
  CHECK ((kind = 'descarte') = (reason IS NOT NULL))
);
CREATE INDEX vial_uses_bolsa_idx ON vial_uses (tenant_id, compounding_id) WHERE compounding_id IS NOT NULL;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vial_settings', 'vial_openings', 'vial_uses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON vial_settings TO ligasystem_app;
GRANT SELECT, INSERT ON vial_openings, vial_uses TO ligasystem_app;
