---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-561: Paciente estrangeiro

## Contexto
O cadastro exige CPF; o estrangeiro sem CPF não era atendido no sistema.

## Decisão
- Campos `documento_tipo` (passaporte, RNE/CRNM, outro), `documento_numero` (maiúsculas, 3 a 30 caracteres) e `nacionalidade`; o CPF passa a ser opcional só com o documento.
- Único por hospital (409 `DOCUMENTO_EM_USO`); a busca acha pelo número; o totem aceita o número do documento.
- Na edição, o CPF em branco não apaga o CPF gravado.

## Consequências
- A ficha e a lista mostram o documento quando não há CPF.
