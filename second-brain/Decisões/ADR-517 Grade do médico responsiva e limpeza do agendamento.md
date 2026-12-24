---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, agendamento, interface, celular, busca]
---
# ADR-517: Grade do médico responsiva, busca testada nas outras telas e limpeza do agendamento

## Contexto
Próxima leva escolhida pelo Rauan, com quatro itens:
1. ajustar a grade do médico, que em 1440 px cortava a coluna Serviço e exigia rolagem lateral;
2. testar a busca por CPF ou nome (ADR-516) nas outras telas;
3. revisar a agenda no celular;
4. limpar os restos das versões anteriores do agendamento.

## Decisão
- **Grade (consulta de contêiner `gradedia`):**
  - Até 1000 px de largura, as colunas Idade/Prontuário e Convênio/Plano saem. Essas informações aparecem numa linha
    abaixo do nome do paciente (`.aa-gd-mais`), e o Serviço quebra a linha.
  - Até 560 px (celular), cada horário vira um bloco: hora e situação em cima; paciente, serviço e ações embaixo; a faixa
    colorida da situação fica na borda do bloco.
  - O cabeçalho da coluna Ações fixa mantém o fundo do cabeçalho, nos temas claro e escuro.
- **Busca por CPF ou nome:** o campo Prontuário do cadastro do paciente era tratado como busca (correção do ADR-516).
  Agora nenhum campo de um formulário que também pede o CPF vira busca, e o cadastro marca o campo com `data-pb="nao"`.
- **Limpeza:**
  - sai o cabeçalho escondido "Agendamento ambulatorial" (`.aa-head`, `#nvInicio`);
  - saem as regras `.aa-trilha`, `.aa-agdia*`, `.aa-card-tot` e `.aa-card-horas`, que nenhuma tela usa mais.

## Consequências
- Sem mudança no servidor nem migration.
- Playwright:
  - a grade em 1440 px fica sem rolagem lateral, com 5 colunas, nos temas claro e escuro;
  - no iPhone 13, a página não passa da largura da tela, os blocos aparecem e o menu Ações abre;
  - a busca funciona no Controle da dor, em Receitas, em Atestados e no diálogo "Consentimentos do paciente" (o diálogo
    segue aberto depois da escolha);
  - o cadastro do paciente não abre a lista;
  - nenhum erro no console.
- Prints 16 a 18 em `docs/prints/agenda-unificada/`.
