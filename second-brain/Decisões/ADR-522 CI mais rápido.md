---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, ci, testes]
---
# ADR-522: CI mais rápido

## Contexto
O PR #239 ficou mais de 18 min esperando o check "telas". O job rodava em série quatro varreduras: acessibilidade nos dois temas,
celular, tempo de abertura e diálogos, cada uma sobre as ~330 telas. Cada push no PR ainda disparava outra execução completa sem
cancelar a anterior.

## Decisão
- **`concurrency`** no workflow: uma execução nova no mesmo PR cancela a anterior. Em `main`, nada é cancelado.
- **O job "telas" virou uma matriz de 4 jobs em paralelo** (`fail-fast: false`, 20 min de teto cada):
  - acessibilidade no tema claro (seção 6);
  - contraste no escuro e tempo de abertura (seções 6 e 9);
  - celular (seção 8);
  - diálogos pelo teclado (seção 10).
- **`UI_TEMA`** (novo, em `scripts/ui.cjs`) escolhe o tema da seção 6.

## Consequências
- O check mais lento cai de ~20 para ~10 min; os outros jobs (typecheck, e2e) já corriam em paralelo.
- Os nomes dos checks mudaram ("telas (celular)" etc.). `main` não tem proteção de branch, então nada a ajustar no GitHub.
