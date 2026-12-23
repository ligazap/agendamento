---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, servicos-internos, malote]
---
# ADR-417: Malote de documentos entre setores

Parte da leva 8 de melhorias (ADR-410 a ADR-419): serviços internos entre setores. Nada pago nem externo (ADR-006).

## Contexto
Guias, contratos e documentos assinados circulavam entre setores sem protocolo, e às vezes se perdiam.

## Decisão
- **Remessa:** registrar (`POST /internal/dispatches`) com origem, destino, conteúdo e quantidade. Gera um código `MAL-AAAAMMDD-XXXX` para anotar no envelope; um clique copia o código.
- **Busca:** por código, setor ou conteúdo.
- **Tabela** `document_dispatches`.

## Consequências
- **Respostas:** origem igual ao destino → 400.
- **Auditoria:** `enviar_malote`.
