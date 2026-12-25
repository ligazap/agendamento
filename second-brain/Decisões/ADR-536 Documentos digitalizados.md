---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-536: Documentos digitalizados

## Contexto
RG, carteirinha, pedido médico e termos ficavam em papel.

## Decisão
- Aba **Documentos** da ficha com anexos (PDF ou imagem até 2 MB; assinatura do arquivo conferida no servidor; imagens grandes reduzidas no navegador).
- `patient_attachments` imutável (gatilho): retirar exige motivo e só marca; abrir um anexo é auditado (`anexo_visto`).
- Tipos: identidade, carteirinha, pedido médico, termo, laudo externo, comprovante, outro; validade opcional com aviso de vencido.

## Consequências
- A elegibilidade (ADR-540) avisa quando a carteirinha não está digitalizada.
