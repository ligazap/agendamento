-- =====================================================================================
-- 268 · Acordo de parcelamento da dívida particular (ADR-657)
-- A cobrança (ADR-085) hoje só tem promessa avulsa. Aqui o faturamento negocia a dívida particular em aberto de um
-- paciente num acordo com N parcelas e vencimentos. O acordo é uma camada de acompanhamento (não mexe no caixa nem nos
-- financial_records): enquanto está EM DIA (sem parcela vencida e não paga), o paciente fica fora da régua de cobrança;
-- se uma parcela vence sem pagamento, o acordo QUEBRA e ele volta à régua; pago tudo, QUITA. O pagamento em si continua
-- pelo caixa/Financeiro (tesouraria). Um acordo ativo por paciente.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS payment_agreements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  patient_id    uuid NOT NULL,
  total         numeric(12,2) NOT NULL CHECK (total > 0),
  installments  integer NOT NULL CHECK (installments BETWEEN 1 AND 36),
  status        text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','quitado','cancelado')),
  note          text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 300),
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  closed_by     text,
  closed_at     timestamptz,
  close_reason  text CHECK (close_reason IS NULL OR length(btrim(close_reason)) BETWEEN 1 AND 300),
  UNIQUE (tenant_id, id),
  CHECK ((status = 'ativo') = (closed_at IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id)
);
-- um acordo ativo por paciente
CREATE UNIQUE INDEX IF NOT EXISTS payment_agreements_ativo_uq ON payment_agreements (tenant_id, patient_id) WHERE status = 'ativo';

CREATE TABLE IF NOT EXISTS payment_agreement_installments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  agreement_id  uuid NOT NULL,
  n             integer NOT NULL CHECK (n >= 1),
  due_date      date NOT NULL,
  amount        numeric(12,2) NOT NULL CHECK (amount > 0),
  paid_amount   numeric(12,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0 AND paid_amount <= amount),
  paid_at       timestamptz,
  paid_by       text,
  method        text CHECK (method IS NULL OR method IN ('dinheiro','pix','cartao','boleto')),
  UNIQUE (agreement_id, n),
  CHECK ((paid_amount = 0) = (paid_at IS NULL) OR paid_amount > 0),
  FOREIGN KEY (tenant_id, agreement_id) REFERENCES payment_agreements (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS payment_agreement_installments_idx ON payment_agreement_installments (tenant_id, agreement_id, n);

ALTER TABLE payment_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_agreement_installments ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'payment_agreements' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON payment_agreements USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'payment_agreement_installments' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON payment_agreement_installments USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON payment_agreements TO ligasystem_app;
GRANT SELECT, INSERT, UPDATE ON payment_agreement_installments TO ligasystem_app;
DO $$
DECLARE r text; tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['payment_agreements','payment_agreement_installments'] LOOP
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', tbl, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
