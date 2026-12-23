---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, alertas]
---
# ADR-352: Alertas ao vivo

Parte da leva 2 de melhorias de interface (ADR-350 a ADR-359), que continua o [[ADR-349 Padrão visual das telas, Meu dia, favoritos e tema escuro|ADR-349]]. Nada pago nem externo (ADR-006).

## Contexto
O Meu dia (ADR-349) mostrava as pendências só na tela inicial e só ao abri-la.

## Decisão
- **Atualização:** a cada 60 s, com a aba visível e a tela não protegida, o sistema relê `GET /meu-dia`.
- **Menu:** cada tela com pendência ganha um contador (amarelo para atenção, vermelho para alerta) e o grupo ganha um ponto.
- **Título da aba:** mostra "(N)" quando há alertas.
- **Meu dia:** mostra "ao vivo, atualizado às HH:MM".

## Consequências
- **Servidor:** nenhuma rota nova; a contagem é a mesma do Meu dia.
- **Teste:** o e2e garante que todo indicador aponta para uma tela que existe no menu.
