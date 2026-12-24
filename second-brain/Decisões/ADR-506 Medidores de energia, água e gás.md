---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, utilidades, apoio, custos]
---
# ADR-506: Medidores de energia, água e gás

Parte da leva 17 (ADR-503 a ADR-512): chaves restritas, utilidades e cessação do tabagismo. Nada pago nem externo (ADR-006).

## Contexto
O consumo de energia, água e gás só aparecia na conta do mês seguinte, sem como achar vazamento ou equipamento ligado à toa.

## Decisão
- **Medidores:** o admin cadastra (`utility_meters`: código, tipo, local, meta opcional).
- **Leitura:** valor acumulado do medidor, sempre depois da anterior e nunca menor (`LEITURA_FORA_DE_ORDEM`, `LEITURA_MENOR`, `DATA_FUTURA`); a troca de medidor recomeça a contagem.
- **Consumo:** do intervalo e por dia, guardados na leitura (`utility_readings`).

## Consequências
- **Plano:** módulo do plano Hospitais (`/utilities`).
- **Tela:** Apoio, Serviços internos, "Energia, água e gás".
- **Migration:** 243.
