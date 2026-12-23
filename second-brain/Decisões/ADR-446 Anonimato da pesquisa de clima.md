---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, engajamento, clima]
---
# ADR-446: Anonimato da pesquisa de clima

Parte da leva 11 de melhorias (ADR-440 a ADR-449): engajamento da equipe. Nada pago nem externo (ADR-006).

## Contexto
Sem anonimato verdadeiro, as respostas não são sinceras.

## Decisão
- **Participação:** guarda só um HMAC-SHA256 (pesquisa + pessoa, com o segredo do servidor), sem horário. Isso impede responder duas vezes, e quem lê o banco não descobre quem respondeu.
- **Resposta:** não tem identificação de quem respondeu, só o dia, e não pode ser alterada (gatilho).
- **Auditoria:** a resposta não é auditada; só a criação, o encerramento e cada visualização do resultado.

## Consequências
- **Limite conhecido:** com poucas respostas no mesmo dia, a ordem física no banco poderia sugerir correlação. O grupo mínimo (ADR-447) e a separação das tabelas reduzem esse risco.
