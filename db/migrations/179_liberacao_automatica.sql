-- =====================================================================================
-- 179 · Liberação automática de vagas não confirmadas (ADR-194)
-- Regra do hospital: o agendamento que continua 'agendado' (não confirmado) até N horas antes é cancelado sozinho e
-- a vaga volta para a agenda e para a fila de espera. Com aviso_horas > 0, o paciente recebe antes o evento
-- appointment.release_warning (dedupe em notification_log, kind 'release_warn') e só quem foi avisado é liberado.
-- O pg_cron (enqueue_auto_release) só marca as vagas vencidas em auto_release_marks; o cancelamento completo (estoque,
-- leitos, fila de espera, webhook) é feito pelo app na próxima busca de horários ou no painel. Uma regra ativa por
-- hospital; só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS auto_release_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  hours_before       integer NOT NULL CHECK (hours_before BETWEEN 1 AND 72),
  warn_hours         integer NOT NULL DEFAULT 0 CHECK (warn_hours BETWEEN 0 AND 48),
  types              text[] NOT NULL DEFAULT ARRAY['consulta','exame'] CHECK (types <@ ARRAY['consulta','exame'] AND cardinality(types) >= 1),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS auto_release_rules_ativa_uq ON auto_release_rules (tenant_id) WHERE active;

CREATE OR REPLACE FUNCTION auto_release_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra de liberação automática não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS auto_release_rules_guarda ON auto_release_rules;
CREATE TRIGGER auto_release_rules_guarda BEFORE UPDATE ON auto_release_rules FOR EACH ROW EXECUTE FUNCTION auto_release_rules_guarda();

CREATE TABLE IF NOT EXISTS auto_release_marks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  rule_id            uuid NOT NULL,
  marked_at          timestamptz NOT NULL DEFAULT now(),
  processed_at       timestamptz,
  result             text CHECK (result IN ('liberado','ignorado')),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, rule_id) REFERENCES auto_release_rules(tenant_id, id),
  CHECK ((processed_at IS NULL) = (result IS NULL))
);
CREATE INDEX IF NOT EXISTS auto_release_marks_pendentes_idx ON auto_release_marks (tenant_id) WHERE processed_at IS NULL;

CREATE OR REPLACE FUNCTION auto_release_marks_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.processed_at IS NOT NULL OR (to_jsonb(NEW) - ARRAY['processed_at','result']) <> (to_jsonb(OLD) - ARRAY['processed_at','result']) THEN
    RAISE EXCEPTION 'marca de liberação já processada ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS auto_release_marks_guarda ON auto_release_marks;
CREATE TRIGGER auto_release_marks_guarda BEFORE UPDATE ON auto_release_marks FOR EACH ROW EXECUTE FUNCTION auto_release_marks_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['auto_release_rules', 'auto_release_marks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON auto_release_rules, auto_release_marks TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['auto_release_rules', 'auto_release_marks'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

GRANT SELECT ON auto_release_rules TO ligasystem_worker;
GRANT SELECT, INSERT ON auto_release_marks TO ligasystem_worker;

CREATE OR REPLACE FUNCTION enqueue_auto_release(p_agora timestamptz DEFAULT now()) RETURNS int
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t record; a record; n int := 0; payload jsonb; texto text; prazo timestamptz;
BEGIN
  FOR t IN SELECT tn.id, tn.name, tn.timezone, coalesce((tn.licenses->>'whatsapp')::boolean, false) AS wa,
                  r.id AS rule_id, r.hours_before, r.warn_hours, r.types
             FROM tenants tn JOIN auto_release_rules r ON r.tenant_id = tn.id AND r.active
            WHERE tn.active LOOP
    -- 1. aviso: dentro da janela [início - horas - aviso, início - horas), marcado antes dela
    IF t.warn_hours > 0 AND t.wa THEN
      FOR a IN
        WITH due AS (
          INSERT INTO notification_log (tenant_id, appointment_id, kind)
          SELECT t.id, ap.id, 'release_warn' FROM appointments ap JOIN patients p ON p.id = ap.patient_id
           WHERE ap.tenant_id = t.id AND ap.status = 'agendado' AND ap.type::text = ANY(t.types)
             AND ap.start_at - make_interval(hours => t.hours_before + t.warn_hours) <= p_agora
             AND ap.start_at - make_interval(hours => t.hours_before) > p_agora
             AND ap.created_at < ap.start_at - make_interval(hours => t.hours_before + t.warn_hours)
             AND p.phone_whatsapp IS NOT NULL
          ON CONFLICT DO NOTHING RETURNING appointment_id)
        SELECT ap.id, ap.protocol, ap.type, ap.start_at, p.name, p.phone_whatsapp, p.medical_record, pr.name AS proc, prof.name AS prof
          FROM due JOIN appointments ap ON ap.id = due.appointment_id JOIN patients p ON p.id = ap.patient_id
          JOIN procedures pr ON pr.id = ap.procedure_id LEFT JOIN professionals prof ON prof.id = ap.professional_id
      LOOP
        prazo := a.start_at - make_interval(hours => t.hours_before);
        texto := '⚠️ *Confirme sua presença — ' || t.name || '*' || E'\n' || 'Olá, ' || split_part(a.name, ' ', 1) || '! Seu agendamento de '
                 || a.proc || CASE WHEN a.prof IS NULL THEN '' ELSE ' com ' || a.prof END || ' em '
                 || to_char(a.start_at AT TIME ZONE t.timezone, 'DD/MM "às" HH24:MI') || ' ainda não foi confirmado.' || E'\n\n'
                 || 'Responda *1* para confirmar até ' || to_char(prazo AT TIME ZONE t.timezone, 'DD/MM "às" HH24:MI')
                 || '. Sem confirmação, a vaga será liberada para outro paciente.';
        payload := jsonb_build_object(
          'id', a.id, 'protocolo', a.protocol, 'tipo', a.type, 'liberacao_em', prazo,
          'liberacao_local', to_char(prazo AT TIME ZONE t.timezone, 'DD/MM/YYYY HH24:MI'),
          'paciente', jsonb_build_object('nome', a.name, 'telefone', a.phone_whatsapp, 'prontuario', a.medical_record),
          'procedimento', a.proc, 'profissional', a.prof, 'inicio', a.start_at,
          'inicio_local', to_char(a.start_at AT TIME ZONE t.timezone, 'DD/MM/YYYY HH24:MI'),
          'mensagem_whatsapp', texto, 'acao_sugerida', '1: PATCH /api/v1/appointments/{id}/confirm');
        INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
        SELECT t.id, s.id, 'appointment.release_warning', payload FROM webhook_subscriptions s
         WHERE s.tenant_id = t.id AND s.active AND ('appointment.release_warning' = ANY(s.events) OR '*' = ANY(s.events));
        n := n + 1;
      END LOOP;
    END IF;
    -- 2. marca: venceu o prazo, ainda não começou, marcado antes do prazo e (se há aviso) avisado
    WITH m AS (
      INSERT INTO auto_release_marks (tenant_id, appointment_id, rule_id)
      SELECT t.id, ap.id, t.rule_id FROM appointments ap
       WHERE ap.tenant_id = t.id AND ap.status = 'agendado' AND ap.type::text = ANY(t.types)
         AND ap.start_at - make_interval(hours => t.hours_before) <= p_agora AND ap.start_at > p_agora
         AND ap.created_at < ap.start_at - make_interval(hours => t.hours_before)
         AND (t.warn_hours = 0 OR EXISTS (SELECT 1 FROM notification_log nl
                                           WHERE nl.tenant_id = t.id AND nl.appointment_id = ap.id AND nl.kind = 'release_warn'))
      ON CONFLICT DO NOTHING RETURNING 1)
    SELECT n + count(*) INTO n FROM m;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION enqueue_auto_release(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_auto_release(timestamptz) TO ligasystem_worker;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION enqueue_auto_release(timestamptz) FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- no Supabase o worker é o pg_cron; localmente, src/worker.ts
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('ligasystem-liberacao-automatica', '*/10 * * * *', 'SELECT public.enqueue_auto_release()');
  END IF;
END $$;
