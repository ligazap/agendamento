---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, convenios]
---
# ADR-551: Carteirinhas a vencer

## Contexto
Carteirinha vencida descoberta na chegada atrasa o atendimento e gera glosa.

## Decisão
- Tela **Carteirinhas a vencer** (`GET /insurance-cards/expiring?dias=`): pacientes agendados nos próximos 7 a 90 dias com carteirinha vencida, sem validade, vencendo antes do atendimento ou até 30 dias depois; número mascarado.
- Botão **WhatsApp** com a mensagem pronta (link wa.me, envio manual, sem evento novo no LigaZap) que registra o aviso na ficha (`POST /patients/:id/mensagens`); quem recusou mensagens não essenciais (LGPD) não tem o botão.

## Consequências
- A recepção avisa antes; o aviso aparece em Comunicações (ADR-553).
