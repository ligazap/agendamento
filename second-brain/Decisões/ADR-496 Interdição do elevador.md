---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, apoio, elevadores]
---
# ADR-496: Interdição do elevador

Parte da leva 16 de melhorias (ADR-491 a ADR-500): necrotério, elevadores e intérpretes. Nada pago nem externo (ADR-006). Migration 241.

## Contexto
Elevador com defeito grave não pode voltar a uso sem conserto comprovado.

## Decisão
- **Regras:** só o admin interdita, com motivo; a liberação exige manutenção sem pendência registrada depois da interdição (`MANUTENCAO_PENDENTE`); se houver ocorrência aberta que pare, volta como parado.

## Consequências
- Ocorrências abertas durante a interdição não mudam a situação.
