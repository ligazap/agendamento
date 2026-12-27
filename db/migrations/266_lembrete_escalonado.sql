-- =====================================================================================
-- 266 · Lembrete escalonado configurável (ADR-654)
-- Os lembretes de consulta/exame (appointment.reminder) já são escalonados: enqueue_reminders() envia uma vez
-- por janela de antecedência. As janelas vinham só de tenants.settings.reminder_hours (padrão 48h e 24h), que o
-- app não pode alterar (sem UPDATE em tenants, migration 002). Esta regra por hospital, editável na tela, guarda
-- as horas de antecedência; enqueue_reminders() passa a preferi-la (fallback: settings e, por fim, 24h/48h).
-- Uma regra ativa por hospital; só é desativada. Nada muda no envio além da origem das janelas.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS staggered_reminder_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  hours              integer[] NOT NULL CHECK (cardinality(hours) BETWEEN 1 AND 5 AND array_position(hours, NULL) IS NULL
                       AND 1 <= ALL(hours) AND 720 >= ALL(hours)),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS staggered_reminder_rules_ativa_uq ON staggered_reminder_rules (tenant_id) WHERE active;

CREATE OR REPLACE FUNCTION staggered_reminder_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra do lembrete escalonado não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS staggered_reminder_rules_guarda ON staggered_reminder_rules;
CREATE TRIGGER staggered_reminder_rules_guarda BEFORE UPDATE ON staggered_reminder_rules FOR EACH ROW EXECUTE FUNCTION staggered_reminder_rules_guarda();

ALTER TABLE staggered_reminder_rules ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'staggered_reminder_rules' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON staggered_reminder_rules USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON staggered_reminder_rules TO ligasystem_app;
GRANT SELECT ON staggered_reminder_rules TO ligasystem_worker;   -- leitura das janelas (worker local; no Supabase, o pg_cron)
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON staggered_reminder_rules FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- enqueue_reminders() idêntica à 007, exceto a origem das janelas (hrs): regra ativa → settings → 24h/48h.
CREATE OR REPLACE FUNCTION enqueue_reminders() RETURNS int
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t record; a record; hrs int[]; h int; lower_h int; n int := 0; payload jsonb;
BEGIN
  FOR t IN SELECT id, timezone, settings FROM tenants WHERE active AND (licenses->>'whatsapp')::boolean LOOP
    SELECT (SELECT array_agg(u ORDER BY u) FROM unnest(r.hours) u) INTO hrs
      FROM staggered_reminder_rules r WHERE r.tenant_id = t.id AND r.active;
    IF hrs IS NULL THEN
      SELECT coalesce(array_agg(x::int ORDER BY x::int), ARRAY[24, 48])
        INTO hrs FROM jsonb_array_elements_text(t.settings->'reminder_hours') x;
    END IF;
    FOR i IN 1 .. array_length(hrs, 1) LOOP
      h := hrs[i];
      lower_h := CASE WHEN i = 1 THEN 0 ELSE hrs[i - 1] END;
      FOR a IN
        WITH due AS (
          INSERT INTO notification_log (tenant_id, appointment_id, kind)
          SELECT t.id, ap.id, 'reminder_' || h || 'h' FROM appointments ap
           WHERE ap.tenant_id = t.id AND ap.status IN ('agendado','confirmado')
             AND ap.start_at > now() + make_interval(hours => lower_h)
             AND ap.start_at <= now() + make_interval(hours => h)
             AND ap.created_at < ap.start_at - make_interval(hours => h)
          ON CONFLICT DO NOTHING RETURNING appointment_id)
        SELECT ap.id, ap.protocol, ap.status, ap.type, ap.start_at, p.name, p.phone_whatsapp, pr.name AS proc,
               rm.name AS room, prep.whatsapp_text, prof.name AS prof
          FROM due JOIN appointments ap ON ap.id = due.appointment_id
          JOIN patients p ON p.id = ap.patient_id JOIN procedures pr ON pr.id = ap.procedure_id
          JOIN rooms rm ON rm.id = ap.room_id LEFT JOIN preparos prep ON prep.id = pr.preparo_id
          LEFT JOIN professionals prof ON prof.id = ap.professional_id
      LOOP
        payload := jsonb_build_object(
          'id', a.id, 'protocolo', a.protocol, 'status', a.status, 'tipo', a.type, 'antecedencia_horas', h,
          'paciente', jsonb_build_object('nome', a.name, 'telefone', a.phone_whatsapp),
          'procedimento', a.proc, 'profissional', a.prof, 'inicio', a.start_at,
          'inicio_local', to_char(a.start_at AT TIME ZONE t.timezone, 'DD/MM/YYYY HH24:MI'),
          'local', a.room, 'preparo_texto_whatsapp', a.whatsapp_text,
          'requer_confirmacao', a.status = 'agendado',
          'acao_sugerida', 'Pedir confirmação: PATCH /api/v1/appointments/{id}/confirm');
        IF a.status <> 'agendado' THEN payload := payload - 'acao_sugerida'; END IF;
        INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
        SELECT t.id, s.id, 'appointment.reminder', payload FROM webhook_subscriptions s
         WHERE s.tenant_id = t.id AND s.active AND ('appointment.reminder' = ANY(s.events) OR '*' = ANY(s.events));
        n := n + 1;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION enqueue_reminders() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_reminders() TO ligasystem_worker;
