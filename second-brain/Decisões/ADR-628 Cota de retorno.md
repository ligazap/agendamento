---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, agenda]
---
# ADR-628: Cota de retorno

## Contexto
As cotas de vagas (ADR-146) já reservavam parte da agenda do profissional para um convênio, o SUS, o particular ou a **primeira consulta**. Faltava reservar vagas para **retorno**, equilibrando 1ª consulta × retorno no dia.

## Decisão
- Acrescenta a categoria `retorno` às cotas (`schedule_quotas`), ao lado de `primeira_consulta`. Migration 257 só troca o CHECK da coluna `category` (sem mexer em RLS, grants ou políticas).
- `cotas.ts`: `Perfil` ganha `retorno`; `combina`, `perfil()` e a contagem de uso passam a reconhecer o subtipo `retorno`.
- A busca de horários aceita `subtipo` (`primeira_consulta`/`retorno`/`parecer`): assim a vaga reservada para retorno aparece para quem vai marcar um retorno e some para os demais. Sem `subtipo`, cai no subtipo padrão do procedimento (comportamento antigo; portal e bot inalterados).
- No agendamento, a verificação de cota (409 `COTA_RESERVADA`) usa o subtipo real; o encaixe não é afetado.

## Consequências
- Reaproveita toda a mecânica de cotas (reserva, liberação N dias antes, desativação, auditoria, trava no banco, RLS).
- Na tela, a categoria "Retorno" entra no cadastro de cotas.
