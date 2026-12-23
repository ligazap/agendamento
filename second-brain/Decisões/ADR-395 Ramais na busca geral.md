---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, equipe, busca]
---
# ADR-395: Ramais na busca geral

Parte da leva 6 de melhorias (ADR-390 a ADR-399): comunicação interna da equipe. Nada pago nem externo (ADR-006).

## Contexto
Procurar um ramal exigia abrir a tela de ramais.

## Decisão
- **Busca geral:** Ctrl+K passa a consultar os ramais junto com pacientes e telas; Enter copia o número.
- **Outras fontes:** a busca geral aceita fontes extras (`buscasExtras`), cada uma isolada: uma falha não derruba as outras.

## Consequências
- **Sem rota nova:** usa `GET /phone-directory`.
