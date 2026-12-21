---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, recepcao]
---
# ADR-278: Cópia de imagens

## Contexto
O paciente pede a cópia das imagens do exame (CD, pendrive ou link) para levar ao médico. O pedido era anotado à parte, sem prazo nem registro de quem retirou.

## Decisão
- **Pedido (recepção), só do exame realizado:** mídia, quem pediu, a taxa (0 a R$ 1.000; 0 = sem cobrança) e o prazo em dias úteis (1 a 15, padrão 3).
- **Fecha uma vez:** entregue (a quem, ou o endereço do link) ou cancelado com o motivo.
- **Painel do período:** abertos (atrasados em destaque), entregues e o total das taxas entregues.
- A taxa é registrada aqui; a cobrança segue no caixa.

## Consequências
- **Migration 214:** `image_copy_requests` (trava `fechamento_unico`).
- **API:** `POST /api/v1/appointments/:id/image-copies`, `POST /api/v1/image-copies/:id/deliver|cancel`, `GET /api/v1/image-copies?dias=`.
- **Aba "Cópia de imagens"** (SADT).
- e2e 98zzzzzzzzzzh.
