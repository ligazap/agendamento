---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, suporte, interface]
---
# ADR-689: Central de ajuda

## Contexto
O Conceive tem um menu único de suporte. No Croft, os recursos existiam, mas espalhados: F1, Novidades, tour, atalhos, relato de problema, chamados e status. Quem relatava um problema também não via a resposta.

## Decisão
- "Ajuda e suporte", no menu do usuário, reúne tudo em três grupos: aprender a usar, pedir ajuda e, para o admin, administração do sistema.
- "Meus relatos" (`GET /api/v1/me/interface-reports`) mostra o que a pessoa relatou e a resposta do administrador. A autoria vem da auditoria, e não do nome.
- "Relatar um problema" e "Relatos recebidos" saem de Minha conta, para não ficarem em dois lugares.

## Consequências
- Sem migration e sem serviço pago de atendimento (ADR-006).
