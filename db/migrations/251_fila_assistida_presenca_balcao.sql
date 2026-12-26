-- 251: senha pelo WhatsApp, chamada assistida, volta à sala, desistências (fila), presença dos médicos
--      e atendimentos de balcão (ADR-598 a 604)

-- senha pelo WhatsApp (ADR-598): ligado pelo admin nas regras da fila
ALTER TABLE queue_rules ADD COLUMN IF NOT EXISTS whatsapp_ticket boolean NOT NULL DEFAULT false;

-- chamada assistida (ADR-599), volta à sala (ADR-600) e desistência (ADR-603)
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS assisted_need text,
  ADD COLUMN IF NOT EXISTS assisted_note text,
  ADD COLUMN IF NOT EXISTS returned_at timestamptz,
  ADD COLUMN IF NOT EXISTS return_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS return_reason text,
  ADD COLUMN IF NOT EXISTS gave_up boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS give_up_reason text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'queue_tickets_assisted_ck') THEN
    ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_assisted_ck CHECK (
      (assisted_need IS NULL OR assisted_need IN ('visual','auditiva','mobilidade','cognitiva','outro'))
      AND (assisted_note IS NULL OR length(btrim(assisted_note)) BETWEEN 2 AND 200)
      AND (assisted_need IS NOT NULL OR assisted_note IS NULL)
      AND (assisted_need <> 'outro' OR assisted_note IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'queue_tickets_return_ck') THEN
    ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_return_ck CHECK (
      return_count >= 0 AND (return_count = 0) = (returned_at IS NULL)
      AND (return_reason IS NULL OR length(btrim(return_reason)) BETWEEN 3 AND 200));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'queue_tickets_give_up_ck') THEN
    ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_give_up_ck CHECK (
      (give_up_reason IS NULL OR give_up_reason IN ('demora','mal_estar','compromisso','outro_servico','sem_motivo','outro'))
      AND gave_up = (give_up_reason IS NOT NULL)
      AND (NOT gave_up OR status = 'cancelado'));
  END IF;
END $$;

-- presença dos médicos (ADR-602): chegada e saída no dia
CREATE TABLE IF NOT EXISTS professional_presence (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  professional_id  uuid NOT NULL,
  day              date NOT NULL,
  arrived_at       timestamptz NOT NULL DEFAULT now(),
  arrived_by       text NOT NULL,
  left_at          timestamptz,
  left_by          text,
  note             text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 2 AND 200),
  CHECK ((left_at IS NULL) = (left_by IS NULL)),
  CHECK (left_at IS NULL OR left_at >= arrived_at),
  UNIQUE (tenant_id, professional_id, day),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals (tenant_id, id)
);

-- atendimentos de balcão (ADR-604)
CREATE TABLE IF NOT EXISTS counter_services (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  kind        text NOT NULL CHECK (kind IN ('informacao','entrega_documento','recebimento_documento','convenio','financeiro','agendamento','outro')),
  note        text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 2 AND 200),
  patient_id  uuid,
  desk_id     uuid,
  served_by   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'outro' OR note IS NOT NULL),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id),
  FOREIGN KEY (tenant_id, desk_id) REFERENCES reception_desks (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS counter_services_idx ON counter_services (tenant_id, created_at DESC);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['professional_presence','counter_services'] LOOP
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
