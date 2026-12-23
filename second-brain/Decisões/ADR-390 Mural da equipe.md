---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, equipe, mural]
---
# ADR-390: Mural da equipe

Parte da leva 6 de melhorias (ADR-390 a ADR-399): comunicação interna da equipe. Nada pago nem externo (ADR-006).

## Contexto
Os comunicados internos (simulados, mudanças de rotina, sistemas fora do ar) circulavam em grupos de mensagem pessoais, sem registro e sem saber quem leu.

## Decisão
- **Publicar:** o admin publica no mural (`POST /mural`) com título, texto, prioridade (informativo, importante, urgente), público (todos ou papéis) e validade de 1 a 90 dias.
- **Ver:** a equipe vê os vigentes do seu papel (`GET /mural`), os urgentes primeiro.
- **Retirar:** `POST /mural/:id/deactivate`; nada é apagado.
- **Tabela** `staff_announcements` (migration 231): RLS `tenant_isolation`, sem DELETE, sem acesso de anon e authenticated.

## Consequências
- **Auditoria:** `publicar_comunicado` e `retirar_comunicado`.
- **Sem paciente:** a tela pede para não escrever dado de paciente.
