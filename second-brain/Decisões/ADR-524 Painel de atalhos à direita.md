---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, interface, navegacao]
---
# ADR-524: Painel de atalhos à direita

## Contexto
A fileira de "Relacionados" (chips abaixo do cabeçalho) não agradou (imagem 3). Referências: Sistema Amigo (atalhos laterais da
tela) e Tasy (funções da mesma área agrupadas).

## Decisão
- **Painel "Atalhos"** numa coluna fixa à direita da tela (236 px), recolhível (o estado fica no navegador).
- **Grupos:**
  - a área da tela (a tela mãe e as irmãs, até 12);
  - "Usadas junto" (as relações já mapeadas, até 8).
- **Cada item mostra:** o ícone do módulo, o nome e a contagem de pendências do Meu dia quando houver (com a cor do alerta).
- **Abre na gaveta lateral**, sem perder a tela atual; o admin vê o link "Configurar agenda".
- **Até 1100 px** o painel sobe para o topo como chips; na impressão, some.

## Consequências
- Os atalhos ficam visíveis sem empurrar o conteúdo para baixo, e a pendência aparece onde se clica.
