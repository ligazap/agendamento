-- =====================================================================================
-- 193 · Agenda durante a internação (ADR-210)
-- Paciente internado (reserva de leito ocupada) com consultas ou exames ambulatoriais marcados: cada um entra no painel
-- para a equipe decidir: manter (o paciente vai do leito, com ou sem transporte interno) ou liberar (cancela com o motivo
-- "paciente internado" e a vaga segue para a fila). A decisão é registrada uma vez por agendamento e não muda.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS inpatient_appointment_reviews (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id),
  appointment_id       uuid NOT NULL,
  bed_reservation_id   uuid NOT NULL REFERENCES bed_reservations(id),
  patient_id           uuid NOT NULL,
  decision             text NOT NULL CHECK (decision IN ('manter', 'liberar')),
  internal_transport   boolean NOT NULL DEFAULT false,
  note                 text CHECK (note IS NULL OR length(note) <= 300),
  decided_by           text NOT NULL,
  decided_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (decision = 'manter' OR NOT internal_transport)
);
CREATE INDEX IF NOT EXISTS inpatient_appointment_reviews_reserva_idx ON inpatient_appointment_reviews (bed_reservation_id);

CREATE OR REPLACE FUNCTION inpatient_appointment_reviews_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'decisão sobre agendamento na internação não pode ser alterada' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS inpatient_appointment_reviews_guarda ON inpatient_appointment_reviews;
CREATE TRIGGER inpatient_appointment_reviews_guarda BEFORE UPDATE ON inpatient_appointment_reviews FOR EACH ROW EXECUTE FUNCTION inpatient_appointment_reviews_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inpatient_appointment_reviews'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON inpatient_appointment_reviews TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['inpatient_appointment_reviews'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
