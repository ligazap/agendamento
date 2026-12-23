---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, emprestimos]
---
# ADR-477: Empréstimo de itens a pacientes e acompanhantes

Parte da leva 14 de melhorias (ADR-470 a ADR-479): voluntariado, refeitório da equipe e empréstimo de itens. Nada pago nem externo (ADR-006).

## Contexto
Cadeiras de rodas, andadores e cobertores emprestados na portaria somem pelos andares.

## Decisão
- **Catálogo (admin):** código único e tipo (cadeira de rodas, andador, muleta, cobertor, travesseiro, carregador, cadeira do acompanhante, outro).
- **Empréstimo (toda a equipe):** responsável, relação (paciente, acompanhante, visitante), 4 últimos caracteres do documento, local (leito, sala) e prazo em horas (até 30 dias).
- **Limite:** um empréstimo aberto por item, também garantido no banco.
- **Tabelas** `loan_items` e `item_loans`.

## Consequências
- **Auditoria:** `criar_item` e `emprestar_item`.
