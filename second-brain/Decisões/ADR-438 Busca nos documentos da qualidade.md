---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, qualidade, busca]
---
# ADR-438: Busca nos documentos da qualidade

Parte da leva 10 de melhorias (ADR-430 a ADR-439): documentos da qualidade e comissões. Nada pago nem externo (ADR-006).

## Contexto
Na hora da dúvida, a equipe precisa achar o procedimento rápido.

## Decisão
- **Busca:** por código, título, setor ou texto da versão vigente, sem diferença de maiúsculas, com `%` e `_` escapados.
- **Busca geral (Ctrl+K):** ganha "POPs e protocolos" e "Ata de reunião de comissão".

## Consequências
- **Sem índice de texto completo:** o volume de documentos é pequeno.
