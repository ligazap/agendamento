-- =====================================================================================
-- 152 · Responsável pelo paciente (ADR-166)
-- Responsável por menor, curatelado ou paciente que depende de outra pessoa: nome, parentesco, telefone (cifrado e com
-- hash de busca, como o do paciente: ADR-058) e se recebe as mensagens. O bot identifica o paciente pelo telefone do
-- responsável (pedindo o CPF do paciente) e aceita esse telefone nas ações sobre os agendamentos dele. O responsável só é
-- revogado. A troca da chave de cifra também cifra de novo estes telefones.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS patient_guardians (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  name               text NOT NULL CHECK (length(name) BETWEEN 3 AND 120),
  relationship       text NOT NULL CHECK (relationship IN ('mae','pai','tutor','curador','conjuge','filho','irmao','outro')),
  legal_guardian     boolean NOT NULL DEFAULT false,
  receives_messages  boolean NOT NULL DEFAULT true,
  phone_enc          bytea NOT NULL,
  phone_hash         text NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  revoked_at         timestamptz,
  revoked_by         text,
  revoke_reason      text CHECK (revoke_reason IS NULL OR length(revoke_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (active = (revoked_at IS NULL) AND (revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL) = (revoke_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_guardians_ativo_uq ON patient_guardians (tenant_id, patient_id, phone_hash) WHERE active;
CREATE INDEX IF NOT EXISTS patient_guardians_phone_idx ON patient_guardians (phone_hash) WHERE active;
CREATE INDEX IF NOT EXISTS patient_guardians_patient_idx ON patient_guardians (patient_id);

CREATE OR REPLACE FUNCTION patient_guardians_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','revoked_at','revoked_by','revoke_reason','phone_enc','phone_hash'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR (NOT OLD.active OR NEW.phone_hash IS DISTINCT FROM OLD.phone_hash OR NEW.phone_enc IS DISTINCT FROM OLD.phone_enc) AND current_user NOT IN ('postgres', 'ligasystem_owner') THEN
    RAISE EXCEPTION 'responsável não pode ser alterado: revogue e cadastre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS patient_guardians_guarda ON patient_guardians;
CREATE TRIGGER patient_guardians_guarda BEFORE UPDATE ON patient_guardians FOR EACH ROW EXECUTE FUNCTION patient_guardians_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['patient_guardians'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON patient_guardians TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON patient_guardians FROM %I', r);
    END IF;
  END LOOP;
END $$;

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
