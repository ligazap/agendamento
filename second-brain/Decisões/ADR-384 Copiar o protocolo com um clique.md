---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, copiar]
---
# ADR-384: Copiar o protocolo com um clique

Parte da leva 5 de melhorias de interface (ADR-380 a ADR-389). Nada pago nem externo (ADR-006).

## Contexto
O protocolo é repassado ao paciente, ao convênio e ao WhatsApp, e a equipe o copiava selecionando o texto.

## Decisão
- **Copiar:** um clique no protocolo da agenda copia o texto, com aviso.
- **Outros lugares:** qualquer elemento com `data-copiar` ganha o mesmo comportamento.

## Consequências
- **Sem servidor.**
