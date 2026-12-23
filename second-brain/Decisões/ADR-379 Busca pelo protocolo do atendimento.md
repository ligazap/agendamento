---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, protocolo]
---
# ADR-379: Busca pelo protocolo do atendimento

Parte da leva 4 de melhorias de interface (ADR-370 a ADR-379). Nada pago nem externo (ADR-006).

## Contexto
O protocolo (ex.: ONC-2026-000123) vem impresso nas etiquetas e o paciente o informa no balcão, mas não havia busca por ele.

## Decisão
- **Rota:** `GET /appointments/by-protocol/:protocolo` (equipe) acha o atendimento sem diferenciar maiúsculas e devolve paciente, horário, serviço e situação.
- **Busca geral:** um texto no formato de protocolo, digitado ou lido pela câmera (ADR-365), traz o atendimento primeiro; o clique abre os detalhes.

## Consequências
- **Respostas:** protocolo inválido → 400; inexistente → 404; o agente de IA → 403.
