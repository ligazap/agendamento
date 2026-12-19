---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, radiacao]
---
# ADR-230: Gestação e radiação

## Contexto
Exame com radiação ionizante ou contraste em gestante precisa de decisão médica. A confirmação era verbal e não ficava registrada.

## Decisão
- **Escopo:** tomografia, PET-CT, mamografia ou exame com contraste, paciente que não é do sexo masculino no cadastro, de 12 a 50 anos na data do exame (sem data de nascimento, vale).
- **Na marcação:** só um aviso.
- **No check-in:** sem a confirmação, recusa (`GESTACAO_NAO_CONFIRMADA`). A recepção registra uma vez: não gestante (declaração), beta-hCG negativo, não se aplica ou gestante.
- **Gestante:** bloqueia (`GESTANTE_RADIACAO`) até a liberação médica (admin: médico e motivo; uma vez, definitiva).
- **Painel do dia:** exames do escopo e a situação (a confirmar, gestante, liberada).

## Consequências
- **Migration 202:** `pregnancy_checks` (gatilho: o registro não muda; só a liberação, uma vez).
- **API:** `GET /api/v1/pregnancy-checks?data=`, `POST /api/v1/appointments/:id/pregnancy-check`, `POST /api/v1/pregnancy-checks/:id/release` (admin).
- **Aba "Gestação e radiação"**.
- e2e 98zzzzzzzzl.
