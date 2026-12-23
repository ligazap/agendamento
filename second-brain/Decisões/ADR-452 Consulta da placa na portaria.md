---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, facilidades, estacionamento]
---
# ADR-452: Consulta da placa na portaria

Parte da leva 12 de melhorias (ADR-450 a ADR-459): facilidades da equipe. Nada pago nem externo (ADR-006).

## Contexto
A portaria precisa de uma resposta imediata: libera ou não.

## Decisão
- **Rota:** `GET /facilities/parking/plate/:placa` responde autorizado ou não, com o motivo (sem autorização ou vencida em…), pessoa, veículo e vaga fixa.
- **Tela:** um campo grande no topo; o resultado aparece em verde ou vermelho.
- **Auditoria:** cada consulta fica registrada (`consultar_placa`), com a placa.

## Consequências
- **Acesso:** a consulta é de qualquer pessoa da equipe; o agente do WhatsApp é bloqueado.
