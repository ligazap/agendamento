---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, webhooks, integracao, ligazap]
---
# ADR-188: Destinos dos webhooks

## Contexto
Os eventos para o LigaZap só saíam se houvesse uma linha em `webhook_subscriptions`, criada por SQL. Em produção havia apenas os destinos de demonstração (inativos, em localhost). Pedir ao hospital que rode SQL com o segredo é arriscado e o segredo passaria por chat.

## Decisão
- **Aba Webhooks (administrador):** lista os destinos (URL, eventos, situação, último envio, pendentes e último erro) e permite criar, editar (URL, novo segredo, ativar ou desativar) e testar.
- **Segredo:** 16 a 200 caracteres; gravado e nunca devolvido pela API nem mostrado na tela. Trocar exige digitar outro.
- **URL:** só `https` em host público (sem IP, localhost, `.local`, `.internal`, `.lan`, nem usuário e senha na URL).
- **Testar:** enfileira o evento `webhook.test` só para aquele destino; o despachante entrega com a assinatura de sempre (202).
- **Sem DELETE:** o destino é desativado, mantendo o histórico das entregas.

## Consequências
- **Sem migration:** usa `webhook_subscriptions` e `webhook_outbox`.
- **API:** `GET` e `POST /api/v1/webhooks/subscriptions`, `PATCH /webhooks/subscriptions/:id`, `POST /webhooks/subscriptions/:id/test`; auditoria `webhook_subscription` (criação, alteração e teste; o segredo aparece só como "definido" ou "trocado").
- **LigaZap:** em Configurações > Integração da agenda, "Gerar segredo" e copiar a URL; aqui, "Novo destino" com essa URL e esse segredo, e "Testar" (o LigaZap registra `sem_mensagem`).
