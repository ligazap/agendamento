-- =====================================================================================
-- 269 · Reembolso ao paciente (ADR-658)
-- Devolve ao paciente um valor que ele tem a receber: sobra de adiantamento (ADR-635) ou pagamento a maior. Sai pelo
-- caixa (dinheiro ou pix), com motivo e autorização do admin, e abate o saldo de crédito do paciente (patient_credits,
-- kind 'devolucao', que já existia). Para o dinheiro sair corretamente do fechamento cego, cash_movements ganha o kind
-- 'devolucao' (dinheiro/pix, ligado ao paciente, com descrição), contado como saída na gaveta — como o estorno.
-- =====================================================================================
ALTER TABLE cash_movements
  DROP CONSTRAINT IF EXISTS cm_kind,
  DROP CONSTRAINT IF EXISTS cm_kind_money;
ALTER TABLE cash_movements
  ADD CONSTRAINT cm_kind       CHECK (kind IN ('recebimento','sangria','suprimento','estorno','adiantamento','devolucao')),
  ADD CONSTRAINT cm_kind_money CHECK (kind IN ('recebimento','estorno','adiantamento') OR (method = 'dinheiro' AND financial_record_id IS NULL AND description IS NOT NULL) OR kind = 'devolucao'),
  ADD CONSTRAINT cm_devolucao  CHECK (kind <> 'devolucao' OR (financial_record_id IS NULL AND patient_id IS NOT NULL AND description IS NOT NULL AND method IN ('dinheiro','pix')));
-- grants e RLS de cash_movements/patient_credits já valem (tabelas de 042/259); nada a conceder.
