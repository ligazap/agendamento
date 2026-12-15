-- =====================================================================================
-- 195 · Acompanhante obrigatório (ADR-212)
-- Procedimento que exige acompanhante adulto (sedação, anestesia, quimio com pré-medicação que dá sono): a regra diz a
-- idade mínima, o motivo e se o check-in fica bloqueado sem o acompanhante conferido. O nome, o parentesco e o telefone
-- (cifrado) vêm na marcação, pelo bot ou pela recepção; na chegada, a recepção confere. Na véspera, às 18:17 de Brasília,
-- o pg_cron lembra o paciente (appointment.companion_reminder), uma vez por agendamento.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS procedure_companion_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  min_age            integer NOT NULL DEFAULT 18 CHECK (min_age BETWEEN 16 AND 21),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 3 AND 200),
  block_checkin      boolean NOT NULL DEFAULT true,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS procedure_companion_rules_ativa_uq ON procedure_companion_rules (tenant_id, procedure_id) WHERE active;

CREATE TABLE IF NOT EXISTS appointment_companions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  name               text NOT NULL CHECK (length(name) BETWEEN 3 AND 120),
  relationship       text NOT NULL CHECK (length(relationship) BETWEEN 3 AND 40),
  phone_enc          bytea,
  adult_declared     boolean NOT NULL CHECK (adult_declared),   -- quem informa declara que o acompanhante tem a idade mínima
  registered_by      text NOT NULL,
  registered_at      timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  checked_at         timestamptz,
  checked_by         text,
  check_note         text CHECK (check_note IS NULL OR length(check_note) <= 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((checked_at IS NULL) = (checked_by IS NULL))
);

CREATE TABLE IF NOT EXISTS companion_reminders (
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  sent_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);

CREATE OR REPLACE FUNCTION procedure_companion_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['active','deactivated_at','deactivated_by']) <> (to_jsonb(OLD) - ARRAY['active','deactivated_at','deactivated_by'])
     OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'regra de acompanhante só pode ser desativada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS procedure_companion_rules_guarda ON procedure_companion_rules;
CREATE TRIGGER procedure_companion_rules_guarda BEFORE UPDATE ON procedure_companion_rules FOR EACH ROW EXECUTE FUNCTION procedure_companion_rules_guarda();

-- Depois de conferido na chegada, o acompanhante não muda (a troca da chave de cifra pode recifrar o telefone).
CREATE OR REPLACE FUNCTION appointment_companions_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.checked_at IS NOT NULL AND current_user NOT IN ('postgres', 'ligasystem_owner') THEN
    RAISE EXCEPTION 'acompanhante já conferido na chegada' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.appointment_id <> OLD.appointment_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.registered_at <> OLD.registered_at THEN
    RAISE EXCEPTION 'acompanhante: campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS appointment_companions_guarda ON appointment_companions;
CREATE TRIGGER appointment_companions_guarda BEFORE UPDATE ON appointment_companions FOR EACH ROW EXECUTE FUNCTION appointment_companions_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['procedure_companion_rules', 'appointment_companions', 'companion_reminders'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON procedure_companion_rules, appointment_companions, companion_reminders TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['procedure_companion_rules', 'appointment_companions', 'companion_reminders'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- Lembrete na véspera: um por agendamento com regra ativa, para o paciente.
CREATE OR REPLACE FUNCTION enqueue_companion_reminders(p_agora timestamptz DEFAULT now()) RETURNS int
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE a record; n int := 0; texto text;
BEGIN
  FOR a IN
    SELECT ap.id, ap.tenant_id, ap.protocol, ap.start_at, t.name AS hospital, t.timezone AS tz, p.name, p.phone_whatsapp, p.medical_record,
           pr.name AS proc, r.min_age, r.reason, c.name AS acompanhante
      FROM appointments ap JOIN tenants t ON t.id = ap.tenant_id JOIN patients p ON p.id = ap.patient_id
      JOIN procedures pr ON pr.id = ap.procedure_id
      JOIN procedure_companion_rules r ON r.tenant_id = ap.tenant_id AND r.procedure_id = ap.procedure_id AND r.active
      LEFT JOIN appointment_companions c ON c.appointment_id = ap.id
     WHERE ap.status IN ('agendado', 'confirmado') AND t.active
       AND (ap.start_at AT TIME ZONE t.timezone)::date = (p_agora AT TIME ZONE t.timezone)::date + 1
       AND NOT EXISTS (SELECT 1 FROM companion_reminders x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id)
     ORDER BY ap.start_at LIMIT 1000
  LOOP
    INSERT INTO companion_reminders (tenant_id, appointment_id) VALUES (a.tenant_id, a.id) ON CONFLICT DO NOTHING;
    texto := '👥 *Acompanhante obrigatório — ' || a.hospital || '*' || E'\n' || 'Olá, ' || split_part(a.name, ' ', 1) || '! Amanhã, '
             || to_char(a.start_at AT TIME ZONE a.tz, 'DD/MM "às" HH24:MI') || ', você tem ' || a.proc || '. Venha com um acompanhante de '
             || a.min_age || ' anos ou mais (' || a.reason || '): sem acompanhante, o procedimento não poderá ser feito.'
             || CASE WHEN a.acompanhante IS NULL THEN ' Responda com o nome e o parentesco de quem vai acompanhar.'
                     ELSE ' Acompanhante informado: ' || a.acompanhante || '.' END;
    INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
    SELECT a.tenant_id, s.id, 'appointment.companion_reminder', jsonb_build_object(
      'id', a.id, 'protocolo', a.protocol, 'inicio', a.start_at, 'inicio_local', to_char(a.start_at AT TIME ZONE a.tz, 'DD/MM/YYYY HH24:MI'),
      'procedimento', a.proc,
      'paciente', jsonb_build_object('nome', a.name, 'telefone', a.phone_whatsapp, 'prontuario', a.medical_record),
      'acompanhante', jsonb_build_object('idade_minima', a.min_age, 'motivo', a.reason, 'informado', a.acompanhante IS NOT NULL, 'nome', a.acompanhante),
      'mensagem_whatsapp', texto,
      'acao_sugerida', 'Informar o acompanhante: POST /api/v1/appointments/{id}/companion (com o telefone do paciente)')
      FROM webhook_subscriptions s
     WHERE s.tenant_id = a.tenant_id AND s.active AND ('appointment.companion_reminder' = ANY(s.events) OR '*' = ANY(s.events));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION enqueue_companion_reminders(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_companion_reminders(timestamptz) TO ligasystem_worker;
GRANT SELECT ON procedure_companion_rules, appointment_companions TO ligasystem_worker;
GRANT SELECT, INSERT ON companion_reminders TO ligasystem_worker;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION enqueue_companion_reminders(timestamptz) FROM %I', r);
    END IF;
  END LOOP;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('ligasystem-acompanhante', '17 21 * * *', 'SELECT public.enqueue_companion_reminders()');
  END IF;
END $$;

-- Troca da chave de cifra (ADR-058): passa a recifrar também os telefones do pedido de ligação e do acompanhante.
CREATE OR REPLACE FUNCTION private.pii_rotacionar() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  antiga text := private.pii_key();
  nova text := encode(extensions.gen_random_bytes(32), 'base64');
  n int;
  sid uuid;
BEGIN
  LOCK TABLE public.patients_data IN SHARE ROW EXCLUSIVE MODE;
  UPDATE public.patients_data SET
    cpf_enc = extensions.pgp_sym_encrypt(extensions.pgp_sym_decrypt(cpf_enc, antiga), nova, 'cipher-algo=aes256, s2k-mode=1'),
    cpf_hash = encode(extensions.hmac(extensions.pgp_sym_decrypt(cpf_enc, antiga), 'busca:' || nova, 'sha256'), 'hex')
  WHERE cpf_enc IS NOT NULL;
  UPDATE public.patients_data SET
    phone_enc = extensions.pgp_sym_encrypt(extensions.pgp_sym_decrypt(phone_enc, antiga), nova, 'cipher-algo=aes256, s2k-mode=1'),
    phone_hash = encode(extensions.hmac(extensions.pgp_sym_decrypt(phone_enc, antiga), 'busca:' || nova, 'sha256'), 'hex')
  WHERE phone_enc IS NOT NULL;
  -- telefone do responsável pelo paciente (ADR-166) usa a mesma chave
  LOCK TABLE public.patient_guardians IN SHARE ROW EXCLUSIVE MODE;
  UPDATE public.patient_guardians SET
    phone_enc = extensions.pgp_sym_encrypt(extensions.pgp_sym_decrypt(phone_enc, antiga), nova, 'cipher-algo=aes256, s2k-mode=1'),
    phone_hash = encode(extensions.hmac(extensions.pgp_sym_decrypt(phone_enc, antiga), 'busca:' || nova, 'sha256'), 'hex');
  -- telefone do pedido de ligação (ADR-211) e do acompanhante (ADR-212) usam a mesma chave
  LOCK TABLE public.callback_requests IN SHARE ROW EXCLUSIVE MODE;
  UPDATE public.callback_requests SET
    phone_enc = extensions.pgp_sym_encrypt(extensions.pgp_sym_decrypt(phone_enc, antiga), nova, 'cipher-algo=aes256, s2k-mode=1'),
    phone_hash = encode(extensions.hmac(extensions.pgp_sym_decrypt(phone_enc, antiga), 'busca:' || nova, 'sha256'), 'hex');
  LOCK TABLE public.appointment_companions IN SHARE ROW EXCLUSIVE MODE;
  UPDATE public.appointment_companions SET
    phone_enc = extensions.pgp_sym_encrypt(extensions.pgp_sym_decrypt(phone_enc, antiga), nova, 'cipher-algo=aes256, s2k-mode=1')
  WHERE phone_enc IS NOT NULL;
  -- segredo do cliente OIDC de cada hospital (ADR-062) usa a mesma chave
  UPDATE public.tenant_sso SET
    client_secret_enc = extensions.pgp_sym_encrypt(extensions.pgp_sym_decrypt(client_secret_enc, antiga), nova, 'cipher-algo=aes256, s2k-mode=1')
  WHERE client_secret_enc IS NOT NULL;
  SELECT count(*) INTO n FROM public.patients_data;
  IF to_regclass('vault.secrets') IS NOT NULL THEN
    EXECUTE $q$SELECT id FROM vault.secrets WHERE name = 'ligasystem_pii_key'$q$ INTO sid;
    EXECUTE 'SELECT vault.update_secret($1, $2)' USING sid, nova;
  ELSE
    EXECUTE 'UPDATE private.pii_dev_key SET key = $1' USING nova;
  END IF;
  IF private.pii_key() IS DISTINCT FROM nova THEN
    RAISE EXCEPTION 'A chave nova não ficou gravada; nada foi alterado';
  END IF;
  INSERT INTO public.audit_logs (tenant_id, entity, entity_id, action, origin, actor_type, actor_name, diff)
  SELECT t.id, 'pii_key', 'ligasystem_pii_key', 'chave_trocada', 'sistema', 'sistema', session_user, jsonb_build_object('pacientes', n)
    FROM public.tenants t;
  RETURN jsonb_build_object('pacientes', n, 'trocada_em', now());
END $$;
REVOKE ALL ON FUNCTION private.pii_rotacionar() FROM PUBLIC;
