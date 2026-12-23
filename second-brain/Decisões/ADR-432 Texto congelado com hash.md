---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, qualidade, documentos]
---
# ADR-432: Texto congelado com hash

Parte da leva 10 de melhorias (ADR-430 a ADR-439): documentos da qualidade e comissões. Nada pago nem externo (ADR-006).

## Contexto
O documento aprovado não pode mudar sem nova versão; a auditoria precisa conferir o que valia em cada data.

## Decisão
- **Hash:** cada versão guarda o SHA-256 do texto.
- **Gatilho no banco:** confere o hash em toda alteração e impede mudar texto, número e aprovação de uma versão já aprovada. A versão obsoleta não volta a valer.
- **Tela:** mostra o início do hash para conferência.

## Consequências
- **Mesmo padrão** dos documentos médicos (texto congelado, hash e gatilho).
