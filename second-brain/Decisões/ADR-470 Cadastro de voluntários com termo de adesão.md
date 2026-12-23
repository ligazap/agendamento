---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, voluntariado]
---
# ADR-470: Cadastro de voluntários com termo de adesão

Parte da leva 14 de melhorias (ADR-470 a ADR-479): voluntariado, refeitório da equipe e empréstimo de itens. Nada pago nem externo (ADR-006).

## Contexto
O hospital oncológico recebe voluntários (acolhimento, recreação, leitura, capelania, beleza e autoestima). A Lei 9.608/98 exige termo de adesão, e sem controle há voluntário sem termo atuando.

## Decisão
- **Cadastro (admin e recepção):** nome (único entre os ativos), áreas habilitadas e o termo: data de assinatura (não futura) e validade (futura, até 1 ano).
- **Renovação:** um novo termo substitui as datas.
- **Inativação:** com motivo; cancela as inscrições futuras.
- **Lista:** situação do termo (em dia, a vencer em 30 dias, vencido), horas no ano e faltas em 90 dias.
- **Tabela** `volunteers` (migration 239).

## Consequências
- **Auditoria:** `cadastrar_voluntario`, `renovar_termo` e `inativar_voluntario`.
- **Acesso:** o agente do WhatsApp é bloqueado.
