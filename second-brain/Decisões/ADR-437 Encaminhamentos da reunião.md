---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, qualidade, comissoes]
---
# ADR-437: Encaminhamentos da reunião

Parte da leva 10 de melhorias (ADR-430 a ADR-439): documentos da qualidade e comissões. Nada pago nem externo (ADR-006).

## Contexto
Deliberação sem dono e prazo não acontece.

## Decisão
- **Criar:** enquanto a ata está aberta, encaminhamentos com o quê, responsável e prazo (não antes da reunião).
- **Concluir:** qualquer pessoa da equipe, com nota.
- **Cancelar:** quem abriu a reunião, ou o admin, com motivo. Encerrado de novo → 409.
- **Atraso:** pendente com o prazo passado aparece como atrasado.

## Consequências
- **Tabela** `meeting_actions`.
- **Auditoria:** `criar_encaminhamento`, `concluir_encaminhamento` e `cancelar_encaminhamento`.
