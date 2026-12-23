-- =====================================================================================
-- 232 · Rotina do setor (ADR-400 a ADR-409)
--  - sector_checklists / checklist_runs: checklist de abertura e fechamento por setor e as execuções do dia.
--  - occurrence_log: livro de ocorrências administrativas (equipamento, estrutura, segurança, atendimento).
--  - lost_found: achados e perdidos, com entrega a quem retirou ou descarte.
--  - key_catalog / key_loans: chaves do hospital e quem está com cada uma (uma retirada aberta por chave).
--  Só ligasystem_app; sem DELETE. Texto livre: a tela pede para não colocar dado clínico.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS sector_checklists (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  sector      text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  name        text NOT NULL CHECK (length(name) BETWEEN 3 AND 120),
  moment      text NOT NULL CHECK (moment IN ('abertura','fechamento','outro')),
  items       jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 40),
  active      boolean NOT NULL DEFAULT true,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checklist_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  checklist_id  uuid NOT NULL REFERENCES sector_checklists(id),
  local_date    date NOT NULL,
  results       jsonb NOT NULL CHECK (jsonb_typeof(results) = 'array' AND jsonb_array_length(results) BETWEEN 1 AND 40),
  failures      int NOT NULL CHECK (failures >= 0),
  done_by       text NOT NULL,
  done_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS checklist_runs_dia_ix ON checklist_runs (tenant_id, local_date, checklist_id);

CREATE TABLE IF NOT EXISTS occurrence_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  sector       text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  category     text NOT NULL CHECK (category IN ('equipamento','estrutura','seguranca','atendimento','outro')),
  severity     text NOT NULL CHECK (severity IN ('baixa','media','alta')),
  description  text NOT NULL CHECK (length(description) BETWEEN 10 AND 2000),
  reported_by  text NOT NULL,
  reported_at  timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','encerrada')),
  closed_by    text,
  closed_at    timestamptz,
  closing_note text,
  CHECK ((status = 'aberta' AND closed_at IS NULL) OR
         (status = 'encerrada' AND closed_by IS NOT NULL AND closed_at IS NOT NULL AND length(closing_note) >= 5))
);
CREATE INDEX IF NOT EXISTS occurrence_log_abertas_ix ON occurrence_log (tenant_id, reported_at) WHERE status = 'aberta';

CREATE TABLE IF NOT EXISTS lost_found (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  description   text NOT NULL CHECK (length(description) BETWEEN 3 AND 300),
  place         text NOT NULL CHECK (length(place) BETWEEN 2 AND 120),
  found_at      timestamptz NOT NULL DEFAULT now(),
  registered_by text NOT NULL,
  status        text NOT NULL DEFAULT 'guardado' CHECK (status IN ('guardado','devolvido','descartado')),
  handed_to     text CHECK (handed_to IS NULL OR length(handed_to) BETWEEN 3 AND 120),
  closed_by     text,
  closed_at     timestamptz,
  closing_note  text CHECK (closing_note IS NULL OR length(closing_note) <= 300),
  CHECK ((status = 'guardado' AND closed_at IS NULL AND handed_to IS NULL) OR
         (status = 'devolvido' AND closed_at IS NOT NULL AND closed_by IS NOT NULL AND handed_to IS NOT NULL) OR
         (status = 'descartado' AND closed_at IS NOT NULL AND closed_by IS NOT NULL AND length(closing_note) >= 5))
);
CREATE INDEX IF NOT EXISTS lost_found_guardados_ix ON lost_found (tenant_id, found_at) WHERE status = 'guardado';

CREATE TABLE IF NOT EXISTS key_catalog (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  label       text NOT NULL CHECK (length(label) BETWEEN 2 AND 80),
  sector      text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  active      boolean NOT NULL DEFAULT true,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS key_loans (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  key_id         uuid NOT NULL REFERENCES key_catalog(id),
  holder         text NOT NULL CHECK (length(holder) BETWEEN 3 AND 120),
  taken_at       timestamptz NOT NULL DEFAULT now(),
  taken_reg_by   text NOT NULL,
  returned_at    timestamptz,
  returned_reg_by text,
  CHECK ((returned_at IS NULL) = (returned_reg_by IS NULL) AND (returned_at IS NULL OR returned_at >= taken_at))
);
CREATE UNIQUE INDEX IF NOT EXISTS key_loans_uma_aberta_ux ON key_loans (key_id) WHERE returned_at IS NULL;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sector_checklists','checklist_runs','occurrence_log','lost_found','key_catalog','key_loans'] LOOP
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
