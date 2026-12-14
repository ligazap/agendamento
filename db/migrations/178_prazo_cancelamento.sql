-- =====================================================================================
-- 178 · Prazo de cancelamento por especialidade ou tipo (ADR-193)
-- Antecedência mínima (horas) para o paciente cancelar ou remarcar pelo bot e pelo portal. Sem regra, vale a
-- configuração geral (bot_cancel_min_hours). A regra da especialidade vence a do tipo, que vence a geral desta tabela.
-- Uma regra ativa por escopo; só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS cancellation_deadline_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_type   text CHECK (appointment_type IS NULL OR appointment_type IN ('consulta','exame','cirurgia','medicacao')),
  specialty_id       uuid,
  min_hours          integer NOT NULL CHECK (min_hours BETWEEN 0 AND 168),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties(tenant_id, id),
  CHECK (appointment_type IS NULL OR specialty_id IS NULL),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS cancellation_deadline_rules_ativa_uq ON cancellation_deadline_rules
  (tenant_id, coalesce(appointment_type, ''), coalesce(specialty_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE active;

CREATE OR REPLACE FUNCTION cancellation_deadline_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra de prazo de cancelamento não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cancellation_deadline_rules_guarda ON cancellation_deadline_rules;
CREATE TRIGGER cancellation_deadline_rules_guarda BEFORE UPDATE ON cancellation_deadline_rules FOR EACH ROW EXECUTE FUNCTION cancellation_deadline_rules_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cancellation_deadline_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON cancellation_deadline_rules TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['cancellation_deadline_rules'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
