---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, convenio, sus, cotas]
---
# ADR-146: Cotas de vagas por convênio

## Contexto
Contratos com convênios e com o SUS costumam garantir um número de vagas, e a gestão quer reservar vagas para a primeira consulta. A agenda tratava todas as vagas como iguais: o primeiro que pedia ocupava.

## Decisão
- **Cota:**
  - profissional e, opcionalmente, procedimento;
  - todos os dias ou um dia da semana;
  - categoria (um convênio, SUS, particular ou primeira consulta);
  - vagas por dia;
  - quantos dias antes a sobra é liberada (padrão 2).
- **Regra:** quem é de outra categoria só ocupa a vaga se continuarem livres as vagas ainda reservadas no dia.
  - Reservadas = vagas da cota menos as já usadas pela categoria.
- **Vagas livres = capacidade do dia:** quantos horários cabem sem sobreposição, porque a grade oferece inícios a cada passo, e o passo pode ser menor que a duração.
- **Onde vale:**
  - na busca de horários, o dia some para o paciente fora da categoria, com o aviso;
  - no agendamento, retorna 409 `COTA_RESERVADA`, com a data da liberação;
  - o encaixe não ocupa vaga da grade e não é afetado.
- **Categoria do paciente:** pela cobertura avaliada (convênio, SUS ou particular) e pelo subtipo (primeira consulta).
- **Configuração:** só o administrador cria ou desativa cotas. A cota não muda: é desativada e criada de novo.

## Consequências
- **Migration 134:** `schedule_quotas`, com índice único das cotas ativas e gatilho que só deixa desativar. RLS e política.
- **Núcleo da agenda:**
  - `cotas.verificar` no agendamento, depois da cobertura;
  - `cotas.filtrar` na busca de horários.
  - Custo: duas consultas a mais por busca de consulta quando há cotas, e uma quando não há.
- **API:**
  - `GET /api/v1/schedule-quotas` (com a ocupação dos próximos dias);
  - `POST /schedule-quotas` e `/schedule-quotas/:id/deactivate`.
- **Aba "Cotas de vagas"** (prefixo `sq`).
- **e2e 98zzzm.**
