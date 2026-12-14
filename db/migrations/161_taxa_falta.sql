-- =====================================================================================
-- 161 · Taxa de falta e cancelamento tardio (ADR-175)
-- Política por procedimento (ou geral) para o atendimento particular: a falta, ou o cancelamento com menos de N horas,
-- gera uma taxa para o paciente, que entra na pendência financeira. A recepção recebe ou isenta com motivo; fechada, a
-- taxa não muda. Cancelamento por motivo do hospital ou clínico não gera taxa. A política só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS no_show_fee_policies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid,
  late_cancel_hours  integer NOT NULL CHECK (late_cancel_hours BETWEEN 1 AND 168),
  late_cancel_amount numeric(10,2) NOT NULL CHECK (late_cancel_amount >= 0),
  no_show_amount     numeric(10,2) NOT NULL CHECK (no_show_amount >= 0),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (late_cancel_amount > 0 OR no_show_amount > 0),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS no_show_fee_policies_ativa_uq ON no_show_fee_policies (tenant_id, coalesce(procedure_id, '00000000-0000-0000-0000-000000000000')) WHERE active;

CREATE TABLE IF NOT EXISTS appointment_fees (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  policy_id          uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('falta','cancelamento_tardio')),
  amount             numeric(10,2) NOT NULL CHECK (amount > 0),
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','paga','isenta')),
  paid_at            timestamptz,
  payment_method     text CHECK (payment_method IS NULL OR payment_method IN ('dinheiro','pix','cartao','boleto')),
  closed_by          text,
  waive_reason       text CHECK (waive_reason IS NULL OR length(waive_reason) BETWEEN 5 AND 300),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, policy_id) REFERENCES no_show_fee_policies(tenant_id, id),
  CHECK ((status = 'paga') = (paid_at IS NOT NULL) AND (paid_at IS NULL) = (payment_method IS NULL)),
  CHECK ((status = 'isenta') = (waive_reason IS NOT NULL)),
  CHECK ((status = 'pendente') = (closed_by IS NULL))
);
CREATE INDEX IF NOT EXISTS appointment_fees_patient_idx ON appointment_fees (patient_id) WHERE status = 'pendente';

CREATE OR REPLACE FUNCTION no_show_fee_policies_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'política de taxa não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS no_show_fee_policies_guarda ON no_show_fee_policies;
CREATE TRIGGER no_show_fee_policies_guarda BEFORE UPDATE ON no_show_fee_policies FOR EACH ROW EXECUTE FUNCTION no_show_fee_policies_guarda();

CREATE OR REPLACE FUNCTION appointment_fees_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','paid_at','payment_method','closed_by','waive_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'pendente' THEN
    RAISE EXCEPTION 'taxa não pode ser alterada depois de recebida ou isenta' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS appointment_fees_guarda ON appointment_fees;
CREATE TRIGGER appointment_fees_guarda BEFORE UPDATE ON appointment_fees FOR EACH ROW EXECUTE FUNCTION appointment_fees_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['no_show_fee_policies', 'appointment_fees'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON no_show_fee_policies, appointment_fees TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON no_show_fee_policies, appointment_fees FROM %I', r);
    END IF;
  END LOOP;
END $$;
