# ADR-661 — Laboratório: rejeição de amostra e recoleta

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 271

## Contexto
O laboratório (ADR-030) ia do pedido à liberação, mas não tratava a amostra que chega imprópria (hemólise, coágulo, volume insuficiente, identificação errada). Sem isso, ou se liberava resultado de amostra ruim, ou se cancelava o pedido inteiro e refazia na mão — perdendo o histórico de por que a coleta foi repetida.

## Decisão
- `POST /lab/orders/:id/reject` (STAFF), corpo `{ motivo, observacao? }`. Motivos: hemólise, coágulo, volume insuficiente, identificação, material impróprio, amostra vencida, outro (observação obrigatória em "outro"). Só rejeita amostra já coletada (`coletado`/`em_análise`), senão 422 `SITUACAO_INVALIDA`.
- O pedido **volta para `solicitado`** (recoleta): limpa coleta e resultado (`collected_*`, `sample_id`, `resulted_*`) e incrementa `recollection_count`. Os resultados já lançados **ficam ocultos** até o novo lançamento — como `resulted_at` fica nulo, `resultadosDe` não os mostra, e o re-lançamento os sobrescreve. Não há DELETE em `lab_results` (o app não tem esse grant; mantém o histórico imutável).
- Tabela `lab_sample_rejections` (tenant, pedido, código da amostra, motivo, observação, quem/quando) guarda cada rejeição; o detalhe do pedido expõe `recoletas` e a lista `rejeicoes`.
- UI: botão **"Rejeitar amostra"** no detalhe (quando coletado/em análise) e contagem de recoletas/última rejeição no cabeçalho do pedido.

## Segurança
Tabela nova com RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE), sem acesso a anon/authenticated e sem grant ao worker. Rejeição auditada (`rejeicao_amostra`). Nada pago (ADR-006).

## Alternativas
- Cancelar e recriar o pedido: recusado — perde o vínculo e o histórico da recoleta.
- Apagar os resultados da amostra rejeitada: recusado — o app não tem (nem deve ter) DELETE; ocultar por `resulted_at` nulo resolve sem quebrar a imutabilidade/auditoria.
