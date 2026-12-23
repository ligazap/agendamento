---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, hotelaria, resumo]
---
# ADR-469: Resumo e contador de pertences e achados

Parte da leva 13 de melhorias (ADR-460 a ADR-469): pertences do paciente, achados e perdidos e uniformes. Nada pago nem externo (ADR-006).

## Contexto
A recepção precisa ver o que está parado no guarda-volumes e no achados.

## Decisão
- **Rota:** `GET /belongings/summary` traz pertences guardados e não retirados, achados guardados, de valor e aguardando destino, peças de uniforme em uso, pessoas com uniforme e entregas com mais de 1 ano.
- **Contador no menu:** pertences não retirados + achados aguardando destino, a cada 15 minutos.
- **Busca geral:** "Guardar pertences do paciente", "Registrar achado" e "Entregar uniforme".

## Consequências
- **Só contagens.**
