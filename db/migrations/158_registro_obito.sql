-- =====================================================================================
-- 158 · Registro de óbito (ADR-172)
-- A recepção registra o óbito do paciente: o sistema cancela a agenda futura, a fila de espera, os retornos e as
-- consultas de resultado abertas, revoga o link do portal, para as mensagens e bloqueia novos agendamentos. Um registro
-- ativo por paciente; só o administrador anula um registro feito por engano (a anulação é final).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS patient_deaths (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  death_date         date NOT NULL,
  source             text NOT NULL CHECK (source IN ('familia','hospital','declaracao_obito','outro')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 300),
  summary            jsonb NOT NULL DEFAULT '{}',
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  revoked_at         timestamptz,
  revoked_by         text,
  revoke_reason      text CHECK (revoke_reason IS NULL OR length(revoke_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL) = (revoke_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_deaths_ativo_uq ON patient_deaths (tenant_id, patient_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS patient_deaths_patient_idx ON patient_deaths (patient_id);

CREATE OR REPLACE FUNCTION patient_deaths_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['revoked_at','revoked_by','revoke_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'registro de óbito não pode ser alterado: anule e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS patient_deaths_guarda ON patient_deaths;
CREATE TRIGGER patient_deaths_guarda BEFORE UPDATE ON patient_deaths FOR EACH ROW EXECUTE FUNCTION patient_deaths_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['patient_deaths'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON patient_deaths TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON patient_deaths FROM %I', r);
    END IF;
  END LOOP;
END $$;
