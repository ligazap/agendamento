-- =====================================================================================
-- 283 · Médicos encaminhadores e carta de retorno (ADR-694)
-- referring_physicians: quem encaminha de fora. patient_referrals: qual paciente veio por ele, quando e por quê.
-- referral_letters: a carta de retorno, congelada (hash e gatilho) e conferível em /verificar, sem dado clínico.
-- =====================================================================================
CREATE TABLE referring_physicians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 120),
  council text NOT NULL CHECK (council IN ('CRM','CRO','COREN','CRP','CREFITO','CRN','CRF','outro')),
  council_number text NOT NULL CHECK (council_number ~ '^[0-9A-Z./-]{2,20}$'),
  council_state text NOT NULL CHECK (council_state ~ '^[A-Z]{2}$'),
  specialty text CHECK (specialty IS NULL OR length(specialty) BETWEEN 2 AND 80),
  clinic text CHECK (clinic IS NULL OR length(clinic) BETWEEN 2 AND 120),
  city text CHECK (city IS NULL OR length(city) BETWEEN 2 AND 80),
  phone text CHECK (phone IS NULL OR phone ~ '^\+\d{10,15}$'),
  email text CHECK (email IS NULL OR length(email) <= 160),
  notes text CHECK (notes IS NULL OR length(notes) <= 500),
  active boolean NOT NULL DEFAULT true,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, council, council_number, council_state)
);

CREATE TABLE patient_referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  patient_id uuid NOT NULL,
  physician_id uuid NOT NULL,
  referred_on date NOT NULL,
  reason text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 300),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by text,
  cancel_reason text,
  UNIQUE (tenant_id, id),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancelled_at IS NULL) = (cancel_reason IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, physician_id) REFERENCES referring_physicians(tenant_id, id)
);
CREATE UNIQUE INDEX patient_referrals_uq ON patient_referrals (tenant_id, patient_id, physician_id, referred_on) WHERE cancelled_at IS NULL;
CREATE INDEX patient_referrals_medico_idx ON patient_referrals (tenant_id, physician_id, referred_on DESC);

CREATE TABLE referral_letters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  code text NOT NULL CHECK (code ~ '^CAR-\d{4}-\d{6}$'),
  referral_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  appointment_id uuid NOT NULL,
  professional_id uuid NOT NULL,
  professional_name text NOT NULL,
  professional_council text NOT NULL,
  recipient_name text NOT NULL,
  recipient_council text NOT NULL,
  cid text CHECK (cid IS NULL OR cid ~ '^[A-Z]\d{2}(\.\d{1,2})?$'),
  cid_authorized boolean NOT NULL DEFAULT false,
  content text NOT NULL CHECK (length(content) BETWEEN 40 AND 8000),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  verification_code text NOT NULL UNIQUE CHECK (verification_code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  issued_by text NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  sent_via text CHECK (sent_via IN ('entregue_ao_paciente','e_mail','correio','whatsapp','outro')),
  sent_at timestamptz,
  sent_by text,
  cancelled_at timestamptz,
  cancelled_by text,
  cancel_reason text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (cid IS NULL OR cid_authorized),
  CHECK ((sent_at IS NULL) = (sent_by IS NULL) AND (sent_at IS NULL) = (sent_via IS NULL)),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancelled_at IS NULL) = (cancel_reason IS NULL)),
  FOREIGN KEY (tenant_id, referral_id) REFERENCES patient_referrals(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX referral_letters_enc_idx ON referral_letters (tenant_id, referral_id);
CREATE INDEX referral_letters_pac_idx ON referral_letters (tenant_id, patient_id, issued_at DESC);
-- uma carta válida por encaminhamento e atendimento (para mudar, cancela e emite outra)
CREATE UNIQUE INDEX referral_letters_um_ativo_uq ON referral_letters (tenant_id, referral_id, appointment_id) WHERE cancelled_at IS NULL;

-- depois de emitida, só muda o envio (uma vez) e o cancelamento (uma vez)
CREATE FUNCTION referral_letters_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE livres text[] := ARRAY['sent_via','sent_at','sent_by','cancelled_at','cancelled_by','cancel_reason'];
BEGIN
  IF (to_jsonb(NEW) - livres) IS DISTINCT FROM (to_jsonb(OLD) - livres) THEN
    RAISE EXCEPTION 'carta de retorno emitida não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'carta de retorno já cancelada' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.sent_at IS NOT NULL AND (NEW.sent_at, NEW.sent_via, NEW.sent_by) IS DISTINCT FROM (OLD.sent_at, OLD.sent_via, OLD.sent_by) THEN
    RAISE EXCEPTION 'envio da carta já registrado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER referral_letters_imutavel BEFORE UPDATE ON referral_letters FOR EACH ROW EXECUTE FUNCTION referral_letters_imutavel();

-- conferência pública, sem login: do código à carta e ao hospital
CREATE FUNCTION referral_letter_lookup(p_code text) RETURNS TABLE (letter_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.id, l.tenant_id FROM referral_letters l JOIN tenants t ON t.id = l.tenant_id AND t.active WHERE l.verification_code = p_code
$$;
REVOKE ALL ON FUNCTION referral_letter_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION referral_letter_lookup(text) TO ligasystem_app;

ALTER TABLE referring_physicians ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE referral_letters ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON referring_physicians USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
CREATE POLICY tenant_isolation ON patient_referrals USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
CREATE POLICY tenant_isolation ON referral_letters USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT, UPDATE ON referring_physicians, patient_referrals, referral_letters TO ligasystem_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON referring_physicians, patient_referrals, referral_letters FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION referral_letter_lookup(text) FROM %I', r);
    END IF;
  END LOOP;
END $$;
