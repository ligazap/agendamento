---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, protecao]
---
# ADR-356: Proteção de tela por inatividade

Parte da leva 2 de melhorias de interface (ADR-350 a ADR-359), que continua o [[ADR-349 Padrão visual das telas, Meu dia, favoritos e tema escuro|ADR-349]]. Nada pago nem externo (ADR-006).

## Contexto
Computadores de recepção e postos de enfermagem ficam com prontuários abertos à vista de pacientes e acompanhantes (LGPD).

## Decisão
- **Bloqueio:** depois do tempo escolhido nas preferências (padrão 10 min) sem mexer o mouse, o teclado ou a tela, uma camada desfocada cobre o sistema. Ela mostra só a hora e "Tela protegida".
- **Na hora:** Alt+B ou a busca geral bloqueiam de imediato.
- **Desbloqueio:** qualquer tecla ou o botão volta ao trabalho.
- **Sessão:** continua aberta; quem encerra a sessão por tempo é o servidor.

## Consequências
- **Atualização pausada:** os alertas ao vivo não atualizam com a tela protegida.
- **Senha:** desbloquear não pede senha. Se o hospital quiser, a evolução natural é pedir a senha (fica como pendência).
