-- =====================================================================================
-- 267 · PIX de cobrança (copia-e-cola) — ADR-656
-- Para a cobrança de particulares (ADR-085), o hospital cadastra a chave PIX de recebimento. A partir dela, o Croft
-- monta o BR Code estático (EMV, "copia e cola") com o valor da dívida e envia no lembrete do WhatsApp (billing.reminder)
-- e mostra na carta/portal. É gratuito e sem gateway (ADR-006): só a chave, o nome do beneficiário e a cidade.
-- Uma configuração por hospital, editável (upsert) pelo faturamento/admin.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS pix_billing_config (
  tenant_id       uuid PRIMARY KEY REFERENCES tenants(id),
  key_type        text NOT NULL CHECK (key_type IN ('cpf','cnpj','email','telefone','aleatoria')),
  key_value       text NOT NULL CHECK (length(btrim(key_value)) BETWEEN 1 AND 77),
  beneficiary     text NOT NULL CHECK (length(btrim(beneficiary)) BETWEEN 1 AND 25),   -- limite do campo 59 do EMV
  city            text NOT NULL CHECK (length(btrim(city)) BETWEEN 1 AND 15),           -- limite do campo 60 do EMV
  active          boolean NOT NULL DEFAULT true,
  updated_by      text NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE pix_billing_config ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'pix_billing_config' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON pix_billing_config USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON pix_billing_config TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON pix_billing_config FROM %I', r);
    END IF;
  END LOOP;
END $$;
