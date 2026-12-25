---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes, portal]
---
# ADR-537: Pré-cadastro por link

## Contexto
A recepção digitava todo o cadastro na chegada.

## Decisão
- A recepção gera um link (`/portal/cadastro/<token>`, 7 dias); só o hash do token é guardado.
- Página do portal sem script (CSP), com CSRF por token; as funções `preregistration_lookup`/`preregistration_fill` (SECURITY DEFINER) leem e gravam só o pré-cadastro.
- Tela **Pré-cadastro por link**: copiar a mensagem para o WhatsApp, conferir (com aviso de duplicidade) e gravar no cadastro novo ou existente; cancelar.

## Consequências
- Na recepção, só a conferência com o documento.
