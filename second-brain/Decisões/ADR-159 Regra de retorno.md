---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, retorno, faturamento]
---
# ADR-159: Regra de retorno sem cobrança

## Contexto
Convênios e a tabela particular costumam incluir o retorno em até N dias (ex.: 30) sem nova cobrança. A recepção conferia a data da última consulta à mão e o faturamento corrigia depois.

## Decisão
- **Regra:** por convênio (ou particular) e especialidade (ou todas).
  - Prazo de 1 a 90 dias, com a opção "só com o mesmo profissional".
  - Uma regra ativa por par; a da especialidade vale antes da geral.
  - Criada e desativada pelo faturamento ou pelo administrador. A desativação é final.
- **No agendamento:** a consulta marcada como **Retorno** dentro do prazo de uma consulta realizada da mesma especialidade sai sem cobrança.
  - A consulta de origem não pode ter sido, ela mesma, um retorno sem cobrança.
  - Fica ligada à origem (`appointments.return_of`), com valor previsto zero, situação financeira `isento_coberto` e o aviso.
  - Vale um retorno sem cobrança por consulta de origem. Cancelado ou remarcado, a origem volta a dar direito.
  - Fora do prazo, ou com a origem já usada, o retorno é cobrado normalmente, com o aviso.
- **Busca de horários** (recepção, com o paciente identificado): mostra até quando o retorno sai sem cobrança e a consulta de origem.
- **Sem regra, nada muda.**

## Consequências
- **Migration 145:**
  - `return_rules`, com RLS, política e gatilho;
  - coluna `appointments.return_of`, com FK e índice.
- **API:**
  - `GET /api/v1/return-rules` (regras, retornos sem cobrança de 30 dias);
  - `POST /return-rules` e `/:id/deactivate`;
  - o campo `resultados[].retorno` na busca.
- **Aba "Regras de retorno"** (prefixo `rr`) e aviso na busca de horários.
- **e2e 98zzzz.**
