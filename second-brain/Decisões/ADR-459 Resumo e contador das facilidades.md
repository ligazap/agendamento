---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, facilidades, resumo]
---
# ADR-459: Resumo e contador das facilidades

Parte da leva 12 de melhorias (ADR-450 a ADR-459): facilidades da equipe. Nada pago nem externo (ADR-006).

## Contexto
A recepção e a administração precisam ver o que está pendente.

## Decisão
- **Rota:** `GET /facilities/summary` traz veículos autorizados, autorizações vencidas e a vencer, armários livres e bloqueados, crachás ativos, vencidos e a vencer.
- **Contador no menu:** autorizações vencidas + armários bloqueados + crachás vencidos, a cada 15 minutos.
- **Busca geral:** "Consultar placa ou crachá (portaria)", "Armários dos vestiários" e "Emitir ou bloquear crachá".

## Consequências
- **Só contagens.**
