-- =====================================================================================
-- 199 · Consulta por valor crítico (ADR-216)
-- Com a configuração ativa, a comunicação de um valor crítico do laboratório abre a pendência de uma consulta do paciente
-- no prazo (24 a 168 horas) com o procedimento escolhido, e o paciente recebe um aviso neutro (lab.critical_followup),
-- sem o exame nem o valor. A recepção marca a consulta no painel; a marcada por outro caminho é reconhecida; ou dispensa.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS critical_followup_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  due_hours          integer NOT NULL DEFAULT 72 CHECK (due_hours BETWEEN 24 AND 168),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS critical_followup_settings_ativa_uq ON critical_followup_settings (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS critical_result_followups (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  lab_result_id      uuid NOT NULL,
  order_id           uuid NOT NULL,
  patient_id         uuid NOT NULL,
  requester_id       uuid,
  procedure_id       uuid NOT NULL,
  due_at             timestamptz NOT NULL,
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'agendado', 'dispensado')),
  appointment_id     uuid,
  reason             text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 300),
  opened_by          text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  closed_by          text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, lab_result_id),
  FOREIGN KEY (tenant_id, lab_result_id) REFERENCES lab_results(tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES lab_orders(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'pendente') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL)),
  CHECK ((status = 'agendado') = (appointment_id IS NOT NULL)),
  CHECK ((status = 'dispensado') = (reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS critical_result_followups_pend_ix ON critical_result_followups (tenant_id, due_at) WHERE status = 'pendente';

CREATE OR REPLACE FUNCTION critical_followup_settings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['active','deactivated_at','deactivated_by']) <> (to_jsonb(OLD) - ARRAY['active','deactivated_at','deactivated_by'])
     OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'configuração de consulta por valor crítico só pode ser desativada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS critical_followup_settings_guarda ON critical_followup_settings;
CREATE TRIGGER critical_followup_settings_guarda BEFORE UPDATE ON critical_followup_settings FOR EACH ROW EXECUTE FUNCTION critical_followup_settings_guarda();

CREATE OR REPLACE FUNCTION critical_result_followups_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'pendente' OR NEW.lab_result_id <> OLD.lab_result_id OR NEW.patient_id <> OLD.patient_id OR NEW.tenant_id <> OLD.tenant_id
     OR NEW.due_at <> OLD.due_at OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'consulta por valor crítico encerrada ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS critical_result_followups_guarda ON critical_result_followups;
CREATE TRIGGER critical_result_followups_guarda BEFORE UPDATE ON critical_result_followups FOR EACH ROW EXECUTE FUNCTION critical_result_followups_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['critical_followup_settings', 'critical_result_followups'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON critical_followup_settings, critical_result_followups TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['critical_followup_settings', 'critical_result_followups'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
