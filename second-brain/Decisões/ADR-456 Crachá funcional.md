---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, facilidades, crachas]
---
# ADR-456: Crachá funcional

Parte da leva 12 de melhorias (ADR-450 a ADR-459): facilidades da equipe. Nada pago nem externo (ADR-006).

## Contexto
Crachá identifica a equipe para pacientes e para o controle de acesso.

## Decisão
- **Emitir (admin e recepção):** código CRA-NNNNNN sequencial (gerado sob trava), pessoa, setor, função e validade (futura, até 5 anos).
- **Regra:** um crachá ativo por pessoa, também garantido no banco.
- **Busca:** por código, nome ou setor; um clique copia o código.

## Consequências
- **Tabela** `staff_badges`.
- **Auditoria:** `emitir_cracha`.
