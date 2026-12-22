---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, medicina-nuclear, terapia]
---
# ADR-312: Terapia com Lu-177

## Contexto
A terapia com lutécio-177 (PSMA na próstata, DOTATATE nos tumores neuroendócrinos) é dada em ciclos, com intervalo mínimo, número máximo e exames pré-ciclo que podem contraindicar a dose.

## Decisão
- **Registro do ciclo administrado (farmácia, admin):** data não futura, atividade (GBq) e exames dos 14 dias antes (422 EXAMES_FORA_DO_PRAZO).
- **Critérios (422 CRITERIO_NAO_ATENDIDO com os itens):**
  - plaquetas ≥ 75 mil, neutrófilos ≥ 1.500, Hb ≥ 8 g/dL;
  - filtração renal ≥ 30 (PSMA) ou ≥ 40 mL/min (DOTATATE).
- **Ciclos:**
  - intervalo de 6 (PSMA) ou 8 semanas (DOTATATE): 422 INTERVALO_MINIMO;
  - máximo de 6 ou 4: 422 CICLOS_ESGOTADOS;
  - o banco confere os limites.
- **Cancelamento:** só o último ciclo (registro errado), com o motivo.
- **Painel:** ciclos por paciente e a data a partir da qual o próximo é possível.

## Consequências
- **Migration 223:** `lu177_cycles` (trava `regra_so_desativa`; ciclo único por paciente e agente).
- **API:**
  - `GET/POST /api/v1/lu177-cycles` (+`/:id/cancel`).
- **Aba "Terapia com Lu-177"** (SADT). e2e 98zzzzzzzzzzzp.
