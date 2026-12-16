---
tipo: decisao
status: aceita
data: 2026-12-16
projeto: "[[LigaSystem]]"
tags: [adr, ui]
---
# ADR-220: Ícones nas áreas do menu e do mapa

## Contexto
O menu lateral ([[ADR-219 Visual do mapa no sistema todo]]) mostra 13 grupos só com texto em caixa alta, e os títulos dos
círculos do mapa ([[ADR-218 Mapa de módulos em círculos]]) também. `modules.js` já trazia uma chave `icone` por área, sem uso
desde que o menu radial antigo saiu.

## Decisão
Um único arquivo, `public/icones.js`, com ícones de traço em SVG (24×24, `currentColor`, sem biblioteca nem fonte externa,
dentro da CSP). Ícone **só** onde ajuda a achar a área de relance:
- cabeçalho de cada grupo do menu lateral (Atendimento → agenda, Regras da agenda → controles, Oncologia → fita, Administração → engrenagem…);
- botão "Liga System" (casa), que volta à tela inicial;
- título de cada círculo do mapa, com a mesma chave `icone` de `modules.js`, para menu e mapa usarem o mesmo desenho por área;
- "Trocar senha" (chave) e "Sair" no rodapé, que agora ficam numa linha própria abaixo do nome.

**Sem ícone:** as ~190 telas dentro dos grupos, os submódulos dentro dos círculos e os botões de perfil. São muitos e de
nomes parecidos; um ícone por tela seria genérico, repetido, e deixaria a lista mais lenta de ler. O texto já é preciso.

## Consequências
- Para dar ícone a um grupo novo do menu, inclua a chave em `ICONE_GRUPO` (menu.js); para uma área nova do mapa, use `icone` em `modules.js`.
- Os SVGs são `aria-hidden`; o nome em texto continua sendo o que o leitor de tela lê.
