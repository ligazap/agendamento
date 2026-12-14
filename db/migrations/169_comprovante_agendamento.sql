-- =====================================================================================
-- 169 · Comprovante de agendamento (ADR-183)
-- Comprovante do agendamento (um por agendamento), com texto congelado (hash) e código de verificação: qualquer
-- pessoa confere em /verificar se o agendamento existe e segue de pé, sem dado clínico (nem procedimento nem
-- profissional). A situação mostrada é a atual do agendamento (cancelado ou remarcado invalida o comprovante).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS appointment_receipts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^CMP-\d{4}-\d{6}$'),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  content            text NOT NULL CHECK (length(content) BETWEEN 20 AND 2000),
  content_sha256     text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  verification_code  text NOT NULL CHECK (verification_code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  issued_by          text NOT NULL,
  issued_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  UNIQUE (verification_code),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);

CREATE OR REPLACE FUNCTION appointment_receipts_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY[]::text[];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR TRUE THEN
    RAISE EXCEPTION 'comprovante emitido não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS appointment_receipts_guarda ON appointment_receipts;
CREATE TRIGGER appointment_receipts_guarda BEFORE UPDATE ON appointment_receipts FOR EACH ROW EXECUTE FUNCTION appointment_receipts_guarda();

-- conferência pública, sem login: do código ao comprovante e ao hospital
CREATE OR REPLACE FUNCTION appointment_receipt_lookup(p_code text)
RETURNS TABLE (receipt_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.id, r.tenant_id FROM appointment_receipts r JOIN tenants t ON t.id = r.tenant_id AND t.active WHERE r.verification_code = p_code
$$;
REVOKE ALL ON FUNCTION appointment_receipt_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION appointment_receipt_lookup(text) TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION appointment_receipt_lookup(text) FROM %I', r);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['appointment_receipts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON appointment_receipts TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON appointment_receipts FROM %I', r);
    END IF;
  END LOOP;
END $$;
