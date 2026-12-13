-- =====================================================================================
-- 162 · Orientações pós-procedimento (ADR-176)
-- Texto de cuidados por procedimento (o que fazer, sinais de alerta e contato), enviado pelo WhatsApp quando o
-- atendimento é realizado; a recepção pode reenviar. Uma orientação ativa por procedimento; só é desativada.
-- Cada envio fica registrado (o automático, uma vez por atendimento).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS aftercare_instructions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  title              text NOT NULL CHECK (length(title) BETWEEN 3 AND 80),
  body               text NOT NULL CHECK (length(body) BETWEEN 10 AND 1500),
  warning_signs      text CHECK (warning_signs IS NULL OR length(warning_signs) BETWEEN 3 AND 600),
  contact            text CHECK (contact IS NULL OR length(contact) BETWEEN 3 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS aftercare_instructions_ativa_uq ON aftercare_instructions (tenant_id, procedure_id) WHERE active;

CREATE TABLE IF NOT EXISTS aftercare_sends (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  instruction_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  mode               text NOT NULL CHECK (mode IN ('automatico','manual')),
  delivered          boolean NOT NULL,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, instruction_id) REFERENCES aftercare_instructions(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS aftercare_sends_auto_uq ON aftercare_sends (tenant_id, appointment_id) WHERE mode = 'automatico';
CREATE INDEX IF NOT EXISTS aftercare_sends_appointment_idx ON aftercare_sends (appointment_id);

CREATE OR REPLACE FUNCTION aftercare_instructions_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'orientação pós-procedimento não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aftercare_instructions_guarda ON aftercare_instructions;
CREATE TRIGGER aftercare_instructions_guarda BEFORE UPDATE ON aftercare_instructions FOR EACH ROW EXECUTE FUNCTION aftercare_instructions_guarda();

CREATE OR REPLACE FUNCTION aftercare_sends_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY[]::text[];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR TRUE THEN
    RAISE EXCEPTION 'envio de orientação não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aftercare_sends_guarda ON aftercare_sends;
CREATE TRIGGER aftercare_sends_guarda BEFORE UPDATE ON aftercare_sends FOR EACH ROW EXECUTE FUNCTION aftercare_sends_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['aftercare_instructions', 'aftercare_sends'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON aftercare_instructions, aftercare_sends TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON aftercare_instructions, aftercare_sends FROM %I', r);
    END IF;
  END LOOP;
END $$;
