---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, fila]
---
# ADR-598: Senha pelo WhatsApp

## Contexto
O paciente só tinha a senha no papel; quem perde o papel ou está fora da recepção não sabe a vez.

## Decisão
- Regra `queue_rules.whatsapp_ticket` (admin, `PUT /queue/rules {senha_whatsapp}`), desligada por padrão.
- Com a regra ligada e o WhatsApp no cadastro, a senha emitida (recepção, portal ou totem) gera o evento `queue.ticket_issued` com a senha, a sala e o link da senha no celular (ADR-588), sem o procedimento.
- O evento é urgente (não espera a janela de envio). Auditoria `senha_whatsapp`.

## Consequências
- O link só sai quando `PUBLIC_BASE_URL` está definido; sem ele, a mensagem leva só a senha e a sala.
