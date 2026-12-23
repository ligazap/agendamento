---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, gestao-administrativa, ausencias]
---
# ADR-428: Limite de ausentes por setor

Parte da leva 9 de melhorias (ADR-420 a ADR-429): gestão administrativa. Nada pago nem externo (ADR-006).

## Contexto
Cada setor tem um mínimo de pessoas para funcionar com segurança.

## Decisão
- **Limite (admin):** máximo de ausentes por dia em cada setor (sem diferença de maiúsculas). Tabela `absence_limits`.
- **Bloqueio:** a ausência que passaria do limite em algum dia é recusada (409 `LIMITE_DE_AUSENTES`), com o primeiro dia afetado.
- **Exceção:** só o admin registra mesmo assim, e a ausência fica marcada como acima do limite.

## Consequências
- **Auditoria:** `definir_limite_ausencias`.
