---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, apoio, necroterio]
---
# ADR-492: Liberação do corpo

Parte da leva 16 de melhorias (ADR-491 a ADR-500): necrotério, elevadores e intérpretes. Nada pago nem externo (ADR-006). Migration 241.

## Contexto
A liberação errada (pessoa errada, sem declaração de óbito) traz problema legal e sofrimento à família.

## Decisão
- **Funerária:** número da declaração de óbito, funerária e 4 finais do documento de quem retira.
- **IML ou SVO:** número da guia ou do ofício.
- **Sempre:** nome e relação de quem retira e a conferência de nome e prontuário da pulseira com o documento.
- Na tela, um diálogo mostra só os campos do destino escolhido.

## Consequências
- O banco tem CHECKs para os documentos de cada destino.
- O tempo de permanência fica na auditoria.
