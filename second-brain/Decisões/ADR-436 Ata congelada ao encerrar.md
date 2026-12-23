---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, qualidade, comissoes]
---
# ADR-436: Ata congelada ao encerrar

Parte da leva 10 de melhorias (ADR-430 a ADR-439): documentos da qualidade e comissões. Nada pago nem externo (ADR-006).

## Contexto
A ata aprovada não pode ser reescrita depois.

## Decisão
- **Escrever:** só quem abriu a reunião, ou o admin, escreve a ata.
- **Encerrar:** exige ao menos 20 caracteres e grava o SHA-256.
- **Depois de encerrada:** nada muda (409 na API e gatilho no banco).

## Consequências
- **Sem dado de paciente:** a tela pede para não incluir paciente identificável na ata.
- **Auditoria:** `editar_ata` e `encerrar_ata`.
