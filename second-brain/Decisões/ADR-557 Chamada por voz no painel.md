---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-557: Chamada por voz no painel

## Contexto
O painel da TV (ADR-099) mostra a senha, mas quem não olha para a tela (ou tem baixa visão) perde a chamada.

## Decisão
- Painel com **voz** (`voz` na criação, `POST /queue/panels/:id/voice` pelo admin): a TV carrega `/painel-voz.js`, script do próprio sistema (a CSP não aceita inline), no lugar do meta refresh.
- O script busca a página a cada 6 s, troca o `#tela` e, quando a chamada muda (senha, hora ou nova repetição), fala "Senha N 12, Consultório 1" duas vezes com a voz pt-BR do navegador (`speechSynthesis`).
- O navegador só fala depois de um gesto: o botão "Ativar a voz" fica até alguém tocar nele, uma vez por abertura.

## Consequências
- Grátis e sem serviço externo; depende da voz instalada no navegador da TV.
- Sem voz, a TV continua igual (meta refresh, sem script).
