---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, agenda]
---
# ADR-629: Feriados locais do hospital

## Contexto
Só os feriados nacionais (e pontos facultativos) eram calculados em código. Os estaduais, municipais e as datas próprias (recesso, padroeiro, aniversário da cidade) tinham de ser bloqueados à mão como "Novo bloqueio".

## Decisão
- Nova tabela `tenant_holidays` (migration 258): `name`, `holiday_date`, `recurring` (repete todo ano no mesmo dia/mês), `active`; RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE), REVOKE de anon/authenticated, gatilho que só deixa mudar `active` (não se edita: desativa e cria de novo).
- `bloqueios.ts`: `listarFeriadosLocais` (projeta a data no ano pedido, marca `ja_bloqueado`), `criarFeriadoLocal` (409 `FERIADO_EXISTENTE` por nome+data), `desativarFeriadoLocal`, `aplicarFeriadosLocais` (bloqueia o hospital inteiro, dia todo, reaproveitando o `criar`). Auditado em `tenant_holiday`.
- Rotas `/holidays/local` (GET STAFF; POST, apply e deactivate recepção).
- Na aba Feriados, os locais aparecem junto dos nacionais, com cadastro inline (nome, data, "repete todo ano"), aplicação em lote e os afetados oferecidos à Remarcação em lote.

## Consequências
- Fevereiro 29 recorrente é pulado em anos não bissextos.
- SW: cache `croft-interface-v43`; novidade para a equipe.
