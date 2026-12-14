-- =====================================================================================
-- 166 · Duplicidade por especialidade (ADR-180)
-- Regra por especialidade (ou para todas): o paciente que já tem consulta futura na mesma especialidade não ganha
-- outra (o bot recusa; a equipe só marca com justificativa). Com janela em dias, só conta a consulta a até N dias da
-- nova. Uma regra ativa por especialidade (e uma geral); só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS duplicate_booking_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  specialty_id       uuid,
  window_days        integer CHECK (window_days IS NULL OR window_days BETWEEN 1 AND 365),
  reason             text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS duplicate_booking_rules_ativa_uq ON duplicate_booking_rules (tenant_id, coalesce(specialty_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE active;

CREATE OR REPLACE FUNCTION duplicate_booking_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra de duplicidade não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS duplicate_booking_rules_guarda ON duplicate_booking_rules;
CREATE TRIGGER duplicate_booking_rules_guarda BEFORE UPDATE ON duplicate_booking_rules FOR EACH ROW EXECUTE FUNCTION duplicate_booking_rules_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['duplicate_booking_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON duplicate_booking_rules TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON duplicate_booking_rules FROM %I', r);
    END IF;
  END LOOP;
END $$;
