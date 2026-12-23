---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, emprestimos]
---
# ADR-478: Devolução, atrasos e manutenção dos itens

Parte da leva 14 de melhorias (ADR-470 a ADR-479): voluntariado, refeitório da equipe e empréstimo de itens. Nada pago nem externo (ADR-006).

## Contexto
Item danificado devolvido sem registro volta a ser emprestado com defeito.

## Decisão
- **Devolução:** com o estado:
  - em ordem: volta a ficar disponível;
  - danificado: exige a descrição e vai para manutenção;
  - não devolvido: sai de uso.
- **Liberação:** só o admin tira o item da manutenção, com o que foi feito.
- **Atraso:** empréstimo com prazo vencido aparece destacado e soma no contador.
- **Histórico:** de cada item.

## Consequências
- **Auditoria:** `devolver_item` e `liberar_item`.
