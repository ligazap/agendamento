# ADR-664 — Laboratório: soroteca (guarda e descarte da amostra)

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 271

## Contexto
Depois de liberar o laudo, a amostra costuma ser guardada por alguns dias (soroteca) para repetir um exame ou acrescentar outro sem furar o paciente de novo. Isso precisa ser rastreável: onde está, até quando vale, e quando/por que foi descartada.

## Decisão
- Tabela `lab_sample_storage` (tenant, pedido, código da amostra, local, quem/quando guardou, `expires_at`, e quem/quando/por que descartou). Índice único parcial garante **uma guarda ativa por pedido**.
- `POST /lab/orders/:id/store` (STAFF) `{ local, dias=7 }`: só depois do laudo **liberado** (senão 422 `SITUACAO_INVALIDA`); já guardada → 409 `JA_GUARDADA`. Prazo = agora + dias.
- `GET /lab/storage?situacao=guardadas|vencidas|todas` (STAFF): painel com resumo (guardadas, vencidas) e a lista, marcando vencida quando passou do prazo e ainda não descartada.
- `POST /lab/storage/:id/discard` (STAFF) `{ motivo }`: registra o descarte (já descartada → 422 `JA_DESCARTADA`).
- UI: botão **"Guardar na soroteca"** no detalhe do pedido liberado; tela **"Soroteca"** com as abas guardadas/vencidas/todas e o descarte com motivo.

## Segurança
Tabela nova com RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE), sem anon/authenticated e sem grant ao worker. Guarda e descarte auditados. Nada pago (ADR-006).

## Alternativas
- Flag na própria `lab_orders`: recusado — a guarda tem ciclo próprio (local, prazo, descarte com motivo) e merece tabela e auditoria próprias.
- Descarte automático no vencimento por rotina (pg_cron): adiado — por ora o painel destaca as vencidas e o descarte é manual com motivo; sem precisar de grant ao worker.
