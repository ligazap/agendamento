---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, rotina, achados]
---
# ADR-404: Achados e perdidos

Parte da leva 7 de melhorias (ADR-400 a ADR-409): rotina administrativa do setor. Nada pago nem externo (ADR-006).

## Contexto
Objetos esquecidos por pacientes e acompanhantes ficavam numa gaveta sem registro.

## Decisão
- **Guardar:** registrar o item e o local (`POST /routine/lost-found`).
- **Ver:** a lista mostra os guardados e marca os com mais de 90 dias.
- **Tabela** `lost_found`.

## Consequências
- **Auditoria:** `registrar_achado`.
