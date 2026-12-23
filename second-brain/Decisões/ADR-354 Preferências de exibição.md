---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, preferencias]
---
# ADR-354: Preferências de exibição

Parte da leva 2 de melhorias de interface (ADR-350 a ADR-359), que continua o [[ADR-349 Padrão visual das telas, Meu dia, favoritos e tema escuro|ADR-349]]. Nada pago nem externo (ADR-006).

## Contexto
Monitores distantes, plantão noturno, pessoas com baixa visão e quem precisa ver muitas linhas pediam ajustes diferentes.

## Decisão
O botão "Preferências" no rodapé do menu abre um painel com:
- **Tamanho do texto:** 90%, 100%, 112% ou 125%.
- **Contraste:** normal ou alto, com foco bem visível.
- **Densidade das tabelas:** confortável ou compacta.
- **Tema:** claro ou escuro.
- **Proteção de tela:** desligada ou após 5, 10, 15 ou 30 minutos.

Tudo fica guardado no navegador (`lsPrefs`) e é aplicado antes do login.

## Consequências
- **Sem servidor:** cada computador guarda o seu jeito, sem dado pessoal.
- **Padrão:** o botão "Restaurar padrão" volta tudo ao original.
