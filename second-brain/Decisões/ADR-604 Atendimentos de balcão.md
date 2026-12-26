---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-604: Atendimentos de balcão

## Contexto
A demanda do balcão que não gera senha (informação, documento, convênio) não era medida.

## Decisão
- Tabela `counter_services`: tipo, observação, paciente e guichê opcionais, quem atendeu.
- `POST /counter-services` e `GET /counter-services?de=&ate=` (equipe, até 31 dias): total, por tipo, por hora e por atendente, com os últimos registros.
- A tela tem um botão por tipo para registrar em um clique.

## Consequências
- O empréstimo de cadeiras, pedido junto, já existia (ADR-470 a 479: empréstimo de itens) e ficou de fora.
