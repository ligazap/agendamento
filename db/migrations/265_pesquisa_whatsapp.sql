-- =====================================================================================
-- 265 · Pesquisa de satisfação (NPS) pelo WhatsApp (ADR-653)
-- Algumas horas depois de um atendimento realizado, o paciente recebe pelo WhatsApp o convite da pesquisa
-- (appointment.survey): "de 0 a 10, quanto recomendaria o hospital?". Só com consentimento de pesquisa de
-- satisfação (LGPD, ADR-086), telefone no cadastro e sem pesquisa já registrada para o atendimento. O envio é
-- do worker (pg_cron no Supabase), deduplicado em notification_log (kind 'survey'). Uma regra ativa por hospital;
-- só é desativada. A nota responde pelo WhatsApp (pedidoConversa, assunto 'pesquisa') e vai para satisfaction_surveys.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS satisfaction_survey_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  hours_after        integer NOT NULL CHECK (hours_after BETWEEN 1 AND 720),
  types              text[] NOT NULL DEFAULT ARRAY['consulta','exame'] CHECK (types <@ ARRAY['consulta','exame','cirurgia','medicacao'] AND cardinality(types) >= 1),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS satisfaction_survey_rules_ativa_uq ON satisfaction_survey_rules (tenant_id) WHERE active;

CREATE OR REPLACE FUNCTION satisfaction_survey_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra da pesquisa por WhatsApp não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS satisfaction_survey_rules_guarda ON satisfaction_survey_rules;
CREATE TRIGGER satisfaction_survey_rules_guarda BEFORE UPDATE ON satisfaction_survey_rules FOR EACH ROW EXECUTE FUNCTION satisfaction_survey_rules_guarda();

ALTER TABLE satisfaction_survey_rules ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'satisfaction_survey_rules' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON satisfaction_survey_rules USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON satisfaction_survey_rules TO ligasystem_app;
GRANT SELECT ON satisfaction_survey_rules TO ligasystem_worker;   -- envio (worker local; no Supabase, o pg_cron)
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON satisfaction_survey_rules FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- Envio: atendimento 'realizado', começado entre N e N+48 horas atrás, com telefone, consentimento de pesquisa
-- (último registro = concedido) e sem pesquisa já registrada. Deduplicado em notification_log (kind 'survey').
CREATE OR REPLACE FUNCTION enqueue_satisfaction_surveys(p_agora timestamptz DEFAULT now()) RETURNS int
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t record; a record; n int := 0; payload jsonb; texto text;
BEGIN
  FOR t IN SELECT tn.id, tn.name, tn.timezone, r.hours_after, r.types FROM tenants tn
             JOIN satisfaction_survey_rules r ON r.tenant_id = tn.id AND r.active
            WHERE tn.active AND (tn.licenses->>'whatsapp')::boolean LOOP
    FOR a IN
      WITH due AS (
        INSERT INTO notification_log (tenant_id, appointment_id, kind)
        SELECT t.id, ap.id, 'survey' FROM appointments ap JOIN patients p ON p.id = ap.patient_id
         WHERE ap.tenant_id = t.id AND ap.status = 'realizado' AND ap.type::text = ANY(t.types)
           AND ap.start_at <= p_agora - make_interval(hours => t.hours_after)
           AND ap.start_at > p_agora - make_interval(hours => t.hours_after + 48)
           AND p.phone_whatsapp IS NOT NULL
           AND (SELECT c.granted FROM patient_consents c
                 WHERE c.tenant_id = t.id AND c.patient_id = p.id AND c.purpose = 'pesquisa_satisfacao'
                 ORDER BY c.recorded_at DESC LIMIT 1) IS TRUE
           AND NOT EXISTS (SELECT 1 FROM satisfaction_surveys s WHERE s.appointment_id = ap.id)
        ON CONFLICT DO NOTHING RETURNING appointment_id)
      SELECT ap.id, ap.protocol, ap.type, ap.start_at, p.name, p.phone_whatsapp, p.medical_record, pr.name AS proc
        FROM due JOIN appointments ap ON ap.id = due.appointment_id
        JOIN patients p ON p.id = ap.patient_id JOIN procedures pr ON pr.id = ap.procedure_id
    LOOP
      texto := '💬 *' || t.name || '*' || E'\n'
               || 'Olá, ' || split_part(a.name, ' ', 1) || '! Você passou por ' || a.proc || ' com a gente.' || E'\n\n'
               || 'De *0 a 10*, quanto recomendaria o nosso hospital a um amigo ou familiar?' || E'\n'
               || 'Responda com o número (pode escrever um comentário depois). Sua resposta ajuda a melhorar o atendimento.';
      payload := jsonb_build_object(
        'id', a.id, 'protocolo', a.protocol, 'tipo', a.type, 'apos_horas', t.hours_after,
        'paciente', jsonb_build_object('nome', a.name, 'telefone', a.phone_whatsapp, 'prontuario', a.medical_record),
        'procedimento', a.proc, 'inicio', a.start_at,
        'inicio_local', to_char(a.start_at AT TIME ZONE t.timezone, 'DD/MM/YYYY HH24:MI'),
        'mensagem_whatsapp', texto, 'assunto_resposta', 'pesquisa', 'referencia', a.protocol,
        'acao_sugerida', 'pedidoConversa tipo=resposta assunto=pesquisa referencia={protocolo} texto={nota 0-10}');
      INSERT INTO webhook_outbox (tenant_id, subscription_id, event_type, payload)
      SELECT t.id, s.id, 'appointment.survey', payload FROM webhook_subscriptions s
       WHERE s.tenant_id = t.id AND s.active AND ('appointment.survey' = ANY(s.events) OR '*' = ANY(s.events));
      n := n + 1;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION enqueue_satisfaction_surveys(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_satisfaction_surveys(timestamptz) TO ligasystem_worker;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION enqueue_satisfaction_surveys(timestamptz) FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- no Supabase o worker é o pg_cron; localmente, src/worker.ts
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('ligasystem-pesquisa-whatsapp', '*/15 * * * *', 'SELECT public.enqueue_satisfaction_surveys()');
  END IF;
END $$;
