---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, enfermagem, seguranca-do-paciente]
---
# ADR-325: NEWS2

## Contexto
O escore de alerta precoce (NEWS2) identifica a deterioração clínica a partir dos sinais vitais e define a frequência de monitorização e a escalada.

## Decisão
- **Aferição:** FR, SpO₂ (escala 1), O₂ suplementar, temperatura, PAS, FC e consciência (ACVPU). O serviço pontua cada parâmetro.
- **Risco e próxima aferição:**
  - 0 → 12 h;
  - 1–4 → 4 h (baixo);
  - um parâmetro com 3 → 1 h (baixo-médio, avaliação médica);
  - 5–6 → 1 h (médio, avaliação urgente);
  - ≥ 7 → 15 min (alto, time de resposta rápida do SOS).
- O banco confere o risco alto e o prazo. Só inserção.
- **Painel:** o último de cada paciente, alto primeiro, e as aferições atrasadas.

## Consequências
- **Migration 225:** `news_scores`.
- **API:** `GET/POST /api/v1/news-scores`.
- **Aba "NEWS2"** (Assistencial). e2e 98zzzzzzzzzzzzc.
