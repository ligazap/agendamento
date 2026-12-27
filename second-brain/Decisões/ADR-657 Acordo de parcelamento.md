# ADR-657 — Acordo de parcelamento da dívida particular

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 268

## Contexto
A cobrança (ADR-085) só tinha promessa de pagamento avulsa (uma data, um valor). Faltava negociar a dívida particular em **parcelas** com vencimentos e acompanhar quebra/quitação, como no Tasy.

## Decisão
- `payment_agreements` (um ativo por paciente) + `payment_agreement_installments` (parcelas com vencimento e valor). É uma camada de **acompanhamento**: não mexe no caixa nem nos `financial_records` — o pagamento continua pelo caixa/Financeiro, e aqui o faturamento registra a baixa de cada parcela.
- Situação calculada: **em dia** (sem parcela vencida e não paga) ou **quebrado** (alguma vencida em aberto); **quitado** quando todas as parcelas são pagas; pode ser **cancelado** com motivo.
- Integra a régua: enquanto o acordo está **em dia**, o paciente fica fora da régua (motivo `acordo_em_dia`); quebrou, volta a ser cobrado.
- UI: na ficha de Cobrança do paciente — abrir acordo (parcelas, 1º vencimento, intervalo, valor padrão = saldo), registrar baixa de parcela e cancelar.

## Segurança
Ambas as tabelas: RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE), REVOKE anon/authenticated; sem grant ao worker. Abertura, baixa, quitação e cancelamento auditados. Índice único garante um acordo ativo por paciente.

## Alternativas
- Acordo que baixa `financial_records` direto: recusado — duplicaria a contabilidade do caixa e arriscaria o fechamento cego.
- Reusar a "promessa" com várias linhas: insuficiente — sem vencimentos próprios, quebra por parcela nem quitação.
