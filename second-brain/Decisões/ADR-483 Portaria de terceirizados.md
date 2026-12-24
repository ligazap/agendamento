---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, terceiros]
---
# ADR-483: Portaria de terceirizados

Parte da leva 15 de melhorias (ADR-481 a ADR-490): prestadores terceirizados, obras com avaliação de risco de infecção (ICRA) e capelania. Nada pago nem externo (ADR-006). Migration 240.

## Contexto
Saber quem de fora está dentro do hospital é exigência de segurança e de plano de abandono.

## Decisão
- **Tabela:** `contractor_access` (área, entrada, saída), com um acesso aberto por trabalhador (índice único parcial).
- **Regras:** a entrada só é registrada com contrato, ASO e NR-32 em dia (`CONTRATO_VENCIDO`, `ASO_VENCIDO`, `NR32_VENCIDO`); entrada repetida é `JA_DENTRO`; saída sem entrada é `NAO_ESTA_DENTRO`.

## Consequências
- O botão "Entrada" fica desabilitado quando o trabalhador não está liberado.
- O resumo mostra quantos terceiros estão no hospital agora.
