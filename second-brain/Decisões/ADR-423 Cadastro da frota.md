---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, gestao-administrativa, frota]
---
# ADR-423: Cadastro da frota

Parte da leva 9 de melhorias (ADR-420 a ADR-429): gestão administrativa. Nada pago nem externo (ADR-006).

## Contexto
Ambulâncias e veículos administrativos não tinham controle de km, licenciamento nem seguro.

## Decisão
- **Cadastro (admin):** placa no padrão antigo ou Mercosul, normalizada (sem hífen, maiúsculas) e única; modelo; tipo (ambulância básica, ambulância UTI, administrativo); km; licenciamento; seguro; intervalo de revisão.
- **Tabela** `fleet_vehicles`.
- **Desativar** em vez de apagar.

## Consequências
- **Respostas:** placa repetida → 409 `PLACA_CADASTRADA`.
- **Auditoria:** `criar_veiculo` e `editar_veiculo`.
