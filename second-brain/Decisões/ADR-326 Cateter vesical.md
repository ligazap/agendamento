---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, ccih, enfermagem]
---
# ADR-326: Cateter vesical

## Contexto
A infecção urinária associada ao cateter vesical cai com o bundle diário e a retirada precoce. O carro de emergência, previsto neste lote, já existe no SOS (ADR-035).

## Decisão
- **Inserção:** indicação, data e quem inseriu. Uma ativa por paciente (409).
- **Bundle diário:**
  - itens: ainda indicada, sistema fechado, bolsa abaixo da bexiga, higiene do meato, fixação;
  - não conforme exige a observação;
  - sem indicação → alerta para retirar.
- **Retirada:** uma vez, com o motivo (trava `sonda_so_retira`).
- **Painel:**
  - dias de uso (alerta acima de 5; perioperatório acima de 1);
  - checagem de hoje;
  - conformidade do bundle em 30 dias.

## Consequências
- **Migration 225:** `urinary_catheters`, `urinary_catheter_checks`.
- **API:** `GET/POST /api/v1/urinary-catheters` (+`/:id/checks`, `/:id/remove`).
- **Aba "Cateter vesical"** (Assistencial). e2e 98zzzzzzzzzzzzd.
