---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, versao]
---
# ADR-377: Aviso de versão nova

Parte da leva 4 de melhorias de interface (ADR-370 a ADR-379). Nada pago nem externo (ADR-006).

## Contexto
Depois de uma publicação, quem estava com o sistema aberto seguia na versão antiga até recarregar, às vezes por dias.

## Decisão
- **Servidor:** `/health` passa a trazer `versao`, o commit curto da publicação (`RENDER_GIT_COMMIT`), e nada do hospital.
- **Interface:** consulta a cada 5 minutos. Se a versão mudar, mostra "Uma nova versão do LigaSystem foi publicada" com "Atualizar agora".

## Consequências
- **Teste:** o e2e confere que o `/health` tem só `status`, `ts` e `versao`.
