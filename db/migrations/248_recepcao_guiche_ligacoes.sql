-- =====================================================================================
-- 248 · Recepção: ligações, modelos, documentos, cadastro e guichês (ADR-567 a 577)
--  - reception_calls: ligações recebidas pela recepção, com motivo e desfecho (ADR-567).
--  - message_templates: modelos de mensagem com variáveis para o WhatsApp manual (ADR-568).
--  - patient_messages.kind ganha 'nao_chegou' e 'modelo' (ADR-570, 568).
--  - patients_data: contato conferido (ADR-573) e agendamento restrito à equipe (ADR-574).
--  - procedure_required_docs e appointment_doc_checks: documentos que o paciente traz (ADR-572).
--  - reception_desks e reception_desk_settings: guichês e a etapa do guichê na fila (ADR-575);
--    queue_tickets ganha a etapa do guichê (mesma senha).
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS reception_calls (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  patient_id     uuid,
  appointment_id uuid,
  caller_name    text CHECK (caller_name IS NULL OR length(btrim(caller_name)) BETWEEN 2 AND 80),
  phone_last4    text CHECK (phone_last4 IS NULL OR phone_last4 ~ '^\d{4}$'),
  reason         text NOT NULL CHECK (reason IN ('agendar','remarcar','cancelar','confirmar','duvida','resultado','financeiro','reclamacao','outro')),
  outcome        text NOT NULL CHECK (outcome IN ('resolvido','agendado','remarcado','cancelado','retornar','transferido','sem_solucao')),
  note           text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 2 AND 300),
  duration_s     integer CHECK (duration_s IS NULL OR duration_s BETWEEN 1 AND 7200),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS reception_calls_idx ON reception_calls (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS message_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 60),
  category    text NOT NULL CHECK (category IN ('agendamento','confirmacao','preparo','documentos','financeiro','geral')),
  body        text NOT NULL CHECK (length(btrim(body)) BETWEEN 10 AND 1000),
  active      boolean NOT NULL DEFAULT true,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS message_templates_ux ON message_templates (tenant_id, lower(name));

DO $$ BEGIN
  ALTER TABLE patient_messages DROP CONSTRAINT IF EXISTS patient_messages_kind_check;
  ALTER TABLE patient_messages ADD CONSTRAINT patient_messages_kind_check
    CHECK (kind IN ('carteirinha','aniversario','atraso','kit','nao_chegou','modelo','outro'));
END $$;

ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS contact_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS contact_checked_by text,
  ADD COLUMN IF NOT EXISTS booking_restricted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS booking_restricted_reason text,
  ADD COLUMN IF NOT EXISTS booking_restricted_by text,
  ADD COLUMN IF NOT EXISTS booking_restricted_at timestamptz;
DO $$ BEGIN
  ALTER TABLE patients_data DROP CONSTRAINT IF EXISTS patients_data_contact_checked_chk;
  ALTER TABLE patients_data ADD CONSTRAINT patients_data_contact_checked_chk CHECK ((contact_checked_at IS NULL) = (contact_checked_by IS NULL));
  ALTER TABLE patients_data DROP CONSTRAINT IF EXISTS patients_data_booking_restricted_chk;
  ALTER TABLE patients_data ADD CONSTRAINT patients_data_booking_restricted_chk CHECK (
    booking_restricted = (booking_restricted_reason IS NOT NULL)
    AND (booking_restricted_reason IS NULL OR length(btrim(booking_restricted_reason)) BETWEEN 5 AND 300)
    AND (booking_restricted_at IS NULL) = (booking_restricted_by IS NULL));
END $$;

CREATE TABLE IF NOT EXISTS procedure_required_docs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  procedure_id  uuid NOT NULL,
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 80),
  mandatory     boolean NOT NULL DEFAULT true,
  active        boolean NOT NULL DEFAULT true,
  updated_by    text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS procedure_required_docs_ux ON procedure_required_docs (tenant_id, procedure_id, lower(name));

CREATE TABLE IF NOT EXISTS appointment_doc_checks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  appointment_id uuid NOT NULL,
  doc_id         uuid NOT NULL,
  delivered      boolean NOT NULL,
  checked_by     text NOT NULL,
  checked_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id),
  FOREIGN KEY (tenant_id, doc_id) REFERENCES procedure_required_docs (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS appointment_doc_checks_ux ON appointment_doc_checks (tenant_id, appointment_id, doc_id);

CREATE TABLE IF NOT EXISTS reception_desks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 30),
  active      boolean NOT NULL DEFAULT true,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS reception_desks_ux ON reception_desks (tenant_id, lower(name)) WHERE active;

CREATE TABLE IF NOT EXISTS reception_desk_settings (
  tenant_id   uuid PRIMARY KEY REFERENCES tenants(id),
  enabled     boolean NOT NULL DEFAULT false,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS desk_stage text,
  ADD COLUMN IF NOT EXISTS desk_id uuid,
  ADD COLUMN IF NOT EXISTS desk_called_at timestamptz,
  ADD COLUMN IF NOT EXISTS desk_first_called_at timestamptz,
  ADD COLUMN IF NOT EXISTS desk_call_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS desk_called_by text,
  ADD COLUMN IF NOT EXISTS desk_released_at timestamptz,
  ADD COLUMN IF NOT EXISTS desk_released_by text;
DO $$ BEGIN
  ALTER TABLE queue_tickets DROP CONSTRAINT IF EXISTS queue_tickets_desk_chk;
  ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_desk_chk CHECK (
    (desk_stage IS NULL OR desk_stage IN ('guiche','chamado','liberado'))
    AND (desk_stage IS DISTINCT FROM 'chamado' OR (desk_id IS NOT NULL AND desk_called_at IS NOT NULL))
    AND (desk_stage IS DISTINCT FROM 'liberado' OR desk_released_at IS NOT NULL));
  ALTER TABLE queue_tickets DROP CONSTRAINT IF EXISTS queue_tickets_desk_fk;
  ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_desk_fk FOREIGN KEY (tenant_id, desk_id) REFERENCES reception_desks (tenant_id, id);
END $$;
CREATE INDEX IF NOT EXISTS queue_tickets_desk_idx ON queue_tickets (tenant_id, day, desk_stage) WHERE desk_stage IN ('guiche','chamado');

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['reception_calls','message_templates','procedure_required_docs','appointment_doc_checks','reception_desks','reception_desk_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
