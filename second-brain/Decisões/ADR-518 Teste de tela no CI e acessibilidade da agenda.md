---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, testes, ci, acessibilidade, agendamento, busca]
---
# ADR-518: Teste de tela no CI, acessibilidade da agenda e busca em todas as telas

## Contexto
Próxima leva escolhida pelo Rauan:
1. teste de tela no CI;
2. acessibilidade da agenda;
3. busca por CPF ou nome conferida em todas as telas.

O CI só rodava o e2e da API: uma mudança na interface podia quebrar o Novo agendamento sem aviso.

## Decisão
- **`scripts/ui.cjs` (`npm run ui`):**
  - recria o banco com os dados de demonstração, sobe o servidor numa porta própria e roda o Playwright no Chromium;
  - mostra a saída no formato do e2e (✔/✘ e o total) e sai com 1 se algo falhou;
  - `playwright` (1.63.0, versão fixa) e `axe-core` entram como dependências de desenvolvimento, ambos gratuitos.
- **O que o teste confere:**
  - Novo agendamento: CPF sem Enter, lista pelo nome, prontuário não acha, sem "Tipo de consulta", médico digitado, ícones,
    grade sem rolagem lateral em 1440 px, "Agendar" abre a confirmação e os médicos do dia aparecem;
  - acessibilidade do Novo agendamento (axe-core, WCAG 2.1 AA), nos temas claro e escuro, sem nenhuma violação;
  - nenhum id repetido na página;
  - os 51 campos de busca de paciente das telas (lista pelo nome e prontuário preenchido), o diálogo de consentimentos e o
    cadastro do paciente (o campo dele não vira busca);
  - celular (iPhone 13): sem estouro de largura, grade em blocos e o menu Ações abrindo;
  - nenhum erro no console.
- **CI:** depois do contrato, instala o Chromium (`npx playwright install --with-deps chromium`) e roda `npm run ui`. O
  tempo-limite do job passou de 15 para 25 min. Localmente, `CHECK_UI=1 npm run -s check` inclui o teste de tela.
- **Acessibilidade (o que o axe achou e foi corrigido):**
  - links da agenda com a cor da marca (3,75:1 → mais de 7:1);
  - dias do calendário com o texto em `--muted`; os dias passados deixaram de ser translúcidos e ganharam fundo e borda
    tracejada;
  - "isento coberto" com o verde `--ok` mais escuro (#166534);
  - pílulas de situação com o texto misturado à cor do texto;
  - horários passados com fundo próprio, em vez de translúcidos;
  - tema escuro: vaga, feriado, dia escolhido, abas Avisos/Feriados e o título "Médicos que atendem no dia" tinham cores
    fixas do tema claro.
- **Defeitos que o teste revelou:**
  - **ids repetidos:** seis ids existiam em duas telas: `ptBusca` e `ptRefresh` (Portal e Patologia), `pvResumo`
    (Pertences e Pré-consulta), `tcResumo` (Terceiros e Credenciamento), `lcRefresh` e `lcResumo` (Licitações e Limites
    clínicos). A segunda tela lia o campo da primeira: a busca da Patologia usava o campo do Portal, e o resumo da
    Pré-consulta aparecia em Pertences. As segundas telas ganharam ids próprios (`apBusca`, `apatRefresh`, `pvcResumo`,
    `crdResumo`, `lmcRefresh`, `lmcResumo`).
  - **lista "Médicos que atendem no dia" vazia:** quando a tela era redesenhada durante a busca do dia (outro médico, nova
    busca), a resposta ia para o quadro antigo e ficava "Nenhuma agenda". Agora a resposta vai para o quadro atual, e
    enquanto a busca não volta aparece "Carregando".
  - **dia escolhido verde com o mouse em cima:** o realce de vaga cobria o do dia escolhido.

## Consequências
- O CI passa a pegar regressões de tela no fluxo principal da recepção; cada nova tela pode ganhar uma seção no `ui.cjs`.
- Sem mudança no servidor nem migration.
- Prints 19 e 20 em `docs/prints/agenda-unificada/`.
