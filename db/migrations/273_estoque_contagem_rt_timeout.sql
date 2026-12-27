-- 273 · Estoque: contagem/inventário cíclico (ADR-669) e Radioterapia: time-out diário (ADR-670)

-- (669) Contagem de estoque: sessão de contagem por lote; no fechamento, o saldo do lote
-- passa a ser o contado (acerto), com um movimento 'ajuste' por lote divergente.
-- O saldo do item é a soma dos lotes (gatilho de 058), então o acerto é feito nos lotes.
CREATE TABLE IF NOT EXISTS inventory_counts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  category    text,
  note        text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 300),
  status      text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','fechada','cancelada')),
  accuracy    numeric(5,2) CHECK (accuracy IS NULL OR accuracy BETWEEN 0 AND 100),
  opened_by   text NOT NULL,
  opened_at   timestamptz NOT NULL DEFAULT now(),
  closed_by   text,
  closed_at   timestamptz,
  closed_note text CHECK (closed_note IS NULL OR length(btrim(closed_note)) BETWEEN 1 AND 300),
  UNIQUE (tenant_id, id),
  CHECK ((status = 'aberta') = (closed_at IS NULL)),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL))
);
-- Só uma contagem aberta por escopo (categoria; '' = geral) por vez.
CREATE UNIQUE INDEX IF NOT EXISTS inventory_counts_aberta_uq
  ON inventory_counts (tenant_id, coalesce(category, '')) WHERE status = 'aberta';

CREATE TABLE IF NOT EXISTS inventory_count_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  count_id          uuid NOT NULL,
  inventory_item_id uuid NOT NULL,
  lot_id            uuid NOT NULL,
  system_qty        numeric(14,3) NOT NULL,
  counted_qty       numeric(14,3) CHECK (counted_qty IS NULL OR (counted_qty >= 0 AND counted_qty <= 1000000000)),
  counted_by        text,
  counted_at        timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, count_id, lot_id),
  CHECK ((counted_qty IS NULL) = (counted_by IS NULL) AND (counted_qty IS NULL) = (counted_at IS NULL)),
  FOREIGN KEY (tenant_id, count_id) REFERENCES inventory_counts(tenant_id, id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id),
  FOREIGN KEY (tenant_id, lot_id) REFERENCES inventory_lots(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS inventory_count_lines_count_idx ON inventory_count_lines (tenant_id, count_id);

-- (670) Time-out diário da radioterapia: checagem de posicionamento antes de cada fração.
-- Um por fração (agendamento); conforme só com todos os itens ok; não-conforme exige observação.
-- A fração não pode ser marcada 'realizado' sem um time-out conforme (gate em changeStatus).
CREATE TABLE IF NOT EXISTS radiotherapy_timeouts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  appointment_id uuid NOT NULL,
  course_id      uuid NOT NULL,
  patient_ok     boolean NOT NULL,   -- identificação do paciente (nome + 2º identificador)
  site_ok        boolean NOT NULL,   -- região/alvo e lateralidade conferidos
  plan_ok        boolean NOT NULL,   -- plano e número da fração conferidos
  setup_ok       boolean NOT NULL,   -- posicionamento, imobilização e acessórios
  imaging_ok     boolean NOT NULL,   -- imagem de verificação (IGRT) adquirida/conferida
  dose_ok        boolean NOT NULL,   -- dose da fração conferida no console
  conforme       boolean NOT NULL,
  note           text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300),
  performed_by   text NOT NULL,
  performed_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  CHECK (conforme = (patient_ok AND site_ok AND plan_ok AND setup_ok AND imaging_ok AND dose_ok)),
  CHECK (conforme OR note IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES radiotherapy_courses(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS radiotherapy_timeouts_course_idx ON radiotherapy_timeouts (tenant_id, course_id, performed_at DESC);

-- RLS, política e grants (sem DELETE; sem anon/authenticated; sem worker)
DO $$ DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_counts','inventory_count_lines','radiotherapy_timeouts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
