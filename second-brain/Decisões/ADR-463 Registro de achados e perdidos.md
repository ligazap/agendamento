---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, hotelaria, achados]
---
# ADR-463: Registro de achados e perdidos

Parte da leva 13 de melhorias (ADR-460 a ADR-469): pertences do paciente, achados e perdidos e uniformes. Nada pago nem externo (ADR-006).

## Contexto
Objetos achados nos corredores, salas de espera e quartos precisam de controle.

## Decisão
- **Registro (toda a equipe):** código AP-NNNNNN para etiquetar, categoria, descrição, onde e quando foi achado (não futuro, até 30 dias atrás), quem achou e onde está guardado.
- **Categorias de valor:** documento, dinheiro, joia e eletrônico são destacadas.
- **Busca:** por código, descrição ou local, com filtro de categoria e situação.
- **Tabela** `lost_found_items`.

## Consequências
- **Auditoria:** `registrar_achado`.
