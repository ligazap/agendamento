---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, equipe, avisos]
---
# ADR-398: Contador de comunicados não lidos

Parte da leva 6 de melhorias (ADR-390 a ADR-399): comunicação interna da equipe. Nada pago nem externo (ADR-006).

## Contexto
Comunicado publicado só era visto se a pessoa abrisse a tela.

## Decisão
- **Contador:** o item "Mural e plantão" do menu mostra quantos comunicados a pessoa ainda não leu.
- **Atualização:** a cada 2 minutos.

## Consequências
- **Sem rota nova:** usa `GET /mural`.
