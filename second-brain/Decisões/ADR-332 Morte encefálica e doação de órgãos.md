---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, uti, transplantes, protocolos]
---
# ADR-332: Morte encefálica e doação de órgãos

## Contexto
A Resolução CFM 2.173/2017 define o diagnóstico de morte encefálica; a notificação à central de transplantes é obrigatória. O módulo de transplantes (central de ofertas) não cobre o protocolo à beira-leito.

## Decisão
- **Abertura:** causa e os 6 pré-requisitos (falta algum → 422 com a lista). O intervalo entre os exames vem da idade: 7 dias a 2 meses 24 h; até 24 meses 12 h; depois 1 h. Menos de 7 dias → 422. Um aberto por paciente.
- **Etapas, uma vez cada:** 1º e 2º exame clínico (médicos diferentes, depois do intervalo), apneia, exame complementar, conclusão (com todas), notificação à central e entrevista familiar (depois da conclusão, com a decisão da doação), interrupção (antes da conclusão).
- **Painel:** próxima etapa e os confirmados sem a notificação.

## Consequências
- **Migration 226:** `brain_death_protocols` e `brain_death_steps` (`so_insercao`; etapa única por protocolo).
- **API:** `GET/POST /api/v1/brain-death`, `POST /:id/steps`.
- **Aba "Morte encefálica"** (Assistencial). e2e 98zzzzzzzzzzzzj.
