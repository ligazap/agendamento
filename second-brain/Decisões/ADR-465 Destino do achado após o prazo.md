---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, hotelaria, achados]
---
# ADR-465: Destino do achado após o prazo

Parte da leva 13 de melhorias (ADR-460 a ADR-469): pertences do paciente, achados e perdidos e uniformes. Nada pago nem externo (ADR-006).

## Contexto
Achados se acumulam; mas documento, dinheiro e medicamento não podem ir para doação ou lixo comum.

## Decisão
- **Quem decide:** só o admin, com observação de para onde ou para quem foi.
- **Medicamento:** só descarte (pela farmácia), a qualquer momento.
- **Documento, dinheiro e joia:** só entrega à autoridade (correios, delegacia), após 30 dias.
- **Demais:** doação, descarte ou entrega à autoridade, após 90 dias.
- **Tela:** mostra só os destinos já permitidos para cada achado.

## Consequências
- **Auditoria:** `destinar_achado`.
