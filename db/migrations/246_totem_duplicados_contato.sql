-- =====================================================================================
-- 246 · Recepção: totem de autoatendimento, varredura de duplicados, preferências de contato e mensagens do
--       paciente (ADR-546, 549, 551 a 553, 555)
--  - checkin_kiosks: o totem da recepção abre /totem/<token> sem login; o paciente se identifica (CPF ou prontuário e
--    nascimento) e recebe a senha do agendamento de hoje. queue_tickets.checkin_channel ganha 'totem'.
--  - patient_duplicate_dismissals: o par que o admin conferiu e não é duplicado sai da varredura.
--  - patient_contact_prefs: canal preferido, melhor horário e "não quero lembretes" (os consentimentos da LGPD continuam
--    em patient_consents).
--  - webhook_outbox.patient_id: preenchido pelo gatilho a partir do payload, para a aba Comunicações da ficha.
--  - O gatilho outbox_contato_paciente descarta o lembrete de quem pediu para não receber e registra em
--    patient_message_suppressions (vale também para os lembretes do pg_cron).
--  - patient_messages: mensagens que a recepção manda à mão pelo WhatsApp (carteirinha a vencer, aniversário).
--  Só ligasystem_app (e o worker onde precisa); sem DELETE.
-- =====================================================================================
DO $$ BEGIN
  ALTER TABLE queue_tickets DROP CONSTRAINT IF EXISTS queue_tickets_checkin_channel_chk;
  ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_checkin_channel_chk CHECK (checkin_channel IN ('recepcao','portal','totem'));
END $$;

CREATE TABLE IF NOT EXISTS checkin_kiosks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  token_hash   text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  uses         integer NOT NULL DEFAULT 0,
  revoked_by   text,
  revoked_at   timestamptz,
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS checkin_kiosks_token_ux ON checkin_kiosks (token_hash);

CREATE TABLE IF NOT EXISTS patient_duplicate_dismissals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  patient_a    uuid NOT NULL,
  patient_b    uuid NOT NULL,
  reason       text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (patient_a < patient_b),
  FOREIGN KEY (tenant_id, patient_a) REFERENCES patients_data (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_b) REFERENCES patients_data (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_duplicate_dismissals_ux ON patient_duplicate_dismissals (tenant_id, patient_a, patient_b);

CREATE TABLE IF NOT EXISTS patient_contact_prefs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  patient_id     uuid NOT NULL,
  channel        text NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp','ligacao','email')),
  best_time      text CHECK (best_time IS NULL OR length(btrim(best_time)) BETWEEN 2 AND 80),
  no_reminders   boolean NOT NULL DEFAULT false,
  note           text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 2 AND 300),
  updated_by     text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_contact_prefs_ux ON patient_contact_prefs (tenant_id, patient_id);

CREATE TABLE IF NOT EXISTS patient_message_suppressions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  patient_id   uuid NOT NULL,
  event_type   text NOT NULL,
  reason       text NOT NULL CHECK (reason IN ('sem_lembretes')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS patient_message_suppressions_pac_idx ON patient_message_suppressions (tenant_id, patient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS patient_messages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  patient_id   uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('carteirinha','aniversario','outro')),
  channel      text NOT NULL DEFAULT 'whatsapp_manual' CHECK (channel IN ('whatsapp_manual','ligacao')),
  body         text NOT NULL CHECK (length(btrim(body)) BETWEEN 2 AND 1000),
  sent_by      text NOT NULL,
  sent_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS patient_messages_pac_idx ON patient_messages (tenant_id, patient_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS patient_messages_kind_idx ON patient_messages (tenant_id, kind, sent_at DESC);

ALTER TABLE webhook_outbox ADD COLUMN IF NOT EXISTS patient_id uuid;
CREATE INDEX IF NOT EXISTS webhook_outbox_patient_idx ON webhook_outbox (tenant_id, patient_id, created_at DESC) WHERE patient_id IS NOT NULL;

-- Paciente do evento (payload.paciente.id, paciente_id ou patient_id) e o filtro de lembretes (ADR-552).
-- SECURITY DEFINER, como o gatilho da janela de envio: vale para o app e para o pg_cron.
CREATE OR REPLACE FUNCTION outbox_contato_paciente() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE pid text;
BEGIN
  pid := coalesce(NEW.payload->'paciente'->>'id', NEW.payload->>'paciente_id', NEW.payload->>'patient_id');
  IF pid IS NULL OR pid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NEW; END IF;
  NEW.patient_id := pid::uuid;
  IF NEW.event_type IN ('appointment.reminder','appointment.same_day_reminder','appointment.companion_reminder','follow_up.due','appointment.aftercare')
     AND EXISTS (SELECT 1 FROM patient_contact_prefs c WHERE c.tenant_id = NEW.tenant_id AND c.patient_id = NEW.patient_id AND c.no_reminders) THEN
    INSERT INTO patient_message_suppressions (tenant_id, patient_id, event_type, reason)
    SELECT NEW.tenant_id, NEW.patient_id, NEW.event_type, 'sem_lembretes'
     WHERE NOT EXISTS (SELECT 1 FROM patient_message_suppressions s WHERE s.tenant_id = NEW.tenant_id AND s.patient_id = NEW.patient_id
                         AND s.event_type = NEW.event_type AND s.created_at > now() - interval '1 minute');
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION outbox_contato_paciente() FROM PUBLIC;
DROP TRIGGER IF EXISTS outbox_contato_paciente ON webhook_outbox;
CREATE TRIGGER outbox_contato_paciente BEFORE INSERT ON webhook_outbox FOR EACH ROW EXECUTE FUNCTION outbox_contato_paciente();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['checkin_kiosks','patient_duplicate_dismissals','patient_contact_prefs','patient_message_suppressions','patient_messages'] LOOP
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

-- totem: a página pública só acha o registro pelo hash do token
CREATE OR REPLACE FUNCTION checkin_kiosk_lookup(p_token_hash text)
RETURNS TABLE (kiosk_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT k.id, k.tenant_id FROM checkin_kiosks k JOIN tenants t ON t.id = k.tenant_id AND t.active
   WHERE k.token_hash = p_token_hash AND k.revoked_at IS NULL
$$;
REVOKE ALL ON FUNCTION checkin_kiosk_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION checkin_kiosk_lookup(text) TO ligasystem_app;

-- No Supabase, função nova em public ganha EXECUTE para anon/authenticated por privilégio padrão: tira
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['checkin_kiosk_lookup(text)', 'outbox_contato_paciente()'] LOOP
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
    END LOOP;
  END LOOP;
END $$;
