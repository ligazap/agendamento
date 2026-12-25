---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-556: Qualidade do cadastro

## Contexto
A produtividade (ADR-544) conta cadastros, não a qualidade deles.

## Decisão
- Tela **Qualidade do cadastro** (admin, `GET /reception/registration-quality?de=&ate=`, até 92 dias): por atendente, cadastros novos, quantos estão completos hoje, sem CPF, que viraram duplicados e que outra pessoa corrigiu em até 30 dias.

## Consequências
- Mostra onde treinar a equipe, sem expor dado de paciente.
