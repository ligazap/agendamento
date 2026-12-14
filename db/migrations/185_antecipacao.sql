-- =====================================================================================
-- 185 · Antecipação de consulta (ADR-201)
-- O paciente já marcado pede para ser avisado se abrir uma vaga mais cedo (mesmo procedimento; o mesmo profissional
-- ou qualquer um). Liberada uma vaga anterior, ela fica reservada (slot_holds, origem 'antecipacao') para o pedido
-- mais antigo, com o evento appointment.earlier_slot_offered: 1 remarca para a vaga, 2 mantém o horário. Sem pedido
-- compatível, a vaga segue para a oferta em cascata da lista de espera (ADR-197). O horário que o paciente deixa
-- volta à agenda e entra na mesma roda.
-- =====================================================================================
DO $$ BEGIN
  ALTER TABLE slot_holds DROP CONSTRAINT IF EXISTS slot_holds_source_check;
  ALTER TABLE slot_holds DROP CONSTRAINT IF EXISTS slot_holds_expira_check;
END $$;
ALTER TABLE slot_holds ADD CONSTRAINT slot_holds_source_check CHECK (source IN ('recepcao','bot','lista_espera','antecipacao'));
ALTER TABLE slot_holds ADD CONSTRAINT slot_holds_expira_check CHECK (expires_at > created_at
  AND expires_at <= created_at + CASE WHEN source IN ('lista_espera','antecipacao') THEN interval '24 hours' ELSE interval '15 minutes' END);

CREATE TABLE IF NOT EXISTS early_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  any_professional   boolean NOT NULL DEFAULT false,
  min_notice_hours   integer NOT NULL DEFAULT 24 CHECK (min_notice_hours BETWEEN 1 AND 168),
  status             text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','atendido','cancelado')),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  closed_by          text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'ativo') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS early_requests_ativo_uq ON early_requests (tenant_id, appointment_id) WHERE status = 'ativo';

CREATE TABLE IF NOT EXISTS early_offers (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  origin_appointment_id uuid NOT NULL,
  request_id            uuid NOT NULL,
  appointment_id        uuid NOT NULL,
  hold_id               uuid NOT NULL,
  status                text NOT NULL DEFAULT 'ofertada' CHECK (status IN ('ofertada','aceita','recusada','expirada')),
  offered_at            timestamptz NOT NULL DEFAULT now(),
  expires_at            timestamptz NOT NULL,
  answered_at           timestamptz,
  answered_by           text,
  new_appointment_id    uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, origin_appointment_id, request_id),
  FOREIGN KEY (tenant_id, origin_appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, request_id) REFERENCES early_requests(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, hold_id) REFERENCES slot_holds(tenant_id, id),
  FOREIGN KEY (tenant_id, new_appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'ofertada') = (answered_at IS NULL)),
  CHECK ((status = 'aceita') = (new_appointment_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS early_offers_aberta_uq ON early_offers (tenant_id, origin_appointment_id) WHERE status = 'ofertada';
CREATE INDEX IF NOT EXISTS early_offers_vence_idx ON early_offers (expires_at) WHERE status = 'ofertada';

CREATE OR REPLACE FUNCTION early_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','closed_at','closed_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'ativo' THEN
    RAISE EXCEPTION 'pedido de antecipação não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS early_requests_guarda ON early_requests;
CREATE TRIGGER early_requests_guarda BEFORE UPDATE ON early_requests FOR EACH ROW EXECUTE FUNCTION early_requests_guarda();

CREATE OR REPLACE FUNCTION early_offers_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','answered_at','answered_by','new_appointment_id'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'ofertada' THEN
    RAISE EXCEPTION 'oferta de antecipação já respondida ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS early_offers_guarda ON early_offers;
CREATE TRIGGER early_offers_guarda BEFORE UPDATE ON early_offers FOR EACH ROW EXECUTE FUNCTION early_offers_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['early_requests', 'early_offers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON early_requests, early_offers TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['early_requests', 'early_offers'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
GRANT SELECT, UPDATE ON early_requests TO ligasystem_worker;   -- UPDATE: o FOR UPDATE da escolha do pedido
GRANT SELECT, INSERT, UPDATE ON early_offers TO ligasystem_worker;

-- Oferece a vaga do agendamento de origem (cancelado ou remarcado) ao pedido de antecipação mais antigo compatível.
-- Prazo de resposta: o da oferta em cascata (ADR-197), se ligada; senão, 60 minutos. Devolve a oferta (ou NULL).
CREATE OR REPLACE FUNCTION early_offer_next(p_origem uuid, p_agora timestamptz DEFAULT now()) RETURNS uuid
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  o record; q record; minutos int; hold uuid; oferta uuid; texto text; vence timestamptz;
BEGIN
  SELECT a.*, t.name AS hospital, t.timezone AS tz, pr.name AS proc, pf.name AS prof
    INTO o FROM appointments a JOIN tenants t ON t.id = a.tenant_id JOIN procedures pr ON pr.id = a.procedure_id
    LEFT JOIN professionals pf ON pf.id = a.professional_id WHERE a.id = p_origem;
  IF o IS NULL OR o.status NOT IN ('cancelado', 'reagendado') THEN RETURN NULL; END IF;
  SELECT coalesce((SELECT offer_minutes FROM waitlist_cascade_rules WHERE tenant_id = o.tenant_id AND active), 60) INTO minutos;
  IF o.start_at <= p_agora + make_interval(mins => minutos) THEN RETURN NULL; END IF;
  IF cardinality(slot_conflicts(o.type, o.professional_id, o.room_id, o.equipment_id, o.chair_id, o.start_at, o.end_at, NULL, false, NULL)) > 0
     OR EXISTS (SELECT 1 FROM slot_holds h WHERE h.tenant_id = o.tenant_id AND h.status = 'ativa' AND h.expires_at > p_agora
                   AND tstzrange(h.start_at, h.end_at) && tstzrange(o.start_at, o.end_at)
                   AND (h.professional_id = o.professional_id OR h.room_id = o.room_id)) THEN
    RETURN NULL;
  END IF;
  FOR q IN
    SELECT r.id, r.appointment_id, ap.patient_id, ap.protocol, ap.start_at AS atual, p.name, p.phone_whatsapp, p.medical_record
      FROM early_requests r JOIN appointments ap ON ap.id = r.appointment_id JOIN patients p ON p.id = ap.patient_id
     WHERE r.tenant_id = o.tenant_id AND r.status = 'ativo' AND ap.status IN ('agendado', 'confirmado')
       AND ap.procedure_id = o.procedure_id
       AND (r.any_professional OR ap.professional_id IS NOT DISTINCT FROM o.professional_id)
       AND ap.start_at > o.start_at AND ap.start_at > p_agora
       AND o.start_at >= p_agora + make_interval(hours => r.min_notice_hours)
       AND NOT EXISTS (SELECT 1 FROM early_offers x WHERE x.origin_appointment_id = p_origem AND x.request_id = r.id)
     ORDER BY r.created_at
     FOR UPDATE OF r SKIP LOCKED
  LOOP
    CONTINUE WHEN cardinality(slot_conflicts(o.type, o.professional_id, o.room_id, o.equipment_id, o.chair_id, o.start_at, o.end_at,
                                             q.patient_id, false, q.appointment_id)) > 0;
    vence := greatest(p_agora, now()) + make_interval(mins => minutos);
    INSERT INTO slot_holds (tenant_id, procedure_id, appointment_type, professional_id, room_id, equipment_id, chair_id, start_at, end_at,
                            patient_id, note, source, expires_at, created_by)
    VALUES (o.tenant_id, o.procedure_id, o.type::text, o.professional_id, o.room_id, o.equipment_id, o.chair_id, o.start_at, o.end_at,
            q.patient_id, 'Antecipação de ' || q.protocol, 'antecipacao', vence, 'Antecipação de consulta')
    RETURNING id INTO hold;
    INSERT INTO early_offers (tenant_id, origin_appointment_id, request_id, appointment_id, hold_id, expires_at, offered_at)
    VALUES (o.tenant_id, p_origem, q.id, q.appointment_id, hold, vence, greatest(p_agora, now())) RETURNING id INTO oferta;
    texto := '⏩ *Vaga mais cedo — ' || o.hospital || '*' || E'\n' || 'Olá, ' || split_part(q.name, ' ', 1) || '! Abriu uma vaga de ' || o.proc
             || CASE WHEN o.prof IS NULL THEN '' ELSE ' com ' || o.prof END || ' em '
             || to_char(o.start_at AT TIME ZONE o.tz, 'DD/MM "às" HH24:MI') || ', antes do seu horário de '
             || to_char(q.atual AT TIME ZONE o.tz, 'DD/MM "às" HH24:MI') || '.' || E'\n\n'
             || 'Responda *1* para passar para a vaga nova ou *2* para manter o seu horário, até '
             || to_char(vence AT TIME ZONE o.tz, 'DD/MM "às" HH24:MI') || '.';
    INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
    SELECT o.tenant_id, s.id, 'appointment.earlier_slot_offered', jsonb_build_object(
      'oferta_id', oferta, 'agendamento_id', q.appointment_id, 'protocolo', q.protocol, 'responder_ate', vence,
      'responder_ate_local', to_char(vence AT TIME ZONE o.tz, 'DD/MM/YYYY HH24:MI'),
      'paciente', jsonb_build_object('nome', q.name, 'telefone', q.phone_whatsapp, 'prontuario', q.medical_record),
      'horario_atual', q.atual, 'horario_atual_local', to_char(q.atual AT TIME ZONE o.tz, 'DD/MM/YYYY HH24:MI'),
      'vaga', jsonb_build_object('procedimento', o.proc, 'profissional', o.prof, 'inicio', o.start_at,
                                 'inicio_local', to_char(o.start_at AT TIME ZONE o.tz, 'DD/MM/YYYY HH24:MI')),
      'mensagem_whatsapp', texto,
      'acao_sugerida', '1: POST /api/v1/early-offers/{oferta_id}/accept; 2: POST /api/v1/early-offers/{oferta_id}/decline (com o telefone)')
      FROM webhook_subscriptions s
     WHERE s.tenant_id = o.tenant_id AND s.active AND ('appointment.earlier_slot_offered' = ANY(s.events) OR '*' = ANY(s.events));
    RETURN oferta;
  END LOOP;
  RETURN NULL;
END $$;

-- pg_cron (o mesmo job da oferta em cascata): ofertas vencidas da lista de espera e da antecipação seguem adiante.
-- A vaga da antecipação sem resposta vai ao próximo pedido; sem pedido, à lista de espera.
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
  FOR x IN SELECT id, hold_id, origin_appointment_id FROM early_offers
            WHERE status = 'ofertada' AND expires_at <= p_agora ORDER BY expires_at FOR UPDATE SKIP LOCKED LOOP
    UPDATE early_offers SET status = 'expirada', answered_at = now(), answered_by = 'sem resposta' WHERE id = x.id;
    UPDATE slot_holds SET status = 'liberada', released_at = now(), released_by = 'Antecipação: sem resposta'
     WHERE id = x.hold_id AND status = 'ativa';
    IF early_offer_next(x.origin_appointment_id, p_agora) IS NULL THEN
      PERFORM waitlist_offer_next(x.origin_appointment_id, p_agora);
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION early_offer_next(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION early_offer_next(uuid, timestamptz) TO ligasystem_app, ligasystem_worker;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION early_offer_next(uuid, timestamptz) FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION advance_waitlist_offers(timestamptz) FROM %I', r);
    END IF;
  END LOOP;
END $$;
