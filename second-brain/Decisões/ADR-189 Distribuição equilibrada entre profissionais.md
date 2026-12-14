---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, recepcao, bot]
---
# ADR-189: Distribuição equilibrada entre profissionais

## Contexto
A busca de horários devolve os horários em ordem de data. Sem profissional escolhido, o primeiro horário costuma ser sempre do mesmo médico, que fica sobrecarregado enquanto o colega da mesma especialidade tem a agenda vazia.

## Decisão
- **Regra por especialidade (ou geral)**, com a janela em dias (1 a 31, padrão 7). Uma ativa por especialidade; só é desativada.
- **Na busca sem profissional escolhido:** os horários de quem tem menos agendamentos (agendado, confirmado, em atendimento ou realizado) nos próximos N dias vêm primeiro; dentro do mesmo profissional, a ordem do horário.
- **Não se aplica** quando o profissional é informado ou quando o paciente prefere um profissional (ADR-152). Os horários preferidos continuam na frente.
- A equipe vê o bloco `distribuicao` (carga de cada profissional); o bot recebe só a ordem.
- **Painel:** carga e participação de cada profissional ativo da especialidade.

## Consequências
- **Migration 174:** `balanced_distribution_rules`, com RLS, política e gatilho.
- **API:** `GET` e `POST /api/v1/balanced-distribution`, `POST /balanced-distribution/:id/deactivate`, `GET /balanced-distribution/load?especialidade_id=`.
- A busca continua limitada a `limite` horários em ordem de data; a reordenação vale dentro desse conjunto.
