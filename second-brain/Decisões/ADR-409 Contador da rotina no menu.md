---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, rotina, contador]
---
# ADR-409: Contador da rotina no menu

Parte da leva 7 de melhorias (ADR-400 a ADR-409): rotina administrativa do setor. Nada pago nem externo (ADR-006).

## Contexto
Ocorrência grave e chave atrasada precisam chamar atenção sem abrir a tela.

## Decisão
- **Contador:** o item "Rotina do setor" mostra a soma de ocorrências graves abertas e chaves atrasadas.
- **Atualização:** a cada 5 minutos.
- **Preservado:** o contador não some quando os outros contadores do menu se atualizam (mesmo cuidado do ADR-398).

## Consequências
- **Sem rota nova:** usa o resumo do dia.
