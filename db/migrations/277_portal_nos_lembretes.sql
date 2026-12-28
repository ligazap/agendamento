-- =====================================================================================
-- 277 · Link do portal nos lembretes automáticos (ADR-680)
-- Os lembretes nascem no banco (pg_cron), que não tem a chave que remonta o link (ADR-679). Cada lembrete ganha então um
-- token próprio do MESMO link do paciente: mesmas tentativas, bloqueio, revogação e validade; aqui fica só o hash.
-- Um gatilho na fila acrescenta o link e o texto, sem mudar as funções que geram os lembretes. Falhou, o lembrete sai como antes.
-- =====================================================================================
ALTER TABLE portal_links ADD COLUMN IF NOT EXISTS base_url text CHECK (base_url ~ '^https?://[^/\s]+$');   -- endereço público, gravado pela API
CREATE INDEX IF NOT EXISTS portal_links_base_idx ON portal_links (created_at DESC) WHERE base_url IS NOT NULL;

CREATE TABLE IF NOT EXISTS portal_link_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  link_id    uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  origin     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, link_id) REFERENCES portal_links(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS portal_link_tokens_link_idx ON portal_link_tokens (tenant_id, link_id);
ALTER TABLE portal_link_tokens ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'portal_link_tokens' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON portal_link_tokens USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
  END IF;
END $$;
GRANT SELECT ON portal_link_tokens TO ligasystem_app;   -- só o gatilho escreve

-- A busca aceita o token do link ou o de um lembrete dele
CREATE OR REPLACE FUNCTION portal_link_lookup(p_hash text)
RETURNS TABLE (link_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.id, l.tenant_id FROM portal_links l JOIN tenants t ON t.id = l.tenant_id AND t.active
   WHERE l.token_hash = p_hash OR l.id = (SELECT k.link_id FROM portal_link_tokens k WHERE k.token_hash = p_hash)
$$;

CREATE OR REPLACE FUNCTION portal_token_novo() RETURNS text
LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
  SELECT translate(encode(substr(sha256(decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex')), 1, 24), 'base64'), '+/', '-_')
$$;

-- Link para o lembrete do agendamento: usa (e renova) o do paciente ou cria o primeiro. Sem data de nascimento, com óbito
-- ou com o acesso revogado/bloqueado, não há link (as mesmas regras do ADR-679).
CREATE OR REPLACE FUNCTION portal_url_lembrete(p_tenant uuid, p_agendamento uuid, p_origem text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE pac uuid; pront text; base text; l record; novo uuid; tk text := portal_token_novo();
BEGIN
  SELECT p.id, p.medical_record INTO pac, pront FROM appointments a JOIN patients_data p ON p.id = a.patient_id
   WHERE a.id = p_agendamento AND a.tenant_id = p_tenant AND p.birth_date IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM patient_deaths d WHERE d.patient_id = p.id AND d.revoked_at IS NULL);
  SELECT x.base_url INTO base FROM portal_links x WHERE x.base_url IS NOT NULL ORDER BY x.created_at DESC LIMIT 1;
  IF pac IS NULL OR base IS NULL THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('portal:' || pac::text));
  SELECT id, revoked_at, blocked_at INTO l FROM portal_links WHERE tenant_id = p_tenant AND patient_id = pac ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO portal_links (tenant_id, patient_id, token_hash, expires_at, created_by, base_url)
    VALUES (p_tenant, pac, encode(sha256(convert_to(tk, 'UTF8')), 'hex'), now() + interval '365 days', 'Lembrete automático', base) RETURNING id INTO novo;
    INSERT INTO audit_logs (tenant_id, entity, entity_id, action, origin, actor_type, actor_name, diff)
    VALUES (p_tenant, 'portal_link', novo::text, 'inclusao', 'sistema', 'sistema', 'Lembrete automático', jsonb_build_object('prontuario', pront, 'origem', p_origem));
  ELSIF l.revoked_at IS NOT NULL OR l.blocked_at IS NOT NULL THEN
    RETURN NULL;
  ELSE
    UPDATE portal_links SET expires_at = now() + interval '365 days' WHERE id = l.id;
    INSERT INTO portal_link_tokens (tenant_id, link_id, token_hash, origin) VALUES (p_tenant, l.id, encode(sha256(convert_to(tk, 'UTF8')), 'hex'), p_origem);
  END IF;
  RETURN base || '/portal/l/' || tk;
END $$;

-- O nome vem depois de outbox_contato_paciente na ordem dos gatilhos: lembrete suprimido não gera token.
CREATE OR REPLACE FUNCTION outbox_portal_lembrete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE url text; txt text; hosp text; d jsonb := NEW.payload;
BEGIN
  url := portal_url_lembrete(NEW.tenant_id, (d->>'id')::uuid, NEW.event_type);
  txt := d->>'mensagem_whatsapp';
  IF txt IS NULL THEN   -- appointment.reminder não trazia texto pronto
    SELECT name INTO hosp FROM tenants WHERE id = NEW.tenant_id;
    txt := concat_ws(E'\n', '🏥 *' || hosp || '*', 'Olá, ' || split_part(d->'paciente'->>'nome', ' ', 1) || '! ⏰ Lembrete do seu atendimento.', '',
      '📌 *' || (d->>'procedimento') || '*', '📅 ' || replace(d->>'inicio_local', ' ', ', às '), '🧑‍⚕️ ' || (d->>'profissional'),
      '📍 ' || (d->>'local'), '🔖 Protocolo: *' || (d->>'protocolo') || '*', E'\n' || nullif(btrim(d->>'preparo_texto_whatsapp'), ''),
      CASE WHEN (d->>'requer_confirmacao')::boolean THEN E'\nSua presença ainda não foi confirmada. ' || CASE WHEN url IS NULL THEN 'Confirme com a recepção.' ELSE 'Confirme pelo portal ou com a recepção.' END END);
  END IF;
  IF url IS NOT NULL THEN
    txt := txt || E'\n\n🔐 *Portal do paciente*\nConfirme ou cancele, veja o preparo e acompanhe seus laudos:\n' || url
           || E'\nO acesso pede a sua data de nascimento. O link é pessoal: não repasse.';
    d := d || jsonb_build_object('portal', jsonb_build_object('link', url));
  END IF;
  NEW.payload := d || jsonb_build_object('mensagem_whatsapp', txt);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'lembrete sem o link do portal: %', SQLERRM;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS outbox_portal_lembrete ON webhook_outbox;
CREATE TRIGGER outbox_portal_lembrete BEFORE INSERT ON webhook_outbox FOR EACH ROW
  WHEN (NEW.event_type IN ('appointment.reminder', 'appointment.same_day_reminder', 'appointment.release_warning', 'appointment.companion_reminder', 'appointment.prep_check'))
  EXECUTE FUNCTION outbox_portal_lembrete();

REVOKE ALL ON FUNCTION portal_token_novo(), portal_url_lembrete(uuid, uuid, text), outbox_portal_lembrete() FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON portal_link_tokens FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION portal_link_lookup(text), portal_token_novo(), portal_url_lembrete(uuid, uuid, text), outbox_portal_lembrete() FROM %I', r);
    END IF;
  END LOOP;
END $$;
