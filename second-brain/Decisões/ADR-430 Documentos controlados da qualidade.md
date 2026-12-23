---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, qualidade, documentos]
---
# ADR-430: Documentos controlados da qualidade

Parte da leva 10 de melhorias (ADR-430 a ADR-439): documentos da qualidade e comissões. Nada pago nem externo (ADR-006).

## Contexto
POPs, protocolos e manuais circulavam em pastas e versões impressas diferentes. Isso é falha comum em auditoria de acreditação.

## Decisão
- **Documento controlado:** tipo (POP, protocolo, manual, política, formulário), título, setor e prazo de revisão (6 a 60 meses, padrão 24).
- **Código automático por tipo:** POP-001, PRT-001, MAN-001, POL-001, FOR-001. O código é gerado sob trava para não repetir.
- **Tabela** `quality_documents` (migration 235): RLS `tenant_isolation`, sem DELETE, sem acesso de anon e authenticated.

## Consequências
- **Arquivar** em vez de apagar (admin).
- **Auditoria:** `criar_documento_qualidade` e `editar_documento_qualidade`.
