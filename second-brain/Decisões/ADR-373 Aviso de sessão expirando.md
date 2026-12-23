---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, sessao]
---
# ADR-373: Aviso de sessão expirando

Parte da leva 4 de melhorias de interface (ADR-370 a ADR-379). Nada pago nem externo (ADR-006).

## Contexto
A sessão de usuário expira após 120 minutos sem uso, e a pessoa perdia o que estava fazendo sem aviso.

## Decisão
- **Contagem:** a interface conta o tempo desde a última chamada à API.
- **Aviso:** a 5 minutos do fim aparece "Sua sessão vai expirar em N min" com "Continuar conectado", que chama `/me` e renova a sessão.
- **Quem vê:** só sessões de usuário; chave de API não expira assim.

## Consequências
- **Sem rota nova:** o limite continua no servidor (`SESSION_IDLE_MINUTES`).
