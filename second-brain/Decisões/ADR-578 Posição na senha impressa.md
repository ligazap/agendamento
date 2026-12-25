---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-578: Posição na senha impressa

## Contexto
A posição na fila e a espera estimada já existiam (fila virtual, ADR-195) no portal, mas não no papel; e a fila virtual contava quem ainda estava no guichê (ADR-575).

## Decisão
- A senha impressa mostra quantas pessoas há antes e a espera estimada, com a regra da fila virtual ativa.
- Correção: a fila virtual só conta a senha liberada do guichê (ou sem etapa de guichê).

## Consequências
- Sem regra ativa, a senha sai como antes.
- Não é módulo novo: complementa o ADR-195.
