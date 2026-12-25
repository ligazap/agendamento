---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes, impressao]
---
# ADR-539: Pulseira e etiquetas

## Contexto
A identificação do paciente era escrita à mão.

## Decisão
- Na ficha, **Mais › Pulseira e etiquetas** abre uma página para imprimir: pulseira (25 mm) e 6 etiquetas 90 × 30 mm com nome, nascimento, prontuário, convênio, faixa de **ALERGIA** e código de barras Código 39 do prontuário, desenhado em SVG no próprio navegador (sem biblioteca).

## Consequências
- Identificação com dois identificadores (nome e nascimento), como pede a meta de segurança do paciente.
