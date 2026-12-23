---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, gestao-administrativa, frota]
---
# ADR-426: Revisão por quilometragem e alertas do veículo

Parte da leva 9 de melhorias (ADR-420 a ADR-429): gestão administrativa. Nada pago nem externo (ADR-006).

## Contexto
Revisão atrasada em ambulância é risco ao paciente transportado.

## Decisão
- **Alertas:** licenciamento e seguro vencidos ou a vencer em 30 dias; revisão a menos de 500 km ou atrasada.
- **Na saída:** os alertas que não bloqueiam vêm como aviso.
- **Revisão feita (admin):** registra o km e zera a contagem.

## Consequências
- **Auditoria:** `revisao_veiculo`.
