---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, farmacia, rdc]
---
# ADR-305: Temperatura da geladeira

## Contexto
Medicamentos, vacinas, reagentes e parte dos contrastes ficam refrigerados (2 a 8 °C) e a temperatura precisa de registro periódico, com a conduta em cada excursão.

## Decisão
- **Refrigeradores (admin):** nome único entre os ativos, conteúdo e faixa (padrão 2 a 8 °C). Só desativados.
- **Leitura (equipe):** a temperatura. Fora da faixa é excursão e exige a conduta (422 CONDUTA_OBRIGATORIA; o banco confere). Só inserção.
- **Situação:**
  - em dia;
  - leitura pendente (nenhuma há mais de 12 horas);
  - excursão (a última leitura fora da faixa).
- **Painel:** última leitura e excursões dos últimos 7 dias.

## Consequências
- **Migration 221:** `fridges` (trava `regra_so_desativa`), `fridge_readings` (trava `so_insercao`).
- **API:**
  - `GET/POST /api/v1/fridges` (+`/:id/deactivate`, `/:id/readings`).
- **Aba "Temperatura da geladeira"** (SADT). e2e 98zzzzzzzzzzzi.
