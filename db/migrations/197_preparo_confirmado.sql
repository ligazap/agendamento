-- =====================================================================================
-- 197 · Preparo confirmado (ADR-214)
-- Regra por preparo (jejum, suspensão de remédio, contraste): na véspera, às 18:23 de Brasília, o pg_cron pergunta ao
-- paciente se fez o preparo (appointment.prep_check). A resposta (confirmado, não fez, dúvida) vem pelo bot, pelo portal
-- ou pela recepção. Com a regra que bloqueia, o check-in exige o preparo confirmado (a recepção pode confirmar na chegada).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS prep_confirmation_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  preparo_id         uuid NOT NULL REFERENCES preparos(id),
  block_checkin      boolean NOT NULL DEFAULT true,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS prep_confirmation_rules_ativa_uq ON prep_confirmation_rules (tenant_id, preparo_id) WHERE active;

CREATE TABLE IF NOT EXISTS prep_confirmations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  answer             text NOT NULL CHECK (answer IN ('confirmado', 'nao_fez', 'duvida')),
  channel            text NOT NULL CHECK (channel IN ('bot', 'portal', 'recepcao')),
  note               text CHECK (note IS NULL OR length(note) <= 300),
  answered_by        text NOT NULL,
  answered_at        timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS prep_reminders (
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  sent_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);

CREATE OR REPLACE FUNCTION prep_confirmation_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['active','deactivated_at','deactivated_by']) <> (to_jsonb(OLD) - ARRAY['active','deactivated_at','deactivated_by'])
     OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'regra de preparo só pode ser desativada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prep_confirmation_rules_guarda ON prep_confirmation_rules;
CREATE TRIGGER prep_confirmation_rules_guarda BEFORE UPDATE ON prep_confirmation_rules FOR EACH ROW EXECUTE FUNCTION prep_confirmation_rules_guarda();

CREATE OR REPLACE FUNCTION prep_confirmations_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.appointment_id <> OLD.appointment_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'confirmação de preparo: campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prep_confirmations_guarda ON prep_confirmations;
CREATE TRIGGER prep_confirmations_guarda BEFORE UPDATE ON prep_confirmations FOR EACH ROW EXECUTE FUNCTION prep_confirmations_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['prep_confirmation_rules', 'prep_confirmations', 'prep_reminders'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON prep_confirmation_rules, prep_confirmations, prep_reminders TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['prep_confirmation_rules', 'prep_confirmations', 'prep_reminders'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- Pergunta na véspera: uma por agendamento com regra ativa no preparo do procedimento, ainda sem resposta.
CREATE OR REPLACE FUNCTION enqueue_prep_reminders(p_agora timestamptz DEFAULT now()) RETURNS int
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE a record; n int := 0; texto text;
BEGIN
  FOR a IN
    SELECT ap.id, ap.tenant_id, ap.protocol, ap.start_at, t.name AS hospital, t.timezone AS tz, p.name, p.phone_whatsapp, p.medical_record,
           pr.name AS proc, pp.title AS preparo, pp.fasting_hours
      FROM appointments ap JOIN tenants t ON t.id = ap.tenant_id JOIN patients p ON p.id = ap.patient_id
      JOIN procedures pr ON pr.id = ap.procedure_id JOIN preparos pp ON pp.id = pr.preparo_id
      JOIN prep_confirmation_rules r ON r.tenant_id = ap.tenant_id AND r.preparo_id = pp.id AND r.active
     WHERE ap.status IN ('agendado', 'confirmado') AND t.active
       AND (ap.start_at AT TIME ZONE t.timezone)::date = (p_agora AT TIME ZONE t.timezone)::date + 1
       AND NOT EXISTS (SELECT 1 FROM prep_reminders x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id)
       AND NOT EXISTS (SELECT 1 FROM prep_confirmations c WHERE c.appointment_id = ap.id AND c.answer = 'confirmado')
     ORDER BY ap.start_at LIMIT 1000
  LOOP
    INSERT INTO prep_reminders (tenant_id, appointment_id) VALUES (a.tenant_id, a.id) ON CONFLICT DO NOTHING;
    texto := '🧾 *Preparo do exame — ' || a.hospital || '*' || E'\n' || 'Olá, ' || split_part(a.name, ' ', 1) || '! Amanhã, '
             || to_char(a.start_at AT TIME ZONE a.tz, 'DD/MM "às" HH24:MI') || ', você tem ' || a.proc || ' (' || a.preparo || ').'
             || CASE WHEN a.fasting_hours IS NOT NULL THEN ' Lembre do jejum de ' || a.fasting_hours || ' h.' ELSE '' END
             || ' Responda: *1* vou fazer / fiz o preparo, *2* não vou conseguir fazer, *3* tenho dúvida.';
    INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
    SELECT a.tenant_id, s.id, 'appointment.prep_check', jsonb_build_object(
      'id', a.id, 'protocolo', a.protocol, 'inicio', a.start_at, 'inicio_local', to_char(a.start_at AT TIME ZONE a.tz, 'DD/MM/YYYY HH24:MI'),
      'procedimento', a.proc, 'preparo', a.preparo,
      'paciente', jsonb_build_object('nome', a.name, 'telefone', a.phone_whatsapp, 'prontuario', a.medical_record),
      'mensagem_whatsapp', texto,
      'respostas', jsonb_build_object('1', 'confirmado', '2', 'nao_fez', '3', 'duvida'),
      'acao_sugerida', 'Registrar a resposta: POST /api/v1/appointments/{id}/prep (com o telefone do paciente)')
      FROM webhook_subscriptions s
     WHERE s.tenant_id = a.tenant_id AND s.active AND ('appointment.prep_check' = ANY(s.events) OR '*' = ANY(s.events));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION enqueue_prep_reminders(timestamptz) FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION enqueue_prep_reminders(timestamptz) FROM %I', r);
    END IF;
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION enqueue_prep_reminders(timestamptz) TO ligasystem_worker;
GRANT SELECT ON prep_confirmation_rules, prep_confirmations, preparos TO ligasystem_worker;
GRANT SELECT, INSERT ON prep_reminders TO ligasystem_worker;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('ligasystem-preparo', '23 21 * * *', 'SELECT public.enqueue_prep_reminders()');
  END IF;
END $$;
