-- =====================================================================================
-- 192 · Retorno pós-alta (ADR-209)
-- Regra por especialidade da internação: na alta, o paciente precisa de uma consulta de retorno (procedimento) em até N
-- dias. A alta abre a pendência, avisa o paciente pelo WhatsApp e entra no painel; a pendência fecha quando a consulta é
-- marcada (por aqui ou por qualquer outro caminho) ou é dispensada com o motivo. Regra só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS discharge_followup_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  specialty_id       uuid NOT NULL,
  procedure_id       uuid NOT NULL,                 -- consulta de retorno a marcar
  days               integer NOT NULL CHECK (days BETWEEN 1 AND 90),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS discharge_followup_rules_ativa_uq ON discharge_followup_rules (tenant_id, specialty_id) WHERE active;

CREATE TABLE IF NOT EXISTS discharge_followups (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id),
  bed_reservation_id   uuid NOT NULL REFERENCES bed_reservations(id),
  origin_appointment_id uuid NOT NULL,
  patient_id           uuid NOT NULL,
  rule_id              uuid NOT NULL,
  procedure_id         uuid NOT NULL,
  discharged_at        timestamptz NOT NULL,
  due_date             date NOT NULL,
  status               text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'agendado', 'dispensado')),
  appointment_id       uuid,
  dismiss_reason       text CHECK (dismiss_reason IS NULL OR length(dismiss_reason) BETWEEN 3 AND 300),
  closed_at            timestamptz,
  closed_by            text,
  notified             boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, bed_reservation_id),
  FOREIGN KEY (tenant_id, origin_appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, rule_id) REFERENCES discharge_followup_rules(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'agendado') = (appointment_id IS NOT NULL)),
  CHECK ((status = 'dispensado') = (dismiss_reason IS NOT NULL)),
  CHECK ((status = 'pendente') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL))
);
CREATE INDEX IF NOT EXISTS discharge_followups_sit_idx ON discharge_followups (tenant_id, status, due_date);
CREATE INDEX IF NOT EXISTS discharge_followups_paciente_idx ON discharge_followups (tenant_id, patient_id);

CREATE OR REPLACE FUNCTION discharge_followup_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['active','deactivated_at','deactivated_by']) <> (to_jsonb(OLD) - ARRAY['active','deactivated_at','deactivated_by'])
     OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'regra de retorno pós-alta só pode ser desativada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS discharge_followup_rules_guarda ON discharge_followup_rules;
CREATE TRIGGER discharge_followup_rules_guarda BEFORE UPDATE ON discharge_followup_rules FOR EACH ROW EXECUTE FUNCTION discharge_followup_rules_guarda();

CREATE OR REPLACE FUNCTION discharge_followups_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','appointment_id','dismiss_reason','closed_at','closed_by','notified'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis)
     OR (OLD.status <> 'pendente' AND (to_jsonb(NEW) - 'notified') <> (to_jsonb(OLD) - 'notified'))
     OR (OLD.notified AND NOT NEW.notified) THEN
    RAISE EXCEPTION 'retorno pós-alta encerrado ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS discharge_followups_guarda ON discharge_followups;
CREATE TRIGGER discharge_followups_guarda BEFORE UPDATE ON discharge_followups FOR EACH ROW EXECUTE FUNCTION discharge_followups_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['discharge_followup_rules', 'discharge_followups'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON discharge_followup_rules, discharge_followups TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['discharge_followup_rules', 'discharge_followups'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
