-- =====================================================================================
-- 155 · Intervalo mínimo entre exames (ADR-169)
-- Regra entre dois procedimentos (ou o mesmo, para a repetição): o paciente não faz um a menos de N horas do outro (ex.:
-- contraste iodado e gadolínio, 48 h). Vale nos dois sentidos. Modo avisar ou bloquear (o bot e o portal não marcam; a
-- equipe marca com a dispensa justificada). Só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS procedure_intervals (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  other_procedure_id uuid NOT NULL,
  min_hours          integer NOT NULL CHECK (min_hours BETWEEN 1 AND 8760),
  mode               text NOT NULL CHECK (mode IN ('avisar','bloquear')),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 3 AND 200),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, other_procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS procedure_intervals_ativa_uq ON procedure_intervals
  (tenant_id, least(procedure_id, other_procedure_id), greatest(procedure_id, other_procedure_id)) WHERE active;
CREATE INDEX IF NOT EXISTS procedure_intervals_proc_idx ON procedure_intervals (procedure_id) WHERE active;
CREATE INDEX IF NOT EXISTS procedure_intervals_other_idx ON procedure_intervals (other_procedure_id) WHERE active;

CREATE OR REPLACE FUNCTION procedure_intervals_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'intervalo entre procedimentos não pode ser alterado: desative e crie outro' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS procedure_intervals_guarda ON procedure_intervals;
CREATE TRIGGER procedure_intervals_guarda BEFORE UPDATE ON procedure_intervals FOR EACH ROW EXECUTE FUNCTION procedure_intervals_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['procedure_intervals'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON procedure_intervals TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON procedure_intervals FROM %I', r);
    END IF;
  END LOOP;
END $$;
