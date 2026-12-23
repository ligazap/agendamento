---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, painel]
---
# ADR-362: Modo painel (TV do posto)

Parte da leva 3 de melhorias de interface (ADR-360 a ADR-369). Nada pago nem externo (ADR-006).

## Contexto
Postos de enfermagem e a sala da coordenação queriam acompanhar as pendências numa TV, sem deixar o sistema aberto com dados de pacientes à vista.

## Decisão
- **Acesso:** o botão "Modo painel" no Meu dia (ou a busca geral) abre uma tela cheia escura.
- **O que mostra:** relógio grande, os cartões do perfil em letras grandes, a carga da semana e "ao vivo, atualizado às HH:MM".
- **Sem paciente:** só contagens.
- **Proteção de tela:** não bloqueia enquanto o painel está aberto.
- **Sair:** com Esc ou pelo botão Sair.

## Consequências
- **Atualização:** a cada 60 s, como os alertas ao vivo.
- **Diferença do `/painel`:** o painel de chamada de pacientes (ADR-099) continua separado; este é para a equipe.
