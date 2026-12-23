---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, gestao-administrativa, ausencias]
---
# ADR-427: Ausências planejadas da equipe

Parte da leva 9 de melhorias (ADR-420 a ADR-429): gestão administrativa. Nada pago nem externo (ADR-006).

## Contexto
Férias e folgas marcadas por fora geravam setores descobertos.

## Decisão
- **Registro:** pessoa, setor, tipo (férias, folga, licença, curso, outro), período (até 61 dias) e observação.
- **Sobreposição:** a mesma pessoa não pode ter duas ausências no mesmo período (409).
- **Cancelar:** quem registrou ou o admin.
- **Lista:** por período e setor, com quem está ausente hoje.

## Consequências
- **Sem motivo de saúde:** a tela pede para não registrar diagnóstico.
- **Tabela** `staff_absences`.
- **Auditoria:** `registrar_ausencia` e `cancelar_ausencia`.
