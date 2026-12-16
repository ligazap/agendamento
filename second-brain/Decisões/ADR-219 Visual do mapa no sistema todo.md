---
tipo: decisao
status: aceita
data: 2026-12-16
projeto: "[[LigaSystem]]"
tags: [adr, ui]
---
# ADR-219: Visual do mapa no sistema todo

## Contexto
A tela inicial virou o mapa de módulos em círculos ([[ADR-218 Mapa de módulos em círculos]]), mas o resto do sistema
seguia com o visual antigo e com 192 abas numa barra só no topo, difícil de usar na recepção e no celular.
Migrar para React foi considerado e descartado por agora: seria reescrever as 192 telas (cerca de 14 mil linhas em
`app.js`) e criar uma etapa de build, sem ganho de visual que o CSS não dê.

## Decisão
- **Continua vanilla.** O visual novo fica em `public/tema.css`, carregado depois de `style.css` e `hub.css`: cores do
  mapa (azul `#1a86bd` / `#0a4f7d` / `#06324f`), botões, campos, cartões, tabelas e indicadores. As telas não mudam de HTML.
- **Menu lateral por área** (`public/menu.js`, chamado no topo de `app.js`): os mesmos botões de `#tabs` são agrupados
  em seções recolhíveis (Atendimento, Regras da agenda, Assistencial, Oncologia, SADT, Hotelaria, Apoio, Suprimentos,
  Faturamento, Financeiro, Controladoria, Gerencial, Administração), com busca de telas (sem acento, Enter abre a primeira).
  Como os botões continuam os mesmos, `app.js` segue tratando clique, permissão (`data-role` e afins) e aba restaurada.
- Grupo sem nenhuma tela visível para o papel some (`:has`). Aba nova que não estiver em `GRUPOS` cai em "Outras telas".
- Abaixo de 900 px, o menu vira uma barra no topo com o botão **Menu**.

## Consequências
- Tela nova: além do botão em `index.html`, incluir o `data-tab` no grupo certo de `GRUPOS` em `menu.js`.
- Reverter o visual é tirar uma linha `<link>` e a chamada `montarMenu` (o resto do código não depende deles).
