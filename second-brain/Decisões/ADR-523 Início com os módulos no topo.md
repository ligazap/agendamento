---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, interface, navegacao]
---
# ADR-523: Início com os módulos no topo

## Contexto
O Rauan quer os módulos principais como página inicial do sistema (imagem 2: o Início abria no "Meu dia", com os módulos abaixo).

## Decisão
- **Início = roda de módulos.** No topo dela, uma faixa curta:
  - saudação e data;
  - só os indicadores em alerta ou atenção, como chips clicáveis, ou "Tudo em dia";
  - o link "Meu dia ›".
- **Meu dia vira tela própria** (`meudia`, rota `#/meu-dia`), no módulo Início do menu, com os indicadores e a carga da semana.
- A rota antiga `#/meu-dia` continua valendo: nenhum link quebra.

## Consequências
- Quem abre o sistema vê primeiro os módulos (padrão do Tasy e do Sistema Amigo) e os alertas do dia numa linha.
- Os mesmos indicadores alimentam a contagem de pendências do painel de atalhos (ADR-524).
