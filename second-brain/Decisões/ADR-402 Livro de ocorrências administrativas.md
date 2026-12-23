---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, rotina, ocorrencias]
---
# ADR-402: Livro de ocorrências administrativas

Parte da leva 7 de melhorias (ADR-400 a ADR-409): rotina administrativa do setor. Nada pago nem externo (ADR-006).

## Contexto
Problemas de equipamento, estrutura, segurança e atendimento eram relatados de boca e sem acompanhamento.

## Decisão
- **Registrar:** a equipe registra (`POST /routine/occurrences`) com setor, categoria, gravidade (baixa, média, alta) e descrição.
- **Ver:** abertas primeiro, por gravidade.
- **Tabela** `occurrence_log`.

## Consequências
- **Escopo:** não substitui a notificação de evento adverso (segurança do paciente). A tela pede para não colocar dado clínico.
- **Auditoria:** `registrar_ocorrencia`.
