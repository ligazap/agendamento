-- =====================================================================================
-- 186 · Ceder a vaga (ADR-202)
-- O paciente passa o seu horário para outra pessoa (familiar, dependente): o agendamento original é cancelado sem
-- liberar a vaga para a fila e o novo é criado no mesmo horário, com as regras de sempre (cobertura, conflitos,
-- limites). Tudo numa transação; o registro liga os dois agendamentos e não é alterado.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS appointment_transfers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  from_appointment_id uuid NOT NULL,
  to_appointment_id  uuid NOT NULL,
  from_patient_id    uuid NOT NULL,
  to_patient_id      uuid NOT NULL CHECK (to_patient_id <> from_patient_id),
  reason             text CHECK (reason IS NULL OR length(reason) <= 300),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, from_appointment_id),
  FOREIGN KEY (tenant_id, from_appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, to_appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS appointment_transfers_lista_idx ON appointment_transfers (tenant_id, created_at DESC);

CREATE OR REPLACE FUNCTION appointment_transfers_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'vaga cedida não pode ser alterada' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS appointment_transfers_guarda ON appointment_transfers;
CREATE TRIGGER appointment_transfers_guarda BEFORE UPDATE ON appointment_transfers FOR EACH ROW EXECUTE FUNCTION appointment_transfers_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['appointment_transfers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON appointment_transfers TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['appointment_transfers'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
