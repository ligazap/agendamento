---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, calendario]
---
# ADR-374: Calendário de ocupação do mês

Parte da leva 4 de melhorias de interface (ADR-370 a ADR-379). Nada pago nem externo (ADR-006).

## Contexto
A agenda mostrava um dia por vez. Para planejar mutirões e escalas era preciso abrir dia a dia.

## Decisão
- **Rota:** `GET /agenda/ocupacao?mes=AAAA-MM` (equipe) devolve cada dia do mês com marcados, realizados, faltas e cancelados, no fuso do hospital e com filtro por tipo.
- **Tela:** a agenda ganha a visão "Mês": um calendário com cor proporcional à carga, o dia de hoje marcado e as faltas em vermelho.
- **Navegação:** o clique num dia abre a lista daquele dia; há botões de mês anterior e próximo.

## Consequências
- **Consulta:** uma só, com `generate_series`; só contagens.
