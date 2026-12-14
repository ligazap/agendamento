-- =====================================================================================
-- 129 · Plano de ciclos de quimioterapia (ADR-141)
-- O protocolo terapêutico ganha o intervalo do ciclo (dias) e os dias de aplicação (D1, D8, D15...), definidos pela
-- farmácia. O plano por paciente agenda N ciclos de uma vez nos horários livres (poltrona ou leito), perto do horário
-- preferido; dia sem horário passa para o seguinte. Adiar um ciclo remarca ele e os seguintes. Encerrar cancela os
-- agendamentos futuros. O agendamento guarda o plano e o dia do ciclo.
-- =====================================================================================
ALTER TABLE therapy_protocols ADD COLUMN IF NOT EXISTS cycle_days integer CHECK (cycle_days IS NULL OR cycle_days BETWEEN 7 AND 84);
ALTER TABLE therapy_protocols ADD COLUMN IF NOT EXISTS application_days integer[] NOT NULL DEFAULT '{1}'
  CHECK (cardinality(application_days) BETWEEN 1 AND 7 AND 1 = application_days[1] AND 0 < ALL(application_days) AND 84 >= ALL(application_days));

CREATE TABLE IF NOT EXISTS chemo_cycle_plans (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^CIC-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  protocol_id        uuid NOT NULL,
  cycles             integer NOT NULL CHECK (cycles BETWEEN 1 AND 24),
  first_cycle        integer NOT NULL DEFAULT 1 CHECK (first_cycle BETWEEN 1 AND 99),
  cycle_days         integer NOT NULL CHECK (cycle_days BETWEEN 7 AND 84),
  application_days   integer[] NOT NULL,
  start_date         date NOT NULL,
  preferred_time     time NOT NULL,
  notes              text CHECK (notes IS NULL OR length(notes) <= 500),
  status             text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrado')),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  closed_by          text,
  close_reason       text CHECK (close_reason IS NULL OR length(close_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, protocol_id) REFERENCES therapy_protocols(tenant_id, id),
  CHECK ((status = 'encerrado') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS chemo_cycle_plans_patient_idx ON chemo_cycle_plans (tenant_id, patient_id, status);
CREATE INDEX IF NOT EXISTS chemo_cycle_plans_protocol_idx ON chemo_cycle_plans (protocol_id);

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS cycle_plan_id uuid;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS cycle_day integer CHECK (cycle_day IS NULL OR cycle_day BETWEEN 1 AND 84);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_cycle_plan_fk') THEN
    ALTER TABLE appointments ADD CONSTRAINT appointments_cycle_plan_fk FOREIGN KEY (tenant_id, cycle_plan_id) REFERENCES chemo_cycle_plans(tenant_id, id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS appointments_cycle_plan_idx ON appointments (cycle_plan_id) WHERE cycle_plan_id IS NOT NULL;

CREATE OR REPLACE FUNCTION chemo_cycle_plans_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','closed_at','closed_by','close_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status = 'encerrado' THEN
    RAISE EXCEPTION 'plano de ciclos não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS chemo_cycle_plans_guarda ON chemo_cycle_plans;
CREATE TRIGGER chemo_cycle_plans_guarda BEFORE UPDATE ON chemo_cycle_plans FOR EACH ROW EXECUTE FUNCTION chemo_cycle_plans_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['chemo_cycle_plans'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON chemo_cycle_plans TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON chemo_cycle_plans FROM %I', r);
    END IF;
  END LOOP;
END $$;
