---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-570: Pacientes que não chegaram

## Contexto
O atraso do paciente só era notado quando o médico reclamava.

## Decisão
- `GET /appointments-not-arrived?minutos=15` (5 a 180): agendamentos de hoje, agendado ou confirmado, cujo horário passou da tolerância sem senha ativa; teleconsulta fica de fora.
- Cada linha traz a mensagem pronta e o link wa.me (telefone mascarado na lista); o aviso fica nas comunicações (tipo "não chegou") e a recepção pode registrar a falta.

## Consequências
- Hospital que não usa a senha verá todos como "não chegou".
