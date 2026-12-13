-- =====================================================================================
-- 147 · Pré-requisitos de agendamento (ADR-161)
-- O procedimento exige outro antes, realizado ou marcado até o horário, dentro de N dias (ex.: quimioterapia exige
-- hemograma em até 3 dias). Modo avisar (a marcação segue com o aviso) ou bloquear (o bot e o portal não marcam; a equipe
-- só marca com a dispensa justificada, que fica na auditoria). A regra só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS scheduling_prerequisites (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  procedure_id          uuid NOT NULL,
  required_procedure_id uuid NOT NULL,
  within_days           integer NOT NULL CHECK (within_days BETWEEN 1 AND 365),
  mode                  text NOT NULL CHECK (mode IN ('avisar','bloquear')),
  notes                 text CHECK (notes IS NULL OR length(notes) <= 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, required_procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (procedure_id <> required_procedure_id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS scheduling_prerequisites_ativa_uq ON scheduling_prerequisites (tenant_id, procedure_id, required_procedure_id) WHERE active;
CREATE INDEX IF NOT EXISTS scheduling_prerequisites_required_idx ON scheduling_prerequisites (required_procedure_id);

CREATE OR REPLACE FUNCTION scheduling_prerequisites_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'pré-requisito não pode ser alterado: desative e crie outro' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS scheduling_prerequisites_guarda ON scheduling_prerequisites;
CREATE TRIGGER scheduling_prerequisites_guarda BEFORE UPDATE ON scheduling_prerequisites FOR EACH ROW EXECUTE FUNCTION scheduling_prerequisites_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['scheduling_prerequisites'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON scheduling_prerequisites TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON scheduling_prerequisites FROM %I', r);
    END IF;
  END LOOP;
END $$;
