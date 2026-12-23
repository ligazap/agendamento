---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, engajamento, reconhecimento]
---
# ADR-444: Moderação do mural

Parte da leva 11 de melhorias (ADR-440 a ADR-449): engajamento da equipe. Nada pago nem externo (ADR-006).

## Contexto
Uma mensagem pode citar um paciente ou ser inadequada.

## Decisão
- **Ocultar (admin):** com motivo, sem apagar.
- **Efeito:** a mensagem oculta some do mural da equipe e não recebe aplausos; o admin continua vendo, com o motivo.

## Consequências
- **Auditoria:** `ocultar_reconhecimento`.
