-- =====================================================================================
-- 250 · Fila, guichê e caixa (ADR-586 a 593)
--  - queue_tickets: encerramento do dia (ADR-586), ausente automático (ADR-587), código da senha no celular (ADR-588)
--    e chamada para o caixa (ADR-592).
--  - queue_ticket_lookup: do código do celular à senha e ao hospital, sem login (SECURITY DEFINER, só ligasystem_app).
--  - queue_rules: limite de chamadas antes do ausente automático (ADR-587).
--  - call_panels.show_wait: espera estimada na TV (ADR-589).
--  - queue_day_closures: encerramento da fila do dia (ADR-586).
--  - reception_desk_pauses: pausa do guichê (ADR-590).
--  - room_messages: recado ao consultório (ADR-591).
--  - reception_desk_shifts e reception_desk_settings.min_desks: escala dos guichês (ADR-593).
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS public_code text,
  ADD COLUMN IF NOT EXISTS auto_absent boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS day_closed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cashier_register_id uuid,
  ADD COLUMN IF NOT EXISTS cashier_called_at timestamptz,
  ADD COLUMN IF NOT EXISTS cashier_call_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cashier_called_by text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'queue_tickets_cashier_fk') THEN
    ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_cashier_fk FOREIGN KEY (tenant_id, cashier_register_id) REFERENCES cash_registers (tenant_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'queue_tickets_public_code_ck') THEN
    ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_public_code_ck CHECK (public_code IS NULL OR public_code ~ '^[A-Za-z0-9]{16}$');
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS queue_tickets_public_code_ux ON queue_tickets (public_code) WHERE public_code IS NOT NULL;

-- o celular abre a senha pelo código impresso no QR, sem login: só a senha de hoje ou de ontem, de hospital ativo
CREATE OR REPLACE FUNCTION queue_ticket_lookup(p_code text)
RETURNS TABLE (ticket_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT q.id, q.tenant_id FROM queue_tickets q JOIN tenants t ON t.id = q.tenant_id AND t.active
   WHERE q.public_code = p_code AND q.day >= current_date - 1
$$;
REVOKE ALL ON FUNCTION queue_ticket_lookup(text) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION queue_ticket_lookup(text) FROM %I', r); END IF;
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION queue_ticket_lookup(text) TO ligasystem_app;

CREATE TABLE IF NOT EXISTS queue_rules (
  tenant_id         uuid PRIMARY KEY REFERENCES tenants(id),
  auto_absent_calls smallint CHECK (auto_absent_calls IS NULL OR auto_absent_calls BETWEEN 2 AND 10),
  updated_by        text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE call_panels ADD COLUMN IF NOT EXISTS show_wait boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS queue_day_closures (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  day        date NOT NULL,
  reason     text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 200),
  counts     jsonb NOT NULL CHECK (jsonb_typeof(counts) = 'object'),
  closed_by  text NOT NULL,
  closed_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, day)
);

CREATE TABLE IF NOT EXISTS reception_desk_pauses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  desk_id     uuid NOT NULL,
  reason      text NOT NULL CHECK (reason IN ('intervalo','almoco','reuniao','suporte','outro')),
  note        text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 2 AND 200),
  started_at  timestamptz NOT NULL DEFAULT now(),
  started_by  text NOT NULL,
  ended_at    timestamptz,
  ended_by    text,
  CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  CHECK (reason <> 'outro' OR note IS NOT NULL),
  FOREIGN KEY (tenant_id, desk_id) REFERENCES reception_desks (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS reception_desk_pauses_aberta_ux ON reception_desk_pauses (tenant_id, desk_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS reception_desk_pauses_idx ON reception_desk_pauses (tenant_id, started_at DESC);

CREATE TABLE IF NOT EXISTS room_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  room_id     uuid NOT NULL,
  ticket_id   uuid,
  text        text NOT NULL CHECK (length(btrim(text)) BETWEEN 2 AND 300),
  urgent      boolean NOT NULL DEFAULT false,
  sent_by     text NOT NULL,
  sent_at     timestamptz NOT NULL DEFAULT now(),
  read_by     text,
  read_at     timestamptz,
  reply       text CHECK (reply IS NULL OR length(btrim(reply)) BETWEEN 1 AND 300),
  replied_by  text,
  replied_at  timestamptz,
  CHECK ((read_by IS NULL) = (read_at IS NULL)),
  CHECK ((reply IS NULL) = (replied_at IS NULL) AND (replied_at IS NULL) = (replied_by IS NULL)),
  CHECK (replied_at IS NULL OR read_at IS NOT NULL),
  FOREIGN KEY (tenant_id, room_id) REFERENCES rooms (tenant_id, id),
  FOREIGN KEY (tenant_id, ticket_id) REFERENCES queue_tickets (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS room_messages_idx ON room_messages (tenant_id, room_id, sent_at DESC);

ALTER TABLE reception_desk_settings ADD COLUMN IF NOT EXISTS min_desks smallint NOT NULL DEFAULT 1 CHECK (min_desks BETWEEN 0 AND 20);
CREATE TABLE IF NOT EXISTS reception_desk_shifts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  desk_id     uuid NOT NULL,
  day         date NOT NULL,
  shift       text NOT NULL CHECK (shift IN ('manha','tarde','noite')),
  person      text NOT NULL CHECK (length(btrim(person)) BETWEEN 2 AND 80),
  active      boolean NOT NULL DEFAULT true,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  removed_by  text,
  removed_at  timestamptz,
  CHECK (active = (removed_at IS NULL) AND (removed_at IS NULL) = (removed_by IS NULL)),
  FOREIGN KEY (tenant_id, desk_id) REFERENCES reception_desks (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS reception_desk_shifts_guiche_ux ON reception_desk_shifts (tenant_id, desk_id, day, shift) WHERE active;
CREATE UNIQUE INDEX IF NOT EXISTS reception_desk_shifts_pessoa_ux ON reception_desk_shifts (tenant_id, day, shift, lower(btrim(person))) WHERE active;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['queue_rules','queue_day_closures','reception_desk_pauses','room_messages','reception_desk_shifts'] LOOP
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
