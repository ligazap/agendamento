---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-581: Aviso de vez pelo WhatsApp

## Contexto
O paciente que sai para o café perdia a chamada.

## Decisão
- Configuração `queue_turn_notice_settings` (admin): ligado e quantas senhas antes (1 a 10, padrão 3).
- Quando a fila da sala anda (chamada, liberação do guichê, transferência), quem tem essa quantidade ou menos à frente recebe `queue.turn_near` uma vez (`turn_notified_at`).
- A mensagem traz só o primeiro nome, a senha e a sala; é urgente (não espera a janela de envio).

## Consequências
- O LigaZap já aceita eventos com `mensagem_whatsapp`: sem mudança lá.
- Sem WhatsApp no cadastro, sem aviso.
