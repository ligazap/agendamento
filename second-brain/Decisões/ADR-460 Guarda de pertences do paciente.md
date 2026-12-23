---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, hotelaria, pertences]
---
# ADR-460: Guarda de pertences do paciente

Parte da leva 13 de melhorias (ADR-460 a ADR-469): pertences do paciente, achados e perdidos e uniformes. Nada pago nem externo (ADR-006).

## Contexto
Na internação ou num exame com sedação, o paciente entrega roupas, celular e valores. Sem registro, sumiços viram discussão sem prova.

## Decisão
- **Registro (toda a equipe):** código GV-NNNNNN, ligado ao paciente; nº do lacre do saco (único entre os guardados), local de guarda e lista de itens com quantidade (1 a 30).
- **Valores** (dinheiro, joias, documentos, cartões): descritos à parte, vão ao cofre com uma testemunha, que não pode ser quem recebe.
- **Registro congelado:** um gatilho no banco impede mudar itens, lacre, valores, paciente e quem recebeu depois do registro.
- **Tabela** `patient_belongings` (migration 238), com FK por `(tenant_id, patient_id)`.

## Consequências
- **Auditoria:** `guardar_pertences` (sem a lista de itens no diff).
- **Acesso:** o agente do WhatsApp é bloqueado.
