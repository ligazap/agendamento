---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-588: Senha no celular

## Contexto
O paciente não podia sair de perto da TV para acompanhar a senha.

## Decisão
- A senha impressa traz um QR com `/senha/<código>`: 16 caracteres aleatórios (80 bits), criados na primeira impressão e mantidos na 2ª via.
- A página é pública, sem script e com `Cache-Control: no-store`; mostra a senha, a sala, a situação e, aguardando, quantas pessoas há antes e a espera (fila virtual, ADR-195). Não mostra nome nem procedimento.
- A função `queue_ticket_lookup` (SECURITY DEFINER, só `ligasystem_app`) acha a senha de hoje ou de ontem de hospital ativo.

## Consequências
- Atualiza a cada 20 s.
