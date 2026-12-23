---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, engajamento, ideias]
---
# ADR-440: Banco de ideias da equipe

Parte da leva 11 de melhorias (ADR-440 a ADR-449): engajamento da equipe. Nada pago nem externo (ADR-006).

## Contexto
Quem está na ponta enxerga as melhorias primeiro, mas as sugestões se perdiam em conversas.

## Decisão
- **Propor:** qualquer pessoa da equipe envia uma ideia com título, descrição, setor e categoria (segurança do paciente, experiência do paciente, eficiência, custos, bem-estar, outro).
- **Listas:** em aberto, aprovadas, implantadas, recusadas e minhas; ordenadas por votos ou por data.
- **Tabela** `staff_ideas` (migration 236): RLS `tenant_isolation`, sem DELETE, sem acesso de anon e authenticated.

## Consequências
- **Auditoria:** `propor_ideia`.
