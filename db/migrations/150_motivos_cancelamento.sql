-- =====================================================================================
-- 150 · Motivos de cancelamento (ADR-164)
-- Lista padronizada de motivos (do paciente, do hospital, clínico, do convênio) escolhida no cancelamento, com o canal e
-- a hora do cancelamento no agendamento, para o relatório por motivo, canal e antecedência. O motivo só é desativado.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS cancellation_reasons (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^[a-z0-9_]{2,30}$'),
  name               text NOT NULL CHECK (length(name) BETWEEN 3 AND 80),
  category           text NOT NULL CHECK (category IN ('paciente','hospital','clinico','convenio','outro')),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS cancel_reason_id uuid;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS canceled_at timestamptz;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS cancel_channel text CHECK (cancel_channel IN ('recepcao','whatsapp','portal','sistema'));
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_cancel_reason_fk') THEN
    ALTER TABLE appointments ADD CONSTRAINT appointments_cancel_reason_fk FOREIGN KEY (tenant_id, cancel_reason_id) REFERENCES cancellation_reasons(tenant_id, id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS appointments_cancel_reason_idx ON appointments (cancel_reason_id) WHERE cancel_reason_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS appointments_canceled_at_idx ON appointments (canceled_at) WHERE canceled_at IS NOT NULL;

CREATE OR REPLACE FUNCTION cancellation_reasons_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'motivo de cancelamento não pode ser alterado: desative e crie outro' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cancellation_reasons_guarda ON cancellation_reasons;
CREATE TRIGGER cancellation_reasons_guarda BEFORE UPDATE ON cancellation_reasons FOR EACH ROW EXECUTE FUNCTION cancellation_reasons_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cancellation_reasons'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON cancellation_reasons TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON cancellation_reasons FROM %I', r);
    END IF;
  END LOOP;
END $$;
