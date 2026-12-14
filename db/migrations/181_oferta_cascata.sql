-- =====================================================================================
-- 181 · Oferta em cascata da lista de espera (ADR-197)
-- Com a regra ativa, a vaga liberada não é avisada a 3 pacientes de uma vez: fica reservada (slot_holds, origem
-- 'lista_espera', com o paciente) para o primeiro da fila por N minutos, com o evento waitlist.slot_offered. O
-- paciente aceita (o agendamento usa a reserva) ou recusa; sem resposta, o pg_cron (advance_waitlist_offers) passa a
-- oferta ao próximo. A cascata para quando a fila acaba, a vaga foi ocupada ou já não dá tempo de responder.
-- =====================================================================================
-- a reserva da lista de espera dura até 24 h (as outras continuam até 15 min)
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint WHERE conrelid = 'slot_holds'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%expires_at > created_at%' AND conname <> 'slot_holds_expira_check';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE slot_holds DROP CONSTRAINT %I', c); END IF;
  ALTER TABLE slot_holds DROP CONSTRAINT IF EXISTS slot_holds_source_check;
END $$;
ALTER TABLE slot_holds ADD CONSTRAINT slot_holds_source_check CHECK (source IN ('recepcao','bot','lista_espera'));
ALTER TABLE slot_holds DROP CONSTRAINT IF EXISTS slot_holds_expira_check;
ALTER TABLE slot_holds ADD CONSTRAINT slot_holds_expira_check CHECK (expires_at > created_at
  AND expires_at <= created_at + CASE WHEN source = 'lista_espera' THEN interval '24 hours' ELSE interval '15 minutes' END);

CREATE TABLE IF NOT EXISTS waitlist_cascade_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  offer_minutes      integer NOT NULL CHECK (offer_minutes BETWEEN 15 AND 1440),
  min_lead_minutes   integer NOT NULL DEFAULT 60 CHECK (min_lead_minutes BETWEEN 0 AND 1440),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_cascade_rules_ativa_uq ON waitlist_cascade_rules (tenant_id) WHERE active;

CREATE OR REPLACE FUNCTION waitlist_cascade_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra da oferta em cascata não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS waitlist_cascade_rules_guarda ON waitlist_cascade_rules;
CREATE TRIGGER waitlist_cascade_rules_guarda BEFORE UPDATE ON waitlist_cascade_rules FOR EACH ROW EXECUTE FUNCTION waitlist_cascade_rules_guarda();

CREATE TABLE IF NOT EXISTS waitlist_offers (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  origin_appointment_id uuid NOT NULL,
  waitlist_id           uuid NOT NULL,
  patient_id            uuid NOT NULL,
  hold_id               uuid NOT NULL,
  position              integer NOT NULL CHECK (position BETWEEN 1 AND 100),
  status                text NOT NULL DEFAULT 'ofertada' CHECK (status IN ('ofertada','aceita','recusada','expirada')),
  offered_at            timestamptz NOT NULL DEFAULT now(),
  expires_at            timestamptz NOT NULL,
  answered_at           timestamptz,
  answered_by           text,
  appointment_id        uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, origin_appointment_id, waitlist_id),
  FOREIGN KEY (tenant_id, origin_appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, waitlist_id) REFERENCES waitlist(tenant_id, id),
  FOREIGN KEY (tenant_id, hold_id) REFERENCES slot_holds(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'ofertada') = (answered_at IS NULL)),
  CHECK ((status = 'aceita') = (appointment_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_offers_aberta_uq ON waitlist_offers (tenant_id, origin_appointment_id) WHERE status = 'ofertada';
CREATE INDEX IF NOT EXISTS waitlist_offers_vence_idx ON waitlist_offers (expires_at) WHERE status = 'ofertada';

CREATE OR REPLACE FUNCTION waitlist_offers_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','answered_at','answered_by','appointment_id'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'ofertada' THEN
    RAISE EXCEPTION 'oferta da lista de espera já respondida ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS waitlist_offers_guarda ON waitlist_offers;
CREATE TRIGGER waitlist_offers_guarda BEFORE UPDATE ON waitlist_offers FOR EACH ROW EXECUTE FUNCTION waitlist_offers_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['waitlist_cascade_rules', 'waitlist_offers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON waitlist_cascade_rules, waitlist_offers TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['waitlist_cascade_rules', 'waitlist_offers'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

GRANT SELECT ON waitlist_cascade_rules TO ligasystem_worker;
GRANT SELECT, INSERT, UPDATE ON waitlist_offers, slot_holds TO ligasystem_worker;

-- Oferece a vaga do agendamento de origem (cancelado) ao próximo da fila: o primeiro elegível que ainda não recebeu
-- esta vaga e não tem conflito no horário. Devolve a oferta criada (ou NULL: a cascata acabou).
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
    SELECT wl.id, wl.patient_id, p.name, p.phone_whatsapp, p.medical_record FROM waitlist wl JOIN patients p ON p.id = wl.patient_id
     WHERE wl.tenant_id = o.tenant_id AND wl.status = 'aguardando' AND wl.type = o.type
       AND (wl.procedure_id = o.procedure_id OR (wl.procedure_id IS NULL AND wl.specialty_id IS NOT DISTINCT FROM o.specialty_id))
       AND (wl.professional_id IS NULL OR wl.professional_id = o.professional_id)
       AND (wl.desired_until IS NULL OR wl.desired_until >= (o.start_at AT TIME ZONE o.tz)::date)
       AND wl.patient_id <> o.patient_id
       AND NOT EXISTS (SELECT 1 FROM waitlist_offers x WHERE x.origin_appointment_id = p_origem AND x.waitlist_id = wl.id)
     ORDER BY CASE wl.priority WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 ELSE 2 END, wl.created_at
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
      'oferta_id', oferta, 'waitlist_id', w.id, 'posicao', pos, 'responder_ate', vence,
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

-- pg_cron: a oferta sem resposta vence, a reserva é liberada, o paciente volta para a fila e a vaga segue adiante.
CREATE OR REPLACE FUNCTION advance_waitlist_offers(p_agora timestamptz DEFAULT now()) RETURNS int
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE x record; n int := 0;
BEGIN
  FOR x IN SELECT id, hold_id, waitlist_id, origin_appointment_id FROM waitlist_offers
            WHERE status = 'ofertada' AND expires_at <= p_agora ORDER BY expires_at FOR UPDATE SKIP LOCKED LOOP
    UPDATE waitlist_offers SET status = 'expirada', answered_at = now(), answered_by = 'sem resposta' WHERE id = x.id;
    UPDATE slot_holds SET status = 'liberada', released_at = now(), released_by = 'Oferta em cascata: sem resposta'
     WHERE id = x.hold_id AND status = 'ativa';
    UPDATE waitlist SET status = 'aguardando' WHERE id = x.waitlist_id AND status = 'notificado';
    PERFORM waitlist_offer_next(x.origin_appointment_id, p_agora);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION waitlist_offer_next(uuid, timestamptz), advance_waitlist_offers(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION waitlist_offer_next(uuid, timestamptz) TO ligasystem_app, ligasystem_worker;
GRANT EXECUTE ON FUNCTION advance_waitlist_offers(timestamptz) TO ligasystem_worker;
GRANT EXECUTE ON FUNCTION slot_conflicts(appointment_type, uuid, uuid, uuid, uuid, timestamptz, timestamptz, uuid, boolean, uuid) TO ligasystem_worker;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION waitlist_offer_next(uuid, timestamptz) FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION advance_waitlist_offers(timestamptz) FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- no Supabase o worker é o pg_cron; localmente, src/worker.ts
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('ligasystem-oferta-cascata', '*/5 * * * *', 'SELECT public.advance_waitlist_offers()');
  END IF;
END $$;
