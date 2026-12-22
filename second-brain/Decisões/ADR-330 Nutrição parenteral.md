---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, farmacia, nutricao, seguranca-do-paciente]
---
# ADR-330: Nutrição parenteral

## Contexto
A nutrição parenteral é de alta vigilância: osmolaridade alta em veia periférica causa flebite, glicose em excesso causa hiperglicemia, e a bolsa precisa da validação farmacêutica.

## Decisão
- **Prescrição do dia (recepção, admin, registrando a do médico):** via, peso, volume, glicose, aminoácidos e lipídeos, horas e osmolaridade; uma por paciente e dia. O sistema calcula as calorias (3,4/4/9 kcal/g) e a TIG (mg/kg/min).
  - periférica acima de 900 mOsm/L → 422;
  - TIG acima de 7 → 422; acima de 5, aviso.
- **Validação farmacêutica (farmácia, admin)** uma vez, por quem não registrou; sem ela não há glicemia (bolsa não liberada).
- **Glicemia capilar:** acima de 180 ou abaixo de 70 mg/dL alerta.

## Consequências
- **Migration 226:** `parenteral_orders` (`so_completa`; o banco confere a periférica e o validador diferente), `parenteral_glucose` (`so_insercao`).
- **API:** `GET/POST /api/v1/parenteral`, `POST /:id/validate`, `POST /:id/glucose`.
- **Aba "Nutrição parenteral"** (Assistencial). e2e 98zzzzzzzzzzzzh.
