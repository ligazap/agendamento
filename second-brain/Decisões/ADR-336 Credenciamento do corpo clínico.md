---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, corpo-clinico, acreditacao]
---
# ADR-336: Credenciamento do corpo clínico

## Contexto
O hospital precisa saber quem está credenciado, com quais privilégios e até quando; o cadastro de profissionais não guarda isso.

## Decisão
- **Credenciamento (admin)** do profissional cadastrado: conselho no formato `CRM-UF 123456`, especialidade, RQE, privilégios e os 5 documentos conferidos (faltando algum → 422 com a lista). Vale 2 anos.
- **Um ativo por profissional:** a renovação desativa o anterior; a suspensão desativa com o motivo na auditoria.
- **Painel:** credenciado, a vencer em 60 dias, vencido ou sem credenciamento. `privilegio()` fica para outros módulos.

## Consequências
- **Migration 227:** `clinical_credentials` (`regra_so_desativa`; validade conferida no banco).
- **API:** `GET/POST /api/v1/credentials`, `POST /:id/suspend`.
- **Aba "Credenciamento do corpo clínico"** (Gerencial). e2e 98zzzzzzzzzzzzn.
