---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, pessoas, nr-32, sesmt]
---
# ADR-338: Saúde ocupacional

## Contexto
A NR-7 exige o ASO e a NR-32 a vacinação da equipe de saúde (hepatite B, dT e outras).

## Decisão
- **ASO (admin):** tipo, data, resultado (apto com restrição exige a restrição; inapto alerta) e o médico. O próximo vence em 1 ano; o demissional não tem próximo.
- **Vacinas:** hepatite B (3 doses), tríplice viral (2), dT (10 anos), influenza e covid (anuais). Dose sem a anterior → 422; repetida → 409.
- **Painel:** ASO em dia, a vencer (30 dias), vencido ou ausente, e as vacinas pendentes de cada colaborador.

## Consequências
- **Migration 227:** `occupational_exams` e `staff_vaccinations` (`so_insercao`; vencimento conferido no banco).
- **API:** `GET /api/v1/occupational-health`, `POST /api/v1/occupational-exams`, `POST /api/v1/staff-vaccinations`.
- **Aba "Saúde ocupacional"** (Apoio). e2e 98zzzzzzzzzzzzp.
