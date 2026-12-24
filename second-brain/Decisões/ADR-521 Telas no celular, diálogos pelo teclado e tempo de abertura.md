---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, acessibilidade, celular, testes, ci, desempenho]
---
# ADR-521: Telas no celular, diálogos pelo teclado, tempo de abertura e "Realizado" no mesmo dia

## Contexto
Próxima leva escolhida pelo Rauan: telas no celular, diálogos e teclado, tempo de abertura das telas e o teste do "Realizado"
no mesmo dia (complemento do ADR-520). O teste de tela já varria as 332 telas no computador (ADR-519).

## Levantamento
- **Celular (iPhone 13, 390 px), 332 telas:**
  - nenhuma com rolagem lateral (as tabelas rolam dentro da própria caixa);
  - 9 telas com alvos de toque menores que 24 px (WCAG 2.2, 2.5.8): os títulos de blocos recolhíveis (`summary`, 20 px), o link "Detalhes do paciente" do histórico (18 px) e o indicador de painel do início (23 px).
- **Diálogos:** 165 telas abrem um diálogo pelo primeiro botão "Novo…/Registrar…/Abrir…", acionado pelo teclado (Enter).
  - Foco, Esc e a volta do foco já estavam certos.
  - Nenhum deles tinha nome para o leitor de tela (o `#modal` não apontava para o título).
- **Tempo de abertura (servidor local):** a mais lenta abriu em 229 ms; a que mais chama a API faz 6 chamadas (financeiro). Nada a corrigir agora.

## Decisão
- **CSS:** `summary`, `button.link` e `.md-painel` com altura mínima de 24 px.
- **`rotulos.js`:** um diálogo que abre sem nome passa a ser nomeado pelo primeiro título dele (`aria-labelledby`). Vale para o `#modal` do `ask()` e para os diálogos dos outros módulos.
- **Teste de tela:**
  - Seção 8, todas as telas no celular: sem rolagem lateral e com alvos de toque de pelo menos 24 px.
  - Seção 9, tempo de abertura e chamadas à API de cada tela: tetos de 2,5 s e de 8 chamadas, contra regressão.
  - Seção 10, o primeiro diálogo de cada tela, aberto pelo teclado: axe, nome, foco dentro, Esc fecha e o foco volta ao botão.
  - As três rodam no job "telas" do CI, com a seção 6.
- **e2e:** o agendamento futuro recusado (ADR-520) passa para hoje e aceita "Realizado", até antes da hora marcada.
  - O teste de tela só cobre esse caso quando a grade de hoje tem vaga, o que depende da hora em que roda.

## Consequências
- Sem migration e sem mudança na API.
- Cache v27, Novidades 2026-12-zb.
