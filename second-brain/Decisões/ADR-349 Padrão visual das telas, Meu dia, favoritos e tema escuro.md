---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, interface, visual, acessibilidade]
---
# ADR-349: Padrão visual das telas, Meu dia, favoritos e tema escuro

## Contexto
A tela inicial (o mapa de áreas) e o menu lateral já tinham identidade ([[ADR-219]], [[ADR-220]]). As cerca de 300 telas internas, não: não tinham título, os filtros ficavam soltos e a lista vazia era uma linha cinza.

Ao entrar, ninguém via o que estava pendente. Para achar uma tela usada todo dia, era preciso abrir o grupo no menu. E não havia tema para o plantão noturno.

É a primeira entrega da fase de melhorias e visual.

## Decisão
- **Padrão das telas** (`public/telas.js` e `public/visual.css`): sem mexer em cada tela, ao abrir uma delas o sistema monta um cabeçalho.
  - O cabeçalho mostra a área (do grupo do menu), o título (do botão) e a descrição (a primeira `p.muted.small` do topo da tela).
  - A barra de filtros vira um cartão. Os indicadores (`ld-resumo`) e as tabelas seguem o mesmo estilo.
  - A lista vazia vira um aviso com um ícone de "nada pendente".
- **Meu dia** (`GET /api/v1/meu-dia`, `src/services/meuDia.ts`): no topo da tela inicial, uma saudação e cartões com as pendências do perfil.
  - **Recepção:** agenda de hoje, respostas do WhatsApp, encaixes, valores críticos, faltas e lista de espera.
  - **Farmácia:** estoque abaixo do mínimo.
  - **Faturamento:** glosas e contas a pagar.
  - **Administrador:** todos os cartões.
  - Só contagens, sem nome de paciente. Cada cartão tem um tom (ok, atenção ou alerta, quando algo está vencido) e leva à tela.
- **Favoritos e recentes:** uma estrela no cabeçalho de cada tela. "Favoritas" e "Recentes" ficam no topo do menu, guardadas no navegador (`localStorage`), sem servidor.
- **Tema escuro:** um botão no rodapé do menu. O tema segue a preferência do computador até a pessoa escolher, e é aplicado antes do login para não piscar.

## Consequências
- **Tela nova:** já nasce no padrão. Basta pôr a explicação em `p.muted.small` no topo da `section`.
- **Sem dependências:** nada pago nem externo (ADR-006). Só CSS e JS sem bibliotecas.
- **Testes:** o e2e confere os indicadores por perfil, o 403 do agente e o tom de alerta.
