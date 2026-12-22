---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, radioprotecao, equipe, lgpd]
---
# ADR-303: Trabalhadora gestante

## Contexto
Declarada a gravidez, a trabalhadora exposta passa a ter o limite de 1 mSv ao feto no restante da gestação, controlado pelo dosímetro abdominal. É um dado de saúde sensível.

## Decisão
- **Acesso:** tudo só admin (dado sensível).
- **Declaração:** trabalhadora, função, código do dosímetro abdominal, data da declaração (não futura) e parto previsto (até 300 dias depois).
  - Uma ativa por trabalhadora.
  - Encerrada (desativada) no fim da gestação.
- **Leitura mensal:** do mês da declaração até o atual; uma por mês; só inserção.
- **Soma:**
  - a partir de 0,5 mSv: investigação;
  - acima de 1 mSv: excedido, com o alerta para afastar da área controlada.
- **Painel:** soma, % do limite, meses sem leitura e semanas até o parto.

## Consequências
- **Migration 220:** `pregnant_workers` (trava `regra_so_desativa`), `pregnant_worker_doses` (trava `so_insercao`, único por mês).
- **API:**
  - `GET/POST /api/v1/pregnant-workers` (+`/:id/close`, `/:id/doses`), só admin.
- **Aba "Trabalhadora gestante"** (SADT). e2e 98zzzzzzzzzzzg.
