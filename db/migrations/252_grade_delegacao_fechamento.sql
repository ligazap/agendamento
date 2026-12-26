-- 252: abertura da grade do profissional, secretária por médico e fechamento da agenda do dia (ADR-605, 606 e 609)

-- abertura de grade (ADR-605): os blocos criados juntos (um por dia da semana) formam um grupo, com autoria
ALTER TABLE schedule_templates ADD COLUMN IF NOT EXISTS grid_group uuid,
  ADD COLUMN IF NOT EXISTS created_by text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_by text;
CREATE INDEX IF NOT EXISTS schedule_templates_prof_idx ON schedule_templates (tenant_id, professional_id, weekday) WHERE active;

-- secretária por médico (ADR-606): o admin vincula um usuário da recepção aos médicos cuja grade ele cuida
CREATE TABLE IF NOT EXISTS agenda_delegates (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  user_id          uuid NOT NULL,
  professional_id  uuid NOT NULL,
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  ended_at         timestamptz,
  ended_by         text,
  CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS agenda_delegates_ativo_key ON agenda_delegates (tenant_id, user_id, professional_id) WHERE ended_at IS NULL;

-- fechamento da agenda do dia (ADR-609): um por dia; as faltas marcadas e as mantidas ficam registradas
CREATE TABLE IF NOT EXISTS agenda_closures (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  day           date NOT NULL,
  closed_by     text NOT NULL,
  closed_at     timestamptz NOT NULL DEFAULT now(),
  no_show_ids   uuid[] NOT NULL DEFAULT '{}',
  kept_ids      uuid[] NOT NULL DEFAULT '{}',
  note          text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, day)
);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agenda_delegates','agenda_closures'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
