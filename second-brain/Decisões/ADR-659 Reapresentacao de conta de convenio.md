# ADR-659 — Reapresentação de conta de convênio glosada

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 270

## Contexto
Quando a operadora **mantém** a glosa no recurso (ADR-014, resultado `mantida` ou `parcial`), o hospital ainda pode reapresentar o valor glosado num novo lote TISS, dentro do prazo do contrato. A única reapresentação existente era a da AIH (SUS). Faltava o lado convênio/TISS, com prazo e histórico.

## Decisão
- `claim_resubmissions` liga a glosa (`claim_denials` mantida/parcial) a uma reapresentação: valor glosado não recuperado, prazo, situação (pendente/reapresentada/cancelada) e, quando sai no novo lote, o número do lote. É camada de **acompanhamento**: **não** mexe nos `tiss_batch_items` — o lote segue pelo fluxo normal (tissLotes).
- `glosas.reapresentarGlosa` abre a reapresentação (prazo padrão 60 dias; valor padrão = glosado não recuperado); `concluirReapresentacao` vincula o número do lote; `cancelarReapresentacao` encerra com motivo; `listarReapresentacoes` lista as pendentes com prazo.
- UI: Glosas — botão **Reapresentar** na glosa mantida/parcial, bloco **Reapresentações pendentes** (prazo, vencido, concluir/cancelar) e a reapresentação nos detalhes da glosa.

## Segurança
`claim_resubmissions`: RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE), REVOKE anon/authenticated. Tudo é do faturamento e auditado. Índice único garante uma reapresentação pendente por glosa.

## Alternativas
- Reativar os `tiss_batch_items` da conta para reentrar em `contasProntas`: recusado — liberaria a conta inteira e arriscaria o motor de lotes, sutil e maduro.
- Reusar a reapresentação da AIH: não serve — é SUS, com competência e regras próprias.
