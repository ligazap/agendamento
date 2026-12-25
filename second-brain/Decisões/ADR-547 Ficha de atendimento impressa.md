---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-547: Ficha de atendimento impressa

## Contexto
O médico em consultório sem computador precisava de uma folha com os dados do atendimento.

## Decisão
- `GET /appointments/:id/faa` (equipe): página A4 com paciente, alergias, alertas, convênio/guia, protocolo em código de barras e campos em branco (queixa, exame, conduta, CID) e assinaturas.
- Botão **Ficha de atendimento** nas ações do agendamento e no detalhe; a impressão é auditada (`faa_impressa`).

## Consequências
- Atendimento em papel continua possível sem perder a identificação do paciente.
