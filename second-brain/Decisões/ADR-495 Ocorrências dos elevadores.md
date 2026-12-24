---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, apoio, elevadores]
---
# ADR-495: Ocorrências dos elevadores

Parte da leva 16 de melhorias (ADR-491 a ADR-500): necrotério, elevadores e intérpretes. Nada pago nem externo (ADR-006). Migration 241.

## Contexto
Pessoa presa em elevador é emergência; as outras falhas precisam de registro para cobrar a empresa.

## Decisão
- **Tabela:** `elevator_incidents` (pessoa presa, parado, falha na porta, desnivelamento, ruído, outro).
- **Regras:** qualquer pessoa da equipe registra; pessoa presa, parado, falha na porta e desnivelamento param o elevador; pessoa presa é urgente (aviso em vermelho e contador).
- **Resolução:** recepção ou admin, com o que foi feito; sem outra ocorrência que pare, o elevador volta a operar.

## Consequências
- O tempo até resolver fica na auditoria.
