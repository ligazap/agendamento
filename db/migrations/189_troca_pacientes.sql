-- =====================================================================================
-- 189 · Troca de horário entre pacientes (ADR-205)
-- Dois pacientes com o mesmo procedimento trocam de horário, com o consentimento dos dois, numa operação só:
-- os dois agendamentos originais são cancelados sem ir para a fila e os dois novos nascem nos horários trocados,
-- com as regras de cobertura e conflito de sempre. Falhou um lado, nada muda. Registro imutável.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS appointment_swaps (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_a_id   uuid NOT NULL,
  appointment_b_id   uuid NOT NULL CHECK (appointment_b_id <> appointment_a_id),
  new_a_id           uuid NOT NULL,      -- paciente A no horário que era de B
  new_b_id           uuid NOT NULL,      -- paciente B no horário que era de A
  patient_a_id       uuid NOT NULL,
  patient_b_id       uuid NOT NULL CHECK (patient_b_id <> patient_a_id),
  consent_a          text NOT NULL CHECK (length(consent_a) BETWEEN 3 AND 200),   -- como o paciente A consentiu
  consent_b          text NOT NULL CHECK (length(consent_b) BETWEEN 3 AND 200),
  reason             text CHECK (reason IS NULL OR length(reason) <= 300),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_a_id),
  UNIQUE (tenant_id, appointment_b_id),
  FOREIGN KEY (tenant_id, appointment_a_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_b_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, new_a_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, new_b_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS appointment_swaps_lista_idx ON appointment_swaps (tenant_id, created_at DESC);

CREATE OR REPLACE FUNCTION appointment_swaps_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'troca de horário não pode ser alterada' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS appointment_swaps_guarda ON appointment_swaps;
CREATE TRIGGER appointment_swaps_guarda BEFORE UPDATE ON appointment_swaps FOR EACH ROW EXECUTE FUNCTION appointment_swaps_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['appointment_swaps'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON appointment_swaps TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['appointment_swaps'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
