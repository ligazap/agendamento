---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-548: Cartão do paciente

## Contexto
Pacientes de tratamento longo repetem CPF e prontuário a cada visita.

## Decisão
- `GET /patients/:id/cartao` (recepção e admin): cartão 85,6 × 54 mm, frente e verso, com nome, prontuário, nascimento, convênio e um QR com o prontuário.
- Item **Cartão do paciente** no menu Mais da ficha; o portal do paciente mostra o mesmo QR ("Meu cartão"). O QR é lido no totem (ADR-546). Impressão auditada (`cartao_impresso`).

## Consequências
- O QR traz só o prontuário: sem o nascimento, não abre nada.
