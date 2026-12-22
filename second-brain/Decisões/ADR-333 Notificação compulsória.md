---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, ccih, vigilancia-epidemiologica]
---
# ADR-333: Notificação compulsória

## Contexto
Os agravos da lista nacional devem ser notificados ao SINAN: os imediatos em 24 horas e os demais em 7 dias. O hospital precisa saber o que falta e o que atrasou.

## Decisão
- **Caso suspeito (equipe):** paciente, agravo da lista (22 agravos, imediatos ou semanais) e o horário; o prazo é calculado (o banco confere).
- **Notificação uma vez** com o número do SINAN; fora do prazo vai à auditoria.
- **Painel:** pendentes (atrasadas primeiro), notificadas em 30 dias e a contagem por agravo.

## Consequências
- **Migration 226:** `compulsory_notifications` (`so_completa`).
- **API:** `GET/POST /api/v1/compulsory-notifications`, `POST /:id/notify`.
- **Aba "Notificação compulsória"** (Apoio, junto da CCIH). e2e 98zzzzzzzzzzzzk.
