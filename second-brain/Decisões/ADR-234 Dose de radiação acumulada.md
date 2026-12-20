---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, radiacao]
---
# ADR-234: Dose de radiação acumulada

## Contexto
O paciente oncológico faz muitas tomografias e PET-CT. Exame repetido sem necessidade soma dose. O hospital quer um freio com justificativa médica acima de um número de exames no período.

## Decisão
- **Contagem:** tomografias e PET-CT do paciente (agendados, confirmados, em atendimento e realizados) na janela da configuração ativa, até o dia do exame, contando o novo. Mamografia e radiografia ficam fora (dose baixa).
- **Configuração:** máximo de exames (2 a 50) e janela (30 a 730 dias), criada pelo admin; só desativada. Sem configuração, a regra não vale.
- **Acima do limite:** bot e portal não marcam (`RADIACAO_ACUMULADA`); a recepção marca com a pendência e um aviso; o check-in espera a justificativa médica (admin: médico e motivo; definitiva).
- **Histórico do paciente** e **painel** das pendências.

## Consequências
- **Migration 203:** `radiation_settings` e `radiation_justifications`.
- **API:** `GET /api/v1/radiation-justifications`, `POST /:id/justify` (admin), `POST /api/v1/radiation-settings` (+ `/:id/deactivate`), `GET /api/v1/patients/:id/radiation-exposure`.
- **Aba "Radiação acumulada".**
- Conta exames, não a dose em mSv (o LigaSystem não recebe a dose do equipamento).
- e2e 98zzzzzzzzp.
