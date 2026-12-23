---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, engajamento, reconhecimento]
---
# ADR-443: Mural de reconhecimento

Parte da leva 11 de melhorias (ADR-440 a ADR-449): engajamento da equipe. Nada pago nem externo (ADR-006).

## Contexto
Reconhecimento entre colegas melhora o clima e reforça os valores do hospital.

## Decisão
- **Reconhecer:** o nome e o setor do colega, o valor demonstrado (cuidado, trabalho em equipe, segurança, inovação, acolhimento, dedicação) e a mensagem.
- **Aplauso:** um por pessoa; quem escreveu não aplaude.
- **Mural e destaques:** o mural mostra 90 dias; os 5 mais reconhecidos em 30 dias ficam em destaque.
- **Limite:** 10 reconhecimentos por pessoa por dia (429).

## Consequências
- **Tabelas** `staff_recognitions` e `staff_recognition_claps`.
- **Auditoria:** `reconhecer_colega`.
