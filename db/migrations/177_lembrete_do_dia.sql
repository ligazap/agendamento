-- =====================================================================================
-- 177 · Lembrete do dia (ADR-192)
-- Algumas horas antes do atendimento, novo aviso pelo WhatsApp (appointment.same_day_reminder) só para quem ainda
-- não confirmou. A recepção vê quem não respondeu e pode liberar a vaga para encaixe. Uma regra ativa por hospital;
-- só é desativada. O envio é deduplicado em notification_log (kind 'same_day').
-- =====================================================================================
CREATE TABLE IF NOT EXISTS same_day_reminder_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  hours_before       integer NOT NULL CHECK (hours_before BETWEEN 1 AND 12),
  types              text[] NOT NULL DEFAULT ARRAY['consulta','exame'] CHECK (types <@ ARRAY['consulta','exame','cirurgia','medicacao'] AND cardinality(types) >= 1),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS same_day_reminder_rules_ativa_uq ON same_day_reminder_rules (tenant_id) WHERE active;

CREATE OR REPLACE FUNCTION same_day_reminder_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra do lembrete do dia não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS same_day_reminder_rules_guarda ON same_day_reminder_rules;
CREATE TRIGGER same_day_reminder_rules_guarda BEFORE UPDATE ON same_day_reminder_rules FOR EACH ROW EXECUTE FUNCTION same_day_reminder_rules_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['same_day_reminder_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON same_day_reminder_rules TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON same_day_reminder_rules FROM %I', r);
    END IF;
  END LOOP;
END $$;
GRANT SELECT ON same_day_reminder_rules TO ligasystem_worker;   -- envio (worker local; no Supabase, o pg_cron)

-- Envio: só 'agendado' (não confirmado), começando nas próximas N horas, no mesmo dia local, marcado antes da janela.
CREATE OR REPLACE FUNCTION enqueue_same_day_reminders(p_agora timestamptz DEFAULT now()) RETURNS int
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t record; a record; n int := 0; payload jsonb; texto text;
BEGIN
  FOR t IN SELECT tn.id, tn.name, tn.timezone, r.hours_before, r.types FROM tenants tn
             JOIN same_day_reminder_rules r ON r.tenant_id = tn.id AND r.active
            WHERE tn.active AND (tn.licenses->>'whatsapp')::boolean LOOP
    FOR a IN
      WITH due AS (
        INSERT INTO notification_log (tenant_id, appointment_id, kind)
        SELECT t.id, ap.id, 'same_day' FROM appointments ap JOIN patients p ON p.id = ap.patient_id
         WHERE ap.tenant_id = t.id AND ap.status = 'agendado' AND ap.type::text = ANY(t.types)
           AND ap.start_at > p_agora AND ap.start_at <= p_agora + make_interval(hours => t.hours_before)
           AND (ap.start_at AT TIME ZONE t.timezone)::date = (p_agora AT TIME ZONE t.timezone)::date
           AND ap.created_at < ap.start_at - make_interval(hours => t.hours_before)
           AND p.phone_whatsapp IS NOT NULL
        ON CONFLICT DO NOTHING RETURNING appointment_id)
      SELECT ap.id, ap.protocol, ap.type, ap.start_at, p.name, p.phone_whatsapp, p.medical_record, pr.name AS proc,
             rm.name AS room, prof.name AS prof
        FROM due JOIN appointments ap ON ap.id = due.appointment_id
        JOIN patients p ON p.id = ap.patient_id JOIN procedures pr ON pr.id = ap.procedure_id
        JOIN rooms rm ON rm.id = ap.room_id LEFT JOIN professionals prof ON prof.id = ap.professional_id
    LOOP
      texto := '⏰ *Hoje — ' || t.name || '*' || E'\n' || 'Olá, ' || split_part(a.name, ' ', 1) || '! Você tem ' || a.proc
               || CASE WHEN a.prof IS NULL THEN '' ELSE ' com ' || a.prof END
               || ' hoje às ' || to_char(a.start_at AT TIME ZONE t.timezone, 'HH24:MI') || ' (' || a.room || ').' || E'\n\n'
               || 'Responda *1* para confirmar ou *2* se não puder vir: assim a vaga vai para outro paciente.';
      payload := jsonb_build_object(
        'id', a.id, 'protocolo', a.protocol, 'tipo', a.type, 'antecedencia_horas', t.hours_before,
        'paciente', jsonb_build_object('nome', a.name, 'telefone', a.phone_whatsapp, 'prontuario', a.medical_record),
        'procedimento', a.proc, 'profissional', a.prof, 'inicio', a.start_at,
        'inicio_local', to_char(a.start_at AT TIME ZONE t.timezone, 'DD/MM/YYYY HH24:MI'), 'local', a.room,
        'mensagem_whatsapp', texto,
        'acao_sugerida', '1: PATCH /api/v1/appointments/{id}/confirm; 2: PATCH /api/v1/appointments/{id}/cancel');
      INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
      SELECT t.id, s.id, 'appointment.same_day_reminder', payload FROM webhook_subscriptions s
       WHERE s.tenant_id = t.id AND s.active AND ('appointment.same_day_reminder' = ANY(s.events) OR '*' = ANY(s.events));
      n := n + 1;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION enqueue_same_day_reminders(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_same_day_reminders(timestamptz) TO ligasystem_worker;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON same_day_reminder_rules FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION enqueue_same_day_reminders(timestamptz) FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- no Supabase o worker é o pg_cron; localmente, src/worker.ts
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('ligasystem-lembrete-dia', '*/10 * * * *', 'SELECT public.enqueue_same_day_reminders()');
  END IF;
END $$;
