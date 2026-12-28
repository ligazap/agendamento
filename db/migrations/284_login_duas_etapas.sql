-- =====================================================================================
-- 284 · Login em duas etapas (ADR-695)
-- users.mfa_*: segredo do aplicativo autenticador (cifrado), desde quando vale e o último código usado (não vale duas vezes).
-- user_recovery_codes: códigos de recuperação, só o hash, um uso cada.
-- login_policies: de quem o hospital exige a segunda etapa. Sem linha, de ninguém.
-- login_challenges: entre a senha certa e o código. Só as funções abaixo alcançam; 5 minutos e 5 tentativas.
-- =====================================================================================
ALTER TABLE users ADD COLUMN mfa_secret_enc bytea, ADD COLUMN mfa_enabled_at timestamptz, ADD COLUMN mfa_last_step bigint;

CREATE TABLE user_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL,
  code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  revoked_at timestamptz,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id)
);
CREATE UNIQUE INDEX user_recovery_codes_uq ON user_recovery_codes (tenant_id, user_id, code_hash);

CREATE TABLE login_policies (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  mfa_required text NOT NULL DEFAULT 'ninguem' CHECK (mfa_required IN ('ninguem','admin','todos')),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE login_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id)
);
CREATE INDEX login_challenges_user_idx ON login_challenges (tenant_id, user_id, created_at DESC);

ALTER TABLE user_recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_challenges ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_recovery_codes USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
CREATE POLICY tenant_isolation ON login_policies USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
CREATE POLICY sem_acesso_direto ON login_challenges USING (false) WITH CHECK (false);
GRANT SELECT, INSERT, UPDATE ON user_recovery_codes, login_policies TO ligasystem_app;

-- 1) Senha certa: se a pessoa tem a segunda etapa, abre o desafio (e apaga os dela com mais de um dia). Falso = entra direto.
CREATE FUNCTION auth_mfa_begin(p_user uuid, p_token_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid;
BEGIN
  SELECT u.tenant_id INTO t FROM users u WHERE u.id = p_user AND u.active AND u.mfa_enabled_at IS NOT NULL AND u.mfa_secret_enc IS NOT NULL;
  IF t IS NULL THEN RETURN false; END IF;
  DELETE FROM login_challenges c WHERE c.user_id = p_user AND c.created_at < now() - interval '1 day';
  INSERT INTO login_challenges (tenant_id, user_id, token_hash) VALUES (t, p_user, p_token_hash);
  RETURN true;
END $$;

-- 2) Cada tentativa conta ANTES da conferência. Também há teto por pessoa: 10 erradas em 15 minutos, somando os desafios.
CREATE FUNCTION auth_mfa_try(p_token_hash text) RETURNS TABLE (situation text, user_id uuid, secret text, last_step bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c login_challenges; erradas int;
BEGIN
  SELECT * INTO c FROM login_challenges l WHERE l.token_hash = p_token_hash FOR UPDATE;
  IF c.id IS NULL OR c.done_at IS NOT NULL OR c.created_at < now() - interval '5 minutes' OR c.attempts >= 5 THEN
    RETURN QUERY SELECT 'vencido'::text, NULL::uuid, NULL::text, NULL::bigint; RETURN;
  END IF;
  PERFORM 1 FROM users u WHERE u.id = c.user_id FOR UPDATE;   -- desafios em paralelo da mesma pessoa contam um de cada vez
  SELECT coalesce(sum(l.attempts), 0) INTO erradas FROM login_challenges l
   WHERE l.user_id = c.user_id AND l.done_at IS NULL AND l.created_at > now() - interval '15 minutes';
  IF erradas >= 10 THEN RETURN QUERY SELECT 'bloqueado'::text, NULL::uuid, NULL::text, NULL::bigint; RETURN; END IF;
  UPDATE login_challenges l SET attempts = l.attempts + 1 WHERE l.id = c.id;
  RETURN QUERY SELECT 'ok'::text, u.id, private.pii_dec(u.mfa_secret_enc), u.mfa_last_step FROM users u
    WHERE u.id = c.user_id AND u.active AND u.mfa_secret_enc IS NOT NULL;
END $$;

-- 3) Código certo: encerra o desafio e queima o código (p_step) ou o código de recuperação (p_recovery). Falso = já usado.
CREATE FUNCTION auth_mfa_done(p_token_hash text, p_step bigint, p_recovery text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c login_challenges; n int;
BEGIN
  SELECT * INTO c FROM login_challenges l WHERE l.token_hash = p_token_hash AND l.done_at IS NULL AND l.created_at > now() - interval '5 minutes' FOR UPDATE;
  IF c.id IS NULL THEN RETURN false; END IF;
  IF p_step IS NOT NULL THEN
    UPDATE users u SET mfa_last_step = p_step WHERE u.id = c.user_id AND coalesce(u.mfa_last_step, 0) < p_step;
  ELSE
    UPDATE user_recovery_codes r SET used_at = now() WHERE r.user_id = c.user_id AND r.code_hash = p_recovery AND r.used_at IS NULL AND r.revoked_at IS NULL;
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN false; END IF;
  UPDATE login_challenges l SET done_at = now() WHERE l.id = c.id;
  RETURN true;
END $$;

-- 4) A sessão passa a dizer se falta cadastrar a segunda etapa exigida pelo hospital (o login pelo provedor não conta: ele tem a dele).
DROP FUNCTION auth_session(text, int);
CREATE FUNCTION auth_session(p_token_hash text, p_idle_minutes int)
RETURNS TABLE (session_id uuid, user_id uuid, tenant_id uuid, role api_role, user_name text, email text,
               must_change_password boolean, tenant_name text, tenant_timezone text, licenses jsonb, settings jsonb, mfa_pending boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY
  UPDATE user_sessions s SET last_seen_at = CASE WHEN s.last_seen_at < now() - interval '1 minute' THEN now() ELSE s.last_seen_at END
    FROM users u, tenants t
   WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > now()
     AND s.last_seen_at > now() - make_interval(mins => p_idle_minutes)
     AND u.id = s.user_id AND u.active AND t.id = s.tenant_id AND t.active
  RETURNING s.id, u.id, u.tenant_id, u.role, u.name, u.email, u.must_change_password AND NOT s.via_sso, t.name, t.timezone, t.licenses, t.settings,
            NOT s.via_sso AND u.mfa_enabled_at IS NULL AND EXISTS (SELECT 1 FROM login_policies p WHERE p.tenant_id = u.tenant_id
              AND (p.mfa_required = 'todos' OR (p.mfa_required = 'admin' AND u.role IN ('admin','suporte'))));
END $$;

REVOKE ALL ON FUNCTION auth_mfa_begin(uuid, text), auth_mfa_try(text), auth_mfa_done(text, bigint, text), auth_session(text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_mfa_begin(uuid, text), auth_mfa_try(text), auth_mfa_done(text, bigint, text), auth_session(text, int) TO ligasystem_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON user_recovery_codes, login_policies, login_challenges FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION auth_mfa_begin(uuid, text), auth_mfa_try(text), auth_mfa_done(text, bigint, text), auth_session(text, int) FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------------ troca da chave de cifra: todas as colunas *_enc
-- A versão anterior listava as tabelas uma a uma e tinha ficado sem patient_payers, service_invoices e import_rows: depois da troca,
-- esses dados não abririam mais. Agora as colunas vêm do catálogo (bytea terminada em _enc; o hash é a coluna _hash de mesmo nome).
CREATE OR REPLACE FUNCTION private.pii_rotacionar() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  antiga text := private.pii_key();
  nova text := encode(extensions.gen_random_bytes(32), 'base64');
  c record; n int; total int := 0; sid uuid;
BEGIN
  FOR c IN
    SELECT k.relname AS tab, a.attname AS col, (SELECT h.attname FROM pg_attribute h WHERE h.attrelid = k.oid AND NOT h.attisdropped
             AND h.attname = regexp_replace(a.attname, '_enc$', '_hash')) AS hash
      FROM pg_attribute a JOIN pg_class k ON k.oid = a.attrelid JOIN pg_namespace s ON s.oid = k.relnamespace
     WHERE s.nspname = 'public' AND k.relkind IN ('r','p') AND NOT k.relispartition AND NOT a.attisdropped
       AND a.atttypid = 'bytea'::regtype AND a.attname LIKE '%\_enc' ORDER BY 1, 2
  LOOP
    EXECUTE format('LOCK TABLE public.%I IN SHARE ROW EXCLUSIVE MODE', c.tab);
    EXECUTE format('UPDATE public.%1$I SET %2$I = extensions.pgp_sym_encrypt(extensions.pgp_sym_decrypt(%2$I, $1), $2, ''cipher-algo=aes256, s2k-mode=1'')%3$s WHERE %2$I IS NOT NULL',
      c.tab, c.col, CASE WHEN c.hash IS NULL THEN '' ELSE format(', %I = encode(extensions.hmac(extensions.pgp_sym_decrypt(%I, $1), ''busca:'' || $2, ''sha256''), ''hex'')', c.hash, c.col) END)
      USING antiga, nova;
    GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  END LOOP;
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
  SELECT t.id, 'pii_key', 'ligasystem_pii_key', 'chave_trocada', 'sistema', 'sistema', session_user, jsonb_build_object('pacientes', n, 'valores', total)
    FROM public.tenants t;
  RETURN jsonb_build_object('pacientes', n, 'valores', total, 'trocada_em', now());
END $$;
REVOKE ALL ON FUNCTION private.pii_rotacionar() FROM PUBLIC;

-- Um pedido de ligação já encerrado também impedia a troca da chave (o gatilho recusava qualquer mudança nele, até a de cifra pelo dono).
CREATE OR REPLACE FUNCTION callback_requests_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE cifra text[] := ARRAY['phone_enc','phone_hash'];
        mutaveis text[] := ARRAY['status','attempts','last_attempt_at','outcome_note','closed_at','closed_by'] || cifra;
        dono boolean := current_user IN ('postgres', 'ligasystem_owner');
BEGIN
  IF dono AND (to_jsonb(NEW) - cifra) = (to_jsonb(OLD) - cifra) THEN RETURN NEW; END IF;   -- só a cifra muda: troca da chave
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'aberto' OR NEW.attempts < OLD.attempts
     OR ((NEW.phone_enc IS DISTINCT FROM OLD.phone_enc OR NEW.phone_hash IS DISTINCT FROM OLD.phone_hash) AND NOT dono) THEN
    RAISE EXCEPTION 'pedido de ligação encerrado ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
