-- =====================================================================================
-- 184 · Bloqueio por débito (ADR-200)
-- Paciente com atendimento particular realizado e não pago acima do valor, há N dias ou mais, não marca pelo bot nem
-- pelo portal (422 DEBITO_EM_ABERTO): recebe a orientação de procurar o financeiro. A equipe marca com o aviso. A
-- promessa de pagamento em dia (cobrança, ADR-085) suspende o bloqueio. Uma regra ativa; só é desativada.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS debt_block_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  min_amount         numeric(12,2) NOT NULL CHECK (min_amount >= 0),
  min_days           integer NOT NULL CHECK (min_days BETWEEN 0 AND 365),
  message            text CHECK (message IS NULL OR length(message) BETWEEN 5 AND 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS debt_block_rules_ativa_uq ON debt_block_rules (tenant_id) WHERE active;

CREATE OR REPLACE FUNCTION debt_block_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra do bloqueio por débito não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS debt_block_rules_guarda ON debt_block_rules;
CREATE TRIGGER debt_block_rules_guarda BEFORE UPDATE ON debt_block_rules FOR EACH ROW EXECUTE FUNCTION debt_block_rules_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['debt_block_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON debt_block_rules TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['debt_block_rules'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
