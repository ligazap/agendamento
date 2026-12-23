---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, gestao-administrativa, documentos]
---
# ADR-420: Documentos regulatórios com validade

Parte da leva 9 de melhorias (ADR-420 a ADR-429): gestão administrativa. Nada pago nem externo (ADR-006).

## Contexto
Alvará, licença sanitária, AVCB e CNES vencidos expõem o hospital a interdição e multa. As datas ficavam em planilhas soltas.

## Decisão
- **Cadastro (admin):** tipo, título, número, órgão, validade, responsável pela renovação e antecedência do aviso (15 a 180 dias, padrão 60). Rota `POST /admin-ops/documents`.
- **Tabela** `regulatory_documents` (migration 234): RLS `tenant_isolation`, sem DELETE, sem acesso de anon e authenticated.
- **Arquivar** em vez de apagar.

## Consequências
- **Sem upload de arquivo:** o documento original continua no arquivo físico ou digital do hospital.
- **Auditoria:** `criar_documento_regulatorio` e `editar_documento_regulatorio`.
