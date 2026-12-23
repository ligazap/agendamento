---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, agenda]
---
# ADR-353: Agenda em grade por sala

Parte da leva 2 de melhorias de interface (ADR-350 a ADR-359), que continua o [[ADR-349 Padrão visual das telas, Meu dia, favoritos e tema escuro|ADR-349]]. Nada pago nem externo (ADR-006).

## Contexto
A agenda era uma lista por tipo. Para ver se uma sala estava livre ou sobrecarregada, era preciso ler linha por linha.

## Decisão
A tela Agenda ganha o seletor "Lista / Grade por sala", e a escolha fica guardada no navegador.
- **Grade:** uma coluna por sala e linhas de 15 em 15 minutos.
- **Horários:** cada um vira um bloco com a cor da situação; o cancelado sai riscado.
- **Sobreposição:** horários que se sobrepõem na mesma sala ficam lado a lado, em faixas.
- **Agora:** uma linha vermelha marca o horário atual na agenda de hoje.
- **Detalhes:** o clique abre os detalhes; as ações continuam na lista.

## Consequências
- **Dados:** usa a mesma rota `GET /appointments`, sem consulta nova.
- **Impressão:** a grade sai impressa com o cabeçalho do hospital (ADR-358).
