---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, qualidade, comissoes]
---
# ADR-435: Reuniões das comissões

Parte da leva 10 de melhorias (ADR-430 a ADR-439): documentos da qualidade e comissões. Nada pago nem externo (ADR-006).

## Contexto
CCIH, comissão de óbitos, de prontuários e o núcleo de segurança do paciente precisam registrar as reuniões.

## Decisão
- **Registro:** qualquer pessoa da equipe registra a reunião (comissão, data, pauta, participantes) e passa a ser o(a) secretário(a).
- **Sugestões:** a tela sugere as comissões mais comuns.
- **Filtro:** por comissão.

## Consequências
- **Tabela** `committee_meetings`.
- **Auditoria:** `criar_reuniao`.
