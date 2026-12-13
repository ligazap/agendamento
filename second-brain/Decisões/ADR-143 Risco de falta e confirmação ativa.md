---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, absenteismo, confirmacao, faltas]
---
# ADR-143: Risco de falta e confirmação ativa

## Contexto
O lembrete pelo WhatsApp não alcança todos os pacientes. A recepção liga para confirmar, mas sem ordem de prioridade e sem registro das tentativas. A aba Faltosos olha para trás (quem faltou); faltava olhar para frente (quem tende a faltar).

## Decisão
- **Lista dos próximos dias** (de amanhã até 1 a 7 dias), com o escore de risco de falta:
  - 2 pontos por falta nos últimos 12 meses (até 6);
  - 1 ponto se faltou em 30% ou mais dos atendimentos (com 3 ou mais);
  - 1 ponto por primeira consulta;
  - 1 ponto se marcado com 30 dias ou mais de antecedência;
  - 1 ponto se ainda não confirmado;
  - 1 ponto se a última ligação ficou sem contato.
  - Risco baixo vai de 0 a 1, médio de 2 a 3 e alto de 4 ou mais.
- **Ordem da lista:** não confirmados primeiro, depois maior risco, depois horário.
- **Ligação:** confirmou, cancelou, pediu para remarcar, sem contato ou deixou recado.
  - Confirmou: confirma o agendamento.
  - Cancelou: cancela o agendamento, com motivo.
  - A ligação guarda o escore do momento e não se altera.
- **Sugestão de encaixe:** consulta de risco alto não confirmada (o encaixe da agenda aceita a sobreposição).
- **Taxa de faltas dos últimos 30 dias** no resumo.
- O escore é uma regra simples e explicável (os motivos aparecem na lista), não um modelo estatístico; pode ser recalibrado com os dados do hospital.

## Consequências
- **Migration 131:** `confirmation_calls`, só com SELECT e INSERT para o app, e gatilho que impede alterar. RLS e política.
- **API:**
  - `GET /api/v1/confirmations?dias=` e `/confirmations/:id/calls`;
  - `POST /confirmations/:id/calls`.
- **Aba "Confirmação ativa"** (prefixo `cn`).
- **e2e 98zzzj.**
