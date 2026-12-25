---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-564: Atraso do médico

## Contexto
Quando o médico atrasa, a recepção avisa paciente por paciente, sem registro.

## Decisão
- `professional_delays`: o atraso de hoje por profissional (5 a 300 min, um em aberto por dia; informar de novo atualiza); tela **Atraso do médico** (recepção e admin).
- Aparece na TV (faixa no rodapé) e no portal do paciente com consulta hoje; a lista traz os pacientes do dia com a mensagem pronta e o link do WhatsApp, e o envio fica registrado na ficha (`patient_messages`, tipo atraso).

## Consequências
- O motivo não sai para o paciente.
