---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, qualidade, revisao]
---
# ADR-434: Revisão periódica dos documentos

Parte da leva 10 de melhorias (ADR-430 a ADR-439): documentos da qualidade e comissões. Nada pago nem externo (ADR-006).

## Contexto
Documento sem revisão no prazo é não conformidade nas visitas de acreditação.

## Decisão
- **Prazo:** a aprovação define "revisar até" (hoje + o prazo do documento), no fuso do hospital.
- **Situação:** revisão vencida, revisar em breve (30 dias) ou em dia.
- **Filtro:** "Revisão vencida ou próxima". A revisão é feita publicando uma nova versão.

## Consequências
- **Contador:** revisões vencidas contam no menu (ADR-439).
