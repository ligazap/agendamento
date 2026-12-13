-- =====================================================================================
-- 153 · Consulta de resultado (ADR-167)
-- Laudo de exame liberado abre a pendência da consulta para o resultado (regra por exame, ou geral), com prazo em
-- dias. A situação (pendente, atrasada, agendada, realizada) vem da agenda: uma consulta do procedimento da regra marcada
-- depois da liberação cumpre a pendência; cancelada ou com falta, a pendência volta. A recepção pode dispensar com motivo.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS result_consult_rules (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  exam_procedure_id     uuid,
  consult_procedure_id  uuid NOT NULL,
  days                  integer NOT NULL CHECK (days BETWEEN 1 AND 90),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, exam_procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, consult_procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS result_consult_rules_ativa_uq ON result_consult_rules (tenant_id, coalesce(exam_procedure_id, '00000000-0000-0000-0000-000000000000')) WHERE active;
CREATE INDEX IF NOT EXISTS result_consult_rules_consult_idx ON result_consult_rules (consult_procedure_id);

CREATE TABLE IF NOT EXISTS result_consults (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  patient_id            uuid NOT NULL,
  exam_appointment_id   uuid NOT NULL,
  rule_id               uuid NOT NULL,
  consult_procedure_id  uuid NOT NULL,
  released_at           timestamptz NOT NULL,
  due_date              date NOT NULL,
  critical              boolean NOT NULL DEFAULT false,
  status                text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','dispensada')),
  dismissed_at          timestamptz,
  dismissed_by          text,
  dismiss_reason        text CHECK (dismiss_reason IS NULL OR length(dismiss_reason) BETWEEN 5 AND 300),
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, exam_appointment_id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, exam_appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, rule_id) REFERENCES result_consult_rules(tenant_id, id),
  FOREIGN KEY (tenant_id, consult_procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK ((status = 'dispensada') = (dismissed_at IS NOT NULL) AND (dismissed_at IS NULL) = (dismissed_by IS NULL) AND (dismissed_at IS NULL) = (dismiss_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS result_consults_patient_idx ON result_consults (patient_id);
CREATE INDEX IF NOT EXISTS result_consults_rule_idx ON result_consults (rule_id);
CREATE INDEX IF NOT EXISTS result_consults_consult_idx ON result_consults (consult_procedure_id);
CREATE INDEX IF NOT EXISTS result_consults_abertas_idx ON result_consults (due_date) WHERE status = 'aberta';

CREATE OR REPLACE FUNCTION result_consult_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra de consulta de resultado não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS result_consult_rules_guarda ON result_consult_rules;
CREATE TRIGGER result_consult_rules_guarda BEFORE UPDATE ON result_consult_rules FOR EACH ROW EXECUTE FUNCTION result_consult_rules_guarda();

CREATE OR REPLACE FUNCTION result_consults_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','dismissed_at','dismissed_by','dismiss_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'aberta' THEN
    RAISE EXCEPTION 'pendência de consulta de resultado não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS result_consults_guarda ON result_consults;
CREATE TRIGGER result_consults_guarda BEFORE UPDATE ON result_consults FOR EACH ROW EXECUTE FUNCTION result_consults_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['result_consult_rules', 'result_consults'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON result_consult_rules, result_consults TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON result_consult_rules, result_consults FROM %I', r);
    END IF;
  END LOOP;
END $$;
