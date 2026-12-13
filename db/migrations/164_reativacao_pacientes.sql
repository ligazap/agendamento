-- =====================================================================================
-- 164 · Reativação de pacientes sem retorno (ADR-178)
-- Convite pelo WhatsApp a quem não tem atendimento realizado há N meses (geral ou na especialidade) e nada marcado:
-- sem oposição LGPD a mensagens não essenciais, sem óbito e sem convite nos últimos 90 dias. Cada convite fica
-- registrado, para medir quem voltou a agendar.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS reactivation_invitations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  specialty_id       uuid,
  months             integer NOT NULL CHECK (months BETWEEN 3 AND 60),
  last_visit         date NOT NULL,
  sent_by            text NOT NULL,
  sent_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS reactivation_invitations_patient_idx ON reactivation_invitations (patient_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS reactivation_invitations_sent_idx ON reactivation_invitations (tenant_id, sent_at DESC);

CREATE OR REPLACE FUNCTION reactivation_invitations_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY[]::text[];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR TRUE THEN
    RAISE EXCEPTION 'convite de reativação não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reactivation_invitations_guarda ON reactivation_invitations;
CREATE TRIGGER reactivation_invitations_guarda BEFORE UPDATE ON reactivation_invitations FOR EACH ROW EXECUTE FUNCTION reactivation_invitations_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['reactivation_invitations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON reactivation_invitations TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON reactivation_invitations FROM %I', r);
    END IF;
  END LOOP;
END $$;
