-- =====================================================================================
-- 183 · Convite de agendamento (ADR-199)
-- A recepção convida o paciente a marcar um procedimento (consulta ou exame que o portal marca) até uma data: o
-- convite gera o link do portal e vai pelo WhatsApp (booking.invitation). No portal, o convite aparece com o atalho
-- para os horários; marcado o procedimento, o convite fica "agendado". Só é cancelado.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS booking_invites (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  procedure_id       uuid NOT NULL,
  note               text CHECK (note IS NULL OR length(note) <= 300),
  valid_until        date NOT NULL,
  portal_link_id     uuid,
  sent_at            timestamptz,
  status             text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','agendado','cancelado')),
  appointment_id     uuid,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  cancelled_at       timestamptz,
  cancelled_by       text,
  cancel_reason      text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'agendado') = (appointment_id IS NOT NULL)),
  CHECK ((status = 'cancelado') = (cancelled_at IS NOT NULL) AND (cancelled_at IS NULL) = (cancelled_by IS NULL)
         AND (cancelled_at IS NULL) = (cancel_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS booking_invites_pendente_uq ON booking_invites (tenant_id, patient_id, procedure_id) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS booking_invites_lista_idx ON booking_invites (tenant_id, created_at DESC);

CREATE OR REPLACE FUNCTION booking_invites_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','appointment_id','cancelled_at','cancelled_by','cancel_reason','sent_at','portal_link_id'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'pendente' THEN
    RAISE EXCEPTION 'convite de agendamento não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS booking_invites_guarda ON booking_invites;
CREATE TRIGGER booking_invites_guarda BEFORE UPDATE ON booking_invites FOR EACH ROW EXECUTE FUNCTION booking_invites_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['booking_invites'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON booking_invites TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['booking_invites'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
