-- 275 · Quimioterapia oral (ADR-676): tratamento, entrega por ciclo com contagem dos comprimidos e ligações de acompanhamento

CREATE TABLE IF NOT EXISTS oral_chemo_treatments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL,
  patient_id      uuid NOT NULL,
  prescriber_id   uuid NOT NULL,
  protocol_id     uuid,
  inventory_item_id uuid,
  drug            text NOT NULL CHECK (length(btrim(drug)) BETWEEN 3 AND 120),
  tablet_mg       numeric(8,2) NOT NULL CHECK (tablet_mg > 0),
  units_per_dose  smallint NOT NULL CHECK (units_per_dose BETWEEN 1 AND 20),
  doses_per_day   smallint NOT NULL CHECK (doses_per_day BETWEEN 1 AND 4),
  days_on         smallint NOT NULL CHECK (days_on BETWEEN 1 AND 84),
  cycle_days      smallint NOT NULL CHECK (cycle_days BETWEEN 1 AND 84),
  planned_cycles  smallint NOT NULL CHECK (planned_cycles BETWEEN 1 AND 60),
  instructions    text CHECK (instructions IS NULL OR length(btrim(instructions)) BETWEEN 3 AND 500),
  status          text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','suspenso','encerrado')),
  status_reason   text CHECK (status_reason IS NULL OR length(btrim(status_reason)) BETWEEN 3 AND 300),
  status_by       text,
  status_at       timestamptz,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (cycle_days >= days_on),
  CHECK (status = 'ativo' OR (status_reason IS NOT NULL AND status_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, prescriber_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, protocol_id) REFERENCES therapy_protocols(tenant_id, id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS oral_chemo_treatments_paciente_idx ON oral_chemo_treatments (tenant_id, patient_id);
CREATE INDEX IF NOT EXISTS oral_chemo_treatments_abertos_idx ON oral_chemo_treatments (tenant_id, created_at) WHERE status <> 'encerrado';

CREATE TABLE IF NOT EXISTS oral_chemo_dispensings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  treatment_id   uuid NOT NULL,
  cycle          smallint NOT NULL CHECK (cycle BETWEEN 1 AND 60),
  dispensed_on   date NOT NULL,
  starts_on      date NOT NULL,
  quantity       integer NOT NULL CHECK (quantity BETWEEN 1 AND 7000),
  lot            text NOT NULL CHECK (length(btrim(lot)) BETWEEN 1 AND 60),
  expires_on     date NOT NULL,
  received_by    text NOT NULL CHECK (length(btrim(received_by)) BETWEEN 3 AND 120),
  notes          text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  dispensed_by   text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  -- contagem na volta; brought = false: não trouxe a sobra, então não há como calcular a adesão
  counted_on     date,
  brought        boolean,
  returned_qty   integer,
  expected_qty   integer,
  adherence_pct  numeric(5,1),
  count_reason   text CHECK (count_reason IS NULL OR length(btrim(count_reason)) BETWEEN 3 AND 300),
  counted_by     text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, treatment_id, cycle),
  CHECK (starts_on >= dispensed_on),
  CHECK ((counted_on IS NULL) = (brought IS NULL) AND (counted_on IS NULL) = (counted_by IS NULL)),
  CHECK (coalesce(brought, false) = (returned_qty IS NOT NULL AND adherence_pct IS NOT NULL AND expected_qty IS NOT NULL)),
  CHECK (returned_qty IS NULL OR returned_qty BETWEEN 0 AND quantity),
  FOREIGN KEY (tenant_id, treatment_id) REFERENCES oral_chemo_treatments(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS oral_chemo_calls (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  dispensing_id  uuid NOT NULL,
  due_on         date NOT NULL,
  attempts       smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_attempt_at timestamptz,
  done_at        timestamptz,
  done_by        text,
  missed_doses   smallint CHECK (missed_doses IS NULL OR missed_doses BETWEEN 0 AND 400),
  symptoms       jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(symptoms) = 'array'),
  notes          text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 1000),
  review         text NOT NULL DEFAULT 'nao' CHECK (review IN ('nao','pendente','feita')),   -- avaliação médica do sintoma grave
  reviewer_id    uuid,
  review_decision text CHECK (review_decision IN ('manter','suspender')),
  review_note    text CHECK (review_note IS NULL OR length(btrim(review_note)) BETWEEN 5 AND 500),
  reviewed_by    text,
  reviewed_at    timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, dispensing_id, due_on),
  CHECK ((done_at IS NULL) = (done_by IS NULL) AND (done_at IS NULL) = (missed_doses IS NULL)),
  CHECK (review = 'nao' OR done_at IS NOT NULL),
  CHECK ((review = 'feita') = (reviewed_at IS NOT NULL AND reviewer_id IS NOT NULL AND review_decision IS NOT NULL AND review_note IS NOT NULL)),
  FOREIGN KEY (tenant_id, dispensing_id) REFERENCES oral_chemo_dispensings(tenant_id, id),
  FOREIGN KEY (tenant_id, reviewer_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS oral_chemo_calls_pendentes_idx ON oral_chemo_calls (tenant_id, due_on) WHERE done_at IS NULL;

-- O esquema prescrito e a entrega não mudam; contagem, ligação e avaliação são feitas uma vez.
CREATE OR REPLACE FUNCTION oral_chemo_congelado() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE n jsonb := to_jsonb(NEW); o jsonb := to_jsonb(OLD); livres text[];
BEGIN
  IF TG_TABLE_NAME = 'oral_chemo_treatments' THEN
    IF OLD.status = 'encerrado' THEN RAISE EXCEPTION 'tratamento encerrado não pode ser alterado' USING ERRCODE = 'check_violation'; END IF;
    livres := ARRAY['status','status_reason','status_by','status_at'];
  ELSIF TG_TABLE_NAME = 'oral_chemo_dispensings' THEN
    livres := CASE WHEN o->>'counted_on' IS NULL THEN ARRAY['counted_on','brought','returned_qty','expected_qty','adherence_pct','count_reason','counted_by'] ELSE ARRAY[]::text[] END;
  ELSE
    livres := CASE WHEN o->>'done_at' IS NULL THEN ARRAY['attempts','last_attempt_at','done_at','done_by','missed_doses','symptoms','notes','review']
                   WHEN o->>'review' = 'pendente' THEN ARRAY['review','reviewer_id','review_decision','review_note','reviewed_by','reviewed_at'] ELSE ARRAY[]::text[] END;
  END IF;
  IF (n - livres) IS DISTINCT FROM (o - livres) THEN
    RAISE EXCEPTION 'registro de quimioterapia oral não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DO $$ DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['oral_chemo_treatments','oral_chemo_dispensings','oral_chemo_calls'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_congelado', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION oral_chemo_congelado()', t || '_congelado', t);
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
