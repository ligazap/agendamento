---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, rotina, checklist]
---
# ADR-401: Execução do checklist com não conformidade

Parte da leva 7 de melhorias (ADR-400 a ADR-409): rotina administrativa do setor. Nada pago nem externo (ADR-006).

## Contexto
Um checklist só tem valor se o "não" for explicado.

## Decisão
- **Executar:** a equipe executa (`POST /routine/checklists/:id/run`) respondendo todos os itens; cada item "não conforme" exige observação.
- **Dia:** a execução fica no dia do fuso do hospital e a lista mostra "feito" ou "pendente hoje" e as falhas.
- **Histórico:** 30 dias, com o item e a observação.
- **Tabela** `checklist_runs`.

## Consequências
- **Respostas:** checklist desativado → 409; itens faltando → 400 ITENS_DIVERGENTES.
- **Auditoria:** `executar_checklist`.
