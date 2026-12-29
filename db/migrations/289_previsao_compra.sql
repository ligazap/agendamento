-- =====================================================================================
-- 289 · Previsão de compra (ADR-700)
-- Por item: quantos dias o fornecedor leva (vazio = média das últimas entregas) e para quantos dias comprar (vazio = o da tela).
-- O índice atende à leitura das baixas dos últimos 90 dias.
-- =====================================================================================
ALTER TABLE inventory_items ADD COLUMN lead_days int CHECK (lead_days BETWEEN 0 AND 180);
ALTER TABLE inventory_items ADD COLUMN cover_days int CHECK (cover_days BETWEEN 1 AND 180);
CREATE INDEX inventory_movements_baixas_idx ON inventory_movements (tenant_id, created_at) WHERE type = 'baixa';
