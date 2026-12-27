-- ADR-635: Adiantamento / crédito do paciente.
-- O paciente paga adiantado (no caixa) e fica com saldo; depois o saldo abate uma conta particular em aberto,
-- sem cobrar de novo. Ledger append-only: saldo = soma dos deltas; o app garante que nunca fica negativo.
-- O adiantamento entra pelo caixa (cash_movements kind 'adiantamento'), para o dinheiro contar no fechamento cego.

-- ---------------------------------------------------------------- cash_movements ganha o adiantamento (ADR-042)
ALTER TABLE cash_movements ADD COLUMN IF NOT EXISTS patient_id uuid;
DO $$ BEGIN
  ALTER TABLE cash_movements ADD CONSTRAINT cash_movements_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- troca os CHECKs ligados a 'kind' (anônimos) por versões nomeadas que admitem o adiantamento
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'cash_movements'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%'
  LOOP EXECUTE format('ALTER TABLE cash_movements DROP CONSTRAINT %I', c.conname); END LOOP;
END $$;
ALTER TABLE cash_movements
  ADD CONSTRAINT cm_kind        CHECK (kind IN ('recebimento','sangria','suprimento','estorno','adiantamento')),
  ADD CONSTRAINT cm_kind_money  CHECK (kind IN ('recebimento','estorno','adiantamento') OR (method = 'dinheiro' AND financial_record_id IS NULL AND description IS NOT NULL)),
  ADD CONSTRAINT cm_receb_fr    CHECK (kind <> 'recebimento' OR financial_record_id IS NOT NULL),
  ADD CONSTRAINT cm_estorno     CHECK (kind <> 'estorno' OR (reverses_id IS NOT NULL AND description IS NOT NULL)),
  ADD CONSTRAINT cm_adiantamento CHECK (kind <> 'adiantamento' OR (financial_record_id IS NULL AND patient_id IS NOT NULL));

-- ---------------------------------------------------------------- ledger do crédito do paciente
CREATE TABLE patient_credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  patient_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('adiantamento','uso','devolucao','estorno')),
  delta numeric(12,2) NOT NULL CHECK (delta <> 0),             -- + entra no saldo, - sai
  method text CHECK (method IN ('dinheiro','pix','cartao')),
  financial_record_id uuid,                                   -- 'uso': a conta particular abatida
  cash_movement_id uuid,                                      -- 'adiantamento'/'estorno': o movimento no caixa
  reverses_id uuid,                                           -- 'estorno': a entrada revertida
  note text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (kind <> 'adiantamento' OR (delta > 0 AND method IS NOT NULL AND financial_record_id IS NULL)),
  CHECK (kind <> 'uso'          OR (delta < 0 AND financial_record_id IS NOT NULL)),
  CHECK (kind <> 'devolucao'    OR (delta < 0 AND method IS NOT NULL)),
  CHECK (kind <> 'estorno'      OR reverses_id IS NOT NULL),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, financial_record_id) REFERENCES financial_records(tenant_id, id),
  FOREIGN KEY (tenant_id, cash_movement_id) REFERENCES cash_movements(tenant_id, id),
  FOREIGN KEY (tenant_id, reverses_id) REFERENCES patient_credits(tenant_id, id)
);
CREATE INDEX ON patient_credits (tenant_id, patient_id, created_at);

ALTER TABLE patient_credits ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON patient_credits USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON patient_credits TO ligasystem_app;   -- UPDATE só para travar linhas (SELECT ... FOR UPDATE); o app nunca altera o ledger; sem DELETE; worker não mexe
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON patient_credits FROM %I', r);
    END IF;
  END LOOP;
END $$;
