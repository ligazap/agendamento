---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, conexao]
---
# ADR-357: Indicador de conexão

Parte da leva 2 de melhorias de interface (ADR-350 a ADR-359), que continua o [[ADR-349 Padrão visual das telas, Meu dia, favoritos e tema escuro|ADR-349]]. Nada pago nem externo (ADR-006).

## Contexto
Com internet instável, a pessoa não sabia se a tela estava desatualizada ou se o que gravou tinha chegado ao servidor.

## Decisão
- **Indicador:** no rodapé do menu, "Conectado" ou "Sem conexão", com a hora da última resposta.
- **Teste:** usa `/health` a cada 60 s e os avisos online e offline do navegador.
- **Sem conexão:** uma faixa no topo da tela avisa que os dados podem estar desatualizados e que nada novo é gravado até a conexão voltar.

## Consequências
- **Sem dado do hospital:** o `/health` não exige chave e não devolve dado do hospital (o e2e confere).
