---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, acessibilidade]
---
# ADR-382: Pular para o conteúdo e avisos para leitor de tela

Parte da leva 5 de melhorias de interface (ADR-380 a ADR-389). Nada pago nem externo (ADR-006).

## Contexto
Quem navega só pelo teclado ou com leitor de tela passava pelo menu lateral inteiro a cada tela, e os avisos (toasts) não eram lidos.

## Decisão
- **Link "Pular para o conteúdo":** é o primeiro item do Tab e leva o foco à tela aberta.
- **Avisos:** a área de avisos passa a ser `role=status` com `aria-live=polite`.

## Consequências
- **Sem servidor.**
