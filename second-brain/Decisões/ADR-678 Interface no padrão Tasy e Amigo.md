---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, interface, acessibilidade]
---
# ADR-678: Interface no padrão Tasy e Amigo

## Contexto
As cores estavam definidas três vezes (`style.css`, `tema.css`, `visual.css`), o menu azul ocupava a lateral com a busca e a sessão dentro dele, e o cabeçalho de cada tela gastava cerca de 140 px. O cabeçalho das tabelas era "fixo" no CSS, mas não na prática: a própria tabela, com `overflow: hidden`, o prendia.

## Decisão (só apresentação, sem migration e sem mudar a API)
- **Variáveis num lugar só**: `public/visual.css`. Primária `#0d3b66`, fundo `#f4f7fa`, borda `#d8e2ec`. Estados: `ok`, `warn`, `err`, `info`, `proc` (em atendimento ou infusão), `encaixe`, `retorno`, `glosa` e `bloq` (bloqueio e manutenção), cada um com texto e fundo nos dois temas. `primaria` é fundo com texto branco; `brand` e `accent` são cor de texto e ícone.
- **Barra superior**: hospital, módulo e tela, busca de tela ou paciente, alertas do dia (dados do Meu dia, sem chamada nova) e sessão.
- **Menu lateral claro**, que recolhe numa faixa de ícones e abre por cima da tela com o mouse ou o teclado. A escolha fica no navegador; até 1200 px já começa recolhido.
- **Agenda**: filtros fixos ao rolar (a linha do paciente sai), grade mais baixa e indicadores de encaixe, retorno e prioridade por idade. O retorno sai do nome do serviço, porque a API da agenda do dia não informa o subtipo.
- **Tabelas**: cabeçalho fixo de verdade, só quando nenhuma caixa em volta rola. No celular, a tabela larga rola dentro dela mesma.
- **Carregando, vazio e erro**: classes `estado-carregando`, `estado-vazio` e `estado-erro`.
- Os atalhos à direita começam recolhidos abaixo de 1400 px (na agenda, 1700 px, para a grade caber).

## Consequências
- Tela nova: usar as variáveis e as classes de estado; nada de cor fixa no JS.
- O que ficar fixo ao rolar deve começar em `--topo-h` (mais `--faixa-h`, do comunicado urgente).
- Ids, `data-*`, classes usadas por `app.js`, `ui.cjs` e `e2e.ts` não mudaram.
- Os gráficos em SVG do `app.js` e o portal do paciente seguem com as cores de antes.
