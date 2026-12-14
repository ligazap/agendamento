-- =====================================================================================
-- 188 · Agenda do dia do profissional (ADR-204)
-- Na véspera, no horário escolhido, o profissional recebe pelo WhatsApp a lista do dia seguinte (horário, paciente,
-- primeira consulta ou retorno, convênio, confirmado ou não): evento professional.daily_agenda, pelo pg_cron.
-- Uma configuração ativa por profissional; só é desativada. O envio é deduplicado por dia.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS professional_agenda_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid NOT NULL,
  phone              text NOT NULL CHECK (phone ~ '^\+[0-9]{12,15}$'),
  send_time          time NOT NULL CHECK (send_time BETWEEN time '06:00' AND time '22:00'),
  send_empty         boolean NOT NULL DEFAULT false,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS professional_agenda_settings_ativa_uq ON professional_agenda_settings (tenant_id, professional_id) WHERE active;

CREATE TABLE IF NOT EXISTS professional_agenda_sends (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  setting_id         uuid NOT NULL,
  day                date NOT NULL,
  total              integer NOT NULL DEFAULT 0,
  sent               boolean NOT NULL,           -- false: dia sem atendimentos e envio vazio desligado
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (setting_id, day),
  FOREIGN KEY (tenant_id, setting_id) REFERENCES professional_agenda_settings(tenant_id, id)
);

CREATE OR REPLACE FUNCTION professional_agenda_settings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'configuração da agenda do profissional não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS professional_agenda_settings_guarda ON professional_agenda_settings;
CREATE TRIGGER professional_agenda_settings_guarda BEFORE UPDATE ON professional_agenda_settings FOR EACH ROW EXECUTE FUNCTION professional_agenda_settings_guarda();
CREATE OR REPLACE FUNCTION professional_agenda_sends_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'envio da agenda do profissional não pode ser alterado' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS professional_agenda_sends_guarda ON professional_agenda_sends;
CREATE TRIGGER professional_agenda_sends_guarda BEFORE UPDATE ON professional_agenda_sends FOR EACH ROW EXECUTE FUNCTION professional_agenda_sends_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['professional_agenda_settings', 'professional_agenda_sends'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON professional_agenda_settings, professional_agenda_sends TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['professional_agenda_settings', 'professional_agenda_sends'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

GRANT SELECT ON professional_agenda_settings TO ligasystem_worker;
GRANT SELECT, INSERT ON professional_agenda_sends TO ligasystem_worker;
GRANT SELECT ON financial_records, insurers, rooms TO ligasystem_worker;

-- A agenda de um profissional num dia local: os atendimentos ativos, em ordem, e a mensagem. Usada pelo envio e pela prévia.
CREATE OR REPLACE FUNCTION professional_agenda_payload(p_prof uuid, p_dia date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  pf record; itens jsonb; total int; conf int; linhas text;
BEGIN
  SELECT x.id, x.name, t.name AS hospital, t.timezone AS tz INTO pf FROM professionals x JOIN tenants t ON t.id = x.tenant_id WHERE x.id = p_prof;
  IF pf IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(i ORDER BY i->>'inicio'), '[]'::jsonb), count(*), count(*) FILTER (WHERE i->>'status' = 'confirmado'),
         string_agg('• ' || (i->>'hora') || ' ' || (i->>'paciente_curto') || ' — ' || (i->>'subtipo_txt')
                    || ' · ' || (i->>'pagamento') || CASE WHEN i->>'status' = 'confirmado' THEN ' ✅' ELSE '' END, E'\n' ORDER BY i->>'inicio')
    INTO itens, total, conf, linhas
    FROM (SELECT jsonb_build_object(
            'id', a.id, 'protocolo', a.protocol, 'inicio', a.start_at, 'hora', to_char(a.start_at AT TIME ZONE pf.tz, 'HH24:MI'),
            'paciente', p.name, 'paciente_curto', split_part(p.name, ' ', 1) || ' ' || coalesce(nullif(split_part(p.name, ' ', 2), ''), ''),
            'prontuario', p.medical_record, 'procedimento', pr.name, 'subtipo', a.subtype,
            'subtipo_txt', CASE a.subtype WHEN 'primeira_consulta' THEN '1ª consulta' WHEN 'retorno' THEN 'retorno' WHEN 'encaixe' THEN 'encaixe' ELSE pr.name END,
            'pagamento', CASE WHEN f.insurer_id IS NULL THEN 'Particular' ELSE coalesce(i.name, 'Convênio') END,
            'status', a.status, 'sala', rm.name) AS i
            FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
            LEFT JOIN rooms rm ON rm.id = a.room_id
            LEFT JOIN financial_records f ON f.appointment_id = a.id LEFT JOIN insurers i ON i.id = f.insurer_id
           WHERE a.professional_id = p_prof AND a.status IN ('agendado', 'confirmado')
             AND (a.start_at AT TIME ZONE pf.tz)::date = p_dia) s;
  RETURN jsonb_build_object(
    'profissional', jsonb_build_object('id', pf.id, 'nome', pf.name), 'dia', p_dia, 'total', total, 'confirmados', conf, 'itens', itens,
    'mensagem_whatsapp', '🩺 *Agenda de ' || to_char(p_dia, 'DD/MM') || ' — ' || pf.hospital || '*' || E'\n' || pf.name || ': '
      || CASE WHEN total = 0 THEN 'nenhum atendimento marcado.'
              ELSE total || ' atendimento(s), ' || conf || ' confirmado(s).' || E'\n\n' || linhas END);
END $$;

CREATE OR REPLACE FUNCTION enqueue_professional_agendas(p_agora timestamptz DEFAULT now()) RETURNS int
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  s record; payload jsonb; envio uuid; vai boolean; n int := 0;
BEGIN
  FOR s IN
    SELECT c.id, c.tenant_id, c.professional_id, c.phone, c.send_empty, (p_agora AT TIME ZONE t.timezone)::date + 1 AS dia
      FROM professional_agenda_settings c JOIN tenants t ON t.id = c.tenant_id
     WHERE c.active AND t.active AND (t.licenses->>'whatsapp')::boolean
       AND (p_agora AT TIME ZONE t.timezone)::time >= c.send_time
       AND NOT EXISTS (SELECT 1 FROM professional_agenda_sends x WHERE x.setting_id = c.id AND x.day = (p_agora AT TIME ZONE t.timezone)::date + 1)
  LOOP
    payload := professional_agenda_payload(s.professional_id, s.dia);
    vai := (payload->>'total')::int > 0 OR s.send_empty;
    INSERT INTO professional_agenda_sends (tenant_id, setting_id, day, total, sent)
    VALUES (s.tenant_id, s.id, s.dia, (payload->>'total')::int, vai)
    ON CONFLICT (setting_id, day) DO NOTHING RETURNING id INTO envio;
    CONTINUE WHEN envio IS NULL OR NOT vai;
    INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
    SELECT s.tenant_id, w.id, 'professional.daily_agenda', payload || jsonb_build_object('telefone', s.phone, 'envio_id', envio)
      FROM webhook_subscriptions w
     WHERE w.tenant_id = s.tenant_id AND w.active AND ('professional.daily_agenda' = ANY(w.events) OR '*' = ANY(w.events));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION professional_agenda_payload(uuid, date), enqueue_professional_agendas(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION professional_agenda_payload(uuid, date) TO ligasystem_app, ligasystem_worker;
GRANT EXECUTE ON FUNCTION enqueue_professional_agendas(timestamptz) TO ligasystem_worker;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION professional_agenda_payload(uuid, date) FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION enqueue_professional_agendas(timestamptz) FROM %I', r);
    END IF;
  END LOOP;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('ligasystem-agenda-profissional', '*/15 * * * *', 'SELECT public.enqueue_professional_agendas()');
  END IF;
END $$;
