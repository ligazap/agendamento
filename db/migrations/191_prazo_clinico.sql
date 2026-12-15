-- =====================================================================================
-- 191 · Prazo clínico na lista de espera (ADR-207)
-- A entrada da lista de espera ganha uma data-limite clínica (até quando o paciente precisa ser atendido), com o motivo
-- e a janela de alerta (1 a 60 dias). Quem está dentro da janela (ou com o prazo vencido) passa à frente na oferta da
-- vaga liberada (cascata e aviso), antes da prioridade; entre eles, o prazo mais curto primeiro. Ao entrar na janela, um
-- aviso único para a equipe (waitlist.deadline_near, pg_cron diário). Mudar o prazo é auditado e rearma o aviso.
-- =====================================================================================
ALTER TABLE waitlist ADD COLUMN IF NOT EXISTS clinical_deadline date;
ALTER TABLE waitlist ADD COLUMN IF NOT EXISTS deadline_reason text;
ALTER TABLE waitlist ADD COLUMN IF NOT EXISTS deadline_alert_days integer NOT NULL DEFAULT 7;
ALTER TABLE waitlist ADD COLUMN IF NOT EXISTS deadline_set_by text;
ALTER TABLE waitlist ADD COLUMN IF NOT EXISTS deadline_set_at timestamptz;
ALTER TABLE waitlist ADD COLUMN IF NOT EXISTS deadline_alerted_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'waitlist_prazo_check') THEN
    ALTER TABLE waitlist ADD CONSTRAINT waitlist_prazo_check CHECK (
      deadline_alert_days BETWEEN 1 AND 60
      AND (deadline_reason IS NULL OR length(deadline_reason) BETWEEN 3 AND 300)
      AND (clinical_deadline IS NULL OR (deadline_reason IS NOT NULL AND deadline_set_by IS NOT NULL AND deadline_set_at IS NOT NULL)));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS waitlist_prazo_idx ON waitlist (tenant_id, clinical_deadline) WHERE clinical_deadline IS NOT NULL AND status IN ('aguardando','notificado');

-- A oferta em cascata (ADR-197) passa a olhar o prazo clínico antes da prioridade.
CREATE OR REPLACE FUNCTION waitlist_offer_next(p_origem uuid, p_agora timestamptz DEFAULT now()) RETURNS uuid
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  o record; r record; w record; hold uuid; oferta uuid; pos int; texto text; vence timestamptz;
BEGIN
  SELECT a.*, t.name AS hospital, t.timezone AS tz, pr.name AS proc, pf.name AS prof
    INTO o FROM appointments a JOIN tenants t ON t.id = a.tenant_id JOIN procedures pr ON pr.id = a.procedure_id
    LEFT JOIN professionals pf ON pf.id = a.professional_id WHERE a.id = p_origem;
  IF o IS NULL OR o.status NOT IN ('cancelado', 'reagendado') THEN RETURN NULL; END IF;
  SELECT * INTO r FROM waitlist_cascade_rules WHERE tenant_id = o.tenant_id AND active;
  IF r IS NULL OR o.start_at <= p_agora + make_interval(mins => r.min_lead_minutes + r.offer_minutes) THEN RETURN NULL; END IF;
  -- a vaga ainda está livre (agendamento ou outra reserva)?
  IF cardinality(slot_conflicts(o.type, o.professional_id, o.room_id, o.equipment_id, o.chair_id, o.start_at, o.end_at, NULL, false, NULL)) > 0
     OR EXISTS (SELECT 1 FROM slot_holds h WHERE h.tenant_id = o.tenant_id AND h.status = 'ativa' AND h.expires_at > p_agora
                   AND tstzrange(h.start_at, h.end_at) && tstzrange(o.start_at, o.end_at)
                   AND (h.professional_id = o.professional_id OR h.room_id = o.room_id)) THEN
    RETURN NULL;
  END IF;
  SELECT count(*) + 1 INTO pos FROM waitlist_offers WHERE tenant_id = o.tenant_id AND origin_appointment_id = p_origem;
  IF pos > 100 THEN RETURN NULL; END IF;
  FOR w IN
    SELECT wl.id, wl.patient_id, wl.clinical_deadline, p.name, p.phone_whatsapp, p.medical_record FROM waitlist wl JOIN patients p ON p.id = wl.patient_id
     WHERE wl.tenant_id = o.tenant_id AND wl.status = 'aguardando' AND wl.type = o.type
       AND (wl.procedure_id = o.procedure_id OR (wl.procedure_id IS NULL AND wl.specialty_id IS NOT DISTINCT FROM o.specialty_id))
       AND (wl.professional_id IS NULL OR wl.professional_id = o.professional_id)
       AND (wl.desired_until IS NULL OR wl.desired_until >= (o.start_at AT TIME ZONE o.tz)::date)
       AND wl.patient_id <> o.patient_id
       AND NOT EXISTS (SELECT 1 FROM waitlist_offers x WHERE x.origin_appointment_id = p_origem AND x.waitlist_id = wl.id)
     ORDER BY CASE WHEN wl.clinical_deadline IS NOT NULL
                    AND wl.clinical_deadline <= (p_agora AT TIME ZONE o.tz)::date + wl.deadline_alert_days THEN 0 ELSE 1 END,
              CASE wl.priority WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 ELSE 2 END, wl.clinical_deadline NULLS LAST, wl.created_at
     FOR UPDATE OF wl SKIP LOCKED
  LOOP
    CONTINUE WHEN cardinality(slot_conflicts(o.type, o.professional_id, o.room_id, o.equipment_id, o.chair_id, o.start_at, o.end_at, w.patient_id, false, NULL)) > 0;
    vence := greatest(p_agora, now()) + make_interval(mins => r.offer_minutes);
    INSERT INTO slot_holds (tenant_id, procedure_id, appointment_type, professional_id, room_id, equipment_id, chair_id, start_at, end_at,
                            patient_id, note, source, expires_at, created_by)
    VALUES (o.tenant_id, o.procedure_id, o.type::text, o.professional_id, o.room_id, o.equipment_id, o.chair_id, o.start_at, o.end_at,
            w.patient_id, 'Oferta da lista de espera', 'lista_espera', vence, 'Oferta em cascata')
    RETURNING id INTO hold;
    INSERT INTO waitlist_offers (tenant_id, origin_appointment_id, waitlist_id, patient_id, hold_id, position, expires_at, offered_at)
    VALUES (o.tenant_id, p_origem, w.id, w.patient_id, hold, pos, vence, greatest(p_agora, now())) RETURNING id INTO oferta;
    UPDATE waitlist SET status = 'notificado', notified_at = now() WHERE id = w.id;
    texto := '📅 *Vaga para você — ' || o.hospital || '*' || E'\n' || 'Olá, ' || split_part(w.name, ' ', 1) || '! Abriu uma vaga de ' || o.proc
             || CASE WHEN o.prof IS NULL THEN '' ELSE ' com ' || o.prof END || ' em '
             || to_char(o.start_at AT TIME ZONE o.tz, 'DD/MM "às" HH24:MI') || '.' || E'\n\n'
             || 'Responda *1* para ficar com ela ou *2* para recusar, até ' || to_char(vence AT TIME ZONE o.tz, 'DD/MM "às" HH24:MI')
             || '. Depois disso, a vaga vai para o próximo da fila.';
    INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
    SELECT o.tenant_id, s.id, 'waitlist.slot_offered', jsonb_build_object(
      'oferta_id', oferta, 'waitlist_id', w.id, 'posicao', pos, 'responder_ate', vence, 'prazo_clinico', w.clinical_deadline,
      'responder_ate_local', to_char(vence AT TIME ZONE o.tz, 'DD/MM/YYYY HH24:MI'),
      'paciente', jsonb_build_object('nome', w.name, 'telefone', w.phone_whatsapp, 'prontuario', w.medical_record),
      'vaga', jsonb_build_object('procedimento', o.proc, 'profissional', o.prof, 'inicio', o.start_at,
                                 'inicio_local', to_char(o.start_at AT TIME ZONE o.tz, 'DD/MM/YYYY HH24:MI')),
      'mensagem_whatsapp', texto,
      'acao_sugerida', '1: POST /api/v1/waitlist-offers/{oferta_id}/accept; 2: POST /api/v1/waitlist-offers/{oferta_id}/decline (com o telefone)')
      FROM webhook_subscriptions s
     WHERE s.tenant_id = o.tenant_id AND s.active AND ('waitlist.slot_offered' = ANY(s.events) OR '*' = ANY(s.events));
    RETURN oferta;
  END LOOP;
  RETURN NULL;
END $$;

-- pg_cron diário: entrada que chegou à janela de alerta avisa a equipe uma vez (o aviso é rearmado se o prazo mudar).
CREATE OR REPLACE FUNCTION enqueue_waitlist_deadline_alerts(p_agora timestamptz DEFAULT now()) RETURNS int
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE w record; n int := 0;
BEGIN
  FOR w IN
    SELECT wl.id, wl.tenant_id, wl.clinical_deadline, wl.deadline_reason, wl.priority, wl.status, p.name, p.medical_record,
           coalesce(pr.name, s.name) AS servico, wl.clinical_deadline - (p_agora AT TIME ZONE t.timezone)::date AS dias
      FROM waitlist wl JOIN tenants t ON t.id = wl.tenant_id JOIN patients p ON p.id = wl.patient_id
      LEFT JOIN procedures pr ON pr.id = wl.procedure_id LEFT JOIN specialties s ON s.id = wl.specialty_id
     WHERE wl.clinical_deadline IS NOT NULL AND wl.deadline_alerted_at IS NULL AND wl.status IN ('aguardando','notificado') AND t.active
       AND wl.clinical_deadline - wl.deadline_alert_days <= (p_agora AT TIME ZONE t.timezone)::date
     ORDER BY wl.clinical_deadline LIMIT 500
     FOR UPDATE OF wl SKIP LOCKED
  LOOP
    UPDATE waitlist SET deadline_alerted_at = now() WHERE id = w.id;
    INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
    SELECT w.tenant_id, s.id, 'waitlist.deadline_near', jsonb_build_object(
      'waitlist_id', w.id, 'prazo_clinico', w.clinical_deadline, 'dias_restantes', w.dias, 'vencido', w.dias < 0,
      'motivo', w.deadline_reason, 'prioridade', w.priority, 'situacao', w.status, 'servico', w.servico,
      'paciente', jsonb_build_object('nome', w.name, 'prontuario', w.medical_record),
      'acao_sugerida', 'Procurar vaga para o paciente antes do prazo: GET /api/v1/waitlist/deadlines')
      FROM webhook_subscriptions s
     WHERE s.tenant_id = w.tenant_id AND s.active AND ('waitlist.deadline_near' = ANY(s.events) OR '*' = ANY(s.events));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION enqueue_waitlist_deadline_alerts(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_waitlist_deadline_alerts(timestamptz) TO ligasystem_worker;
GRANT SELECT ON specialties TO ligasystem_worker;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION enqueue_waitlist_deadline_alerts(timestamptz) FROM %I', r);
    END IF;
  END LOOP;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('ligasystem-prazo-clinico', '7 10 * * *', 'SELECT public.enqueue_waitlist_deadline_alerts()');
  END IF;
END $$;
