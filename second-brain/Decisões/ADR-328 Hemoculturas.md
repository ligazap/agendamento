---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, ccih, laboratorio, seguranca-do-paciente]
---
# ADR-328: Hemoculturas

## Contexto
A hemocultura orienta o antibiótico na sepse; a coleta de 2 pares antes do antibiótico e a contaminação abaixo de 3% são indicadores de qualidade da CCIH.

## Decisão
- **Coleta (equipe):** paciente, horário (não futuro), pares (1 a 4) e se foi antes do antibiótico. Menos de 2 pares ou depois do antibiótico geram avisos.
- **Resultado uma vez:** negativo, positivo ou contaminante; positivo e contaminante exigem o germe. O positivo alerta para comunicar o médico e a CCIH.
- **Painel:** pendentes (atrasadas após 5 dias sem laudo) e positivos dos últimos 7 dias; indicadores de 30 dias (contaminação, 2 pares, antes do antibiótico).

## Consequências
- **Migration 226:** `blood_cultures`, com a trava `so_completa` (nova: completa uma vez os campos vazios, nada preenchido muda).
- **API:** `GET/POST /api/v1/blood-cultures`, `POST /:id/result`.
- **Aba "Hemoculturas"** (Apoio, junto da CCIH). e2e 98zzzzzzzzzzzzf.
