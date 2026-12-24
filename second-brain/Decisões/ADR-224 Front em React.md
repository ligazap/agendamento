---
tipo: decisao
status: aceita
data: 2026-12-16
projeto: "[[LigaSystem]]"
tags: [adr, ui, react]
---
# ADR-224: Front em React, migrado aos poucos

## Contexto
O front atual (`public/`) é HTML, CSS e JS sem framework, com cerca de 190 telas e um `app.js` de mais de 8 mil linhas. O
Rauan decidiu migrar para React com um design que surpreenda e continue sóbrio para o ambiente hospitalar (antes, o plano era
seguir sem framework).

## Decisão
- **App novo ao lado do atual**, na pasta `web/` (Vite, React, TypeScript), usando a mesma API. Cada módulo passa para o app
  novo quando estiver pronto; o front atual continua no ar até o fim e não muda nesta etapa.
- **Mesma origem:** o app novo é servido em `/app/` pela própria API (como o `public/`). Assim a CSP de hoje vale sem mudança
  (só scripts e fontes próprios, sem CDN) e a sessão (`sessionStorage`, chave `ligasystemKey`) é a mesma: quem entrou num front
  já está no outro, na mesma aba.
- **Stack:** React Router, TanStack Query, Tailwind com tokens em variáveis CSS (OKLCH), componentes acessíveis sobre Radix (no
  estilo shadcn/ui), lucide-react, Motion, TanStack Table, ECharts e cmdk (busca Ctrl+K). Fonte variável própria (sem CDN).
- **Testes:** `npm run lint`, `typecheck`, `test` (Vitest) e `build` em `web/`, no workflow `Web (React)`, que só roda quando
  `web/` muda. O workflow `Testes` (API e e2e) segue igual.
- **Ordem:** estrutura → sistema de design e componentes base → login e permissões → agendamento. Um PR por etapa.

## Cor da marca e menu recolhível
- A marca do app novo passa a ser o azul-marinho #0d3b66 (pedido do Rauan para a tela de agendamento, Opção 2), no lugar
  do petróleo. Vale para todas as telas do app novo; as cores de situação (livre, confirmado, falta…) não mudam.
- O menu lateral fica azul-marinho nos dois temas e pode ser recolhido no computador (só ícones, com o nome na dica). A
  escolha fica neste navegador. No celular segue a gaveta.

## Agendamento no app novo (`/app/agendamento`)
- Layout Opção 2 (dez/2026): paciente em uma linha, com busca automática por CPF válido (espera 250 ms, cancela a anterior,
  cache de 5 min) e estado claro para CPF não encontrado (cadastrar ou limpar). Encaixe, Jornada multidisciplinar e
  Histórico de pacientes viram ícones com dica no cabeçalho; a faixa de dados do paciente embaixo saiu.
- Grade única (Opção 2): depois da busca, uma tabela ao lado do calendário junta livres e ocupados do dia, com contadores,
  legenda em linha e as colunas Hora/Consultório, Situação, Paciente, Idade/Prontuário, Serviço/Duração, Convênio/Plano e
  Ações (Agendar nos livres; Ver detalhes e o menu Ações nos ocupados, com as mesmas regras da Agenda do dia). A tabela de
  agendas virou um seletor compacto, e saíram a lista de horários por turno, os cards por prestador e o acordeão da agenda
  completa. Convênio e plano são separados no front; nada mudou na API.
- Lentidão (Opção 2): cache de 60 s por chave de agenda (filtros, agenda e dia) e de 5 min por CPF, requisição anterior
  cancelada pelo `signal`, mês anterior na tela enquanto o novo carrega, esqueletos leves e invalidação ao agendar ou mudar
  a situação. No servidor, `GET /availability` ainda faz uma consulta por prestador e dia para o limite diário (ADR-177)
  e outra busca de horários por prestador e dia para as cotas (ADR-146); juntar essas consultas fica para um PR da API,
  com aprovação.
- Mesmo fluxo e mesmas regras do `public/` (ADR-221 a 223): paciente (CPF, nome ou telefone e Enter), filtros dependentes
  (tipo, especialidade, procedimento, protocolo, prestador, período, convênio, plano, particular), **Buscar** obrigatório com
  especialidade ou procedimento (ou protocolo, na medicação), agendas por serviço e prestador, calendário do mês com os dias
  com vaga, grade do dia com a legenda das situações, histórico do paciente e as justificativas de duplicidade e de restrição (ADR-180 e 181).
- Só rotas que já existem: `GET /catalog`, `/availability`, `/schedule-day`, `/holidays`, `/patients`,
  `/patients/:id/appointments` e `POST /appointments` (com `idempotency-key`). Quem vê: recepção e admin, como a API.
- Encaixe, jornada multidisciplinar e cadastro de paciente continuam no sistema atual (o app novo abre a tela de lá).
- O início mostra os números das agendas de hoje (`/schedule-day`: vagas, ocupadas, livres, bloqueadas) e a ocupação por
  agenda, sem nenhum dado de paciente.

## Panorama das agendas no agendamento
- Visual de leitura rápida do dia, feito só com o que `GET /schedule-day` já devolve (sem migration nem rota nova): o resumo
  por agenda (vagas, livres, ocupadas, bloqueadas e os próximos horários) e, para até 16 prestadores, as linhas de cada um
  (hora, fim, situação e se já passou).
- Mostra o anel de ocupação, a barra com a situação de cada vaga, a parte dos agendados que já confirmou ou chegou, as
  faltas, os primeiros horários livres e um mapa do dia por prestador numa linha do tempo com a linha do "agora".
- O panorama aparece só antes da busca e só informa. Depois da busca, a grade única do dia toma o lugar dele (Opção 2).
- Mapa do dia por prestador (`features/agendamento/mapa.tsx`): a coluna do prestador fica parada (260 px no celular,
  288 px no computador) com nome em até duas linhas e dica com o nome inteiro, especialidade, sala/andar e a barra de
  ocupação. A grade rola na horizontal (barra fina e botões < >) e mede em pixels por minuto: o horário mais curto do dia
  sempre cabe o "HH:MM" inteiro; o zoom de 30 min abre mais a grade que o de 60 min. Cada situação tem a sua cor
  (preenchimento suave e barra de 3 px à esquerda; bloqueado com listras); os livres só aparecem ao passar o mouse na
  linha ou com "Mostrar livres". A linha do "agora" é vermelha (#dc2626), com a hora no topo, e o dia de hoje abre já
  nela. A legenda conta cada situação e, ao clicar, destaca as escolhidas. Ao passar o mouse, um card mostra situação,
  horário, paciente, convênio e procedimento; clicar num livre marca (quando a busca tem agenda para o prestador) e
  clicar num ocupado abre o agendamento. Horários que se sobrepõem (encaixe) descem para uma segunda faixa da linha.

## Agenda do dia no app novo (`/app/agenda`)
- Mesma tela da aba **Agenda** do `public/`: dia (com dia anterior, próximo e hoje), tipo e situação; agendamentos
  agrupados por tipo (consultas, exames, mapa cirúrgico, central de infusão), com horário, paciente, procedimento,
  recurso, situação, validação da farmácia e financeiro; resumo do dia por situação, que também filtra.
- Ações por perfil iguais às de hoje (`actionsFor`): recepção confirma, registra a chegada (senha do dia, com
  prioridade), faz check-in, marca falta, cancela (motivo padronizado da ADR-164 ou texto) e marca realizado; a
  farmácia valida a prescrição pendente; faturamento e recepção registram a autorização da guia; o admin vê tudo.
  A chegada só aparece no dia de hoje.
- Só rotas que já existem: `GET /appointments`, `/appointments/:id`, `/cancellation-reasons`, `PATCH
  /appointments/:id/confirm|status|cancel|pharma-validation|authorization` e `POST /queue/tickets`. Quem vê: toda a
  equipe, como a API.
- O comprovante do agendamento continua no sistema atual.

## Pacientes no app novo (`/app/pacientes`)
- Mesma tela da aba **Pacientes** do `public/`: busca por CPF, nome, telefone ou prontuário (até 30 resultados), com
  CPF, nascimento, WhatsApp, convênio, plano e a validade da carteirinha (vencida aparece em destaque).
- Permissões iguais às da API: toda a equipe busca e vê o histórico de agendamentos (ADR-223); só a recepção (e o
  admin) cadastra, edita e leva o paciente para o agendamento.
- Cadastro e edição com os mesmos campos de hoje (nome, CPF, nascimento, WhatsApp, e-mail, prontuário, convênio,
  plano, carteirinha, validade e CNS). Trocar o convênio limpa o plano. Os erros da API (CPF, CNS, telefone, CPF ou
  prontuário já usados, plano de outro convênio) aparecem no campo certo.
- O agendamento do app novo passa a cadastrar o paciente ali mesmo, sem abrir o sistema atual.

## Fila e chamada no app novo (`/app/fila`)
- Mesma tela do **Painel de chamada** do `public/` (ADR-099): senhas do dia com filtro por sala, resumo (aguardando,
  chamados, em atendimento, ausentes, espera média e maior espera) e a lista atualizada a cada 15 segundos.
- Permissões iguais às da API: toda a equipe acompanha; recepção e farmácia chamam o próximo (com a sala escolhida),
  rechamam, iniciam o atendimento e marcam ausência; só a recepção registra a chegada, a prioridade e o cancelamento
  (com motivo). O admin faz tudo e é o único que vê e cria os painéis de TV (link, QR da chegada e revogação).
- Usa só as rotas que já existem (`/queue/*` e `salas` do `/catalog`); nenhuma tabela ou campo novo.

## Fila de espera no app novo (`/app/espera`)
- Mesma tela da aba **Fila de espera** do `public/`, só de leitura: quem aguarda vaga ou já foi avisado de uma, na
  ordem do `GET /waitlist` (prazo clínico perto do fim, prioridade, prazo e chegada), com a posição, o prazo clínico
  (vencido em destaque), a origem e quando foi avisado. Toda a equipe vê, como na API.
- A inclusão continua pelo WhatsApp e pela API, e o prazo clínico na tela própria; nenhuma rota, tabela ou campo novo.
- Só rotas que já existem: `GET /patients`, `GET /patients/:id/appointments`, `POST /patients` e `PATCH /patients/:id`.

## Publicação em `/app` (mesmo serviço do Render)
- O deploy roda `npm ci && npm run build:web` (render.yaml; o blueprint tem sincronização automática com a main), que instala
  as dependências do `web/` (inclusive as de desenvolvimento, pois o Render roda com NODE_ENV=production) e gera `web/dist`.
- `src/app.ts` serve `web/dist` em `/app`: `/app/assets` com cache de um ano (nomes com hash) e 404 próprio; qualquer outra
  rota `/app/...` devolve o `index.html` sem cache, e o React Router escolhe a tela. Sem o build (ambiente local), `/app` não existe.
- O front atual continua em `/`; nada de serviço novo, nada pago. Mesma origem, então a sessão e a CSP valem como estão.
- Agendamento dentro do site principal (dez/2026): a aba "Novo agendamento" do front atual mostra a tela nova num iframe da
  mesma origem (`/app/embutido/agendamento`, página `web/embutido.html`), com o menu do site em volta. Só essa página aceita
  iframe, e só do próprio site (`frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`); o resto segue `DENY`. O iframe isola
  os estilos dos dois fronts e mantém um código só. A sessão é a mesma (sessionStorage da aba). Encaixe e Jornada
  multidisciplinar pedem ao site, por postMessage, o formulário antigo na mesma aba, com um botão para voltar à tela nova; o
  "Agendar" da lista de pacientes leva o paciente pelo sessionStorage (`lsAgendarPaciente`, lido uma vez). Sem o app publicado,
  a aba segue com o formulário antigo. Desvio para `/app/agendamento` (PR 175) foi desfeito no PR 176.

## Fora desta etapa
- Nenhuma migration: o app novo só usa o que o banco já tem.

## Consequências
- Dois fronts convivem por um tempo; um módulo migrado deve continuar funcionando também no `public/` até o front antigo sair.
- `web/` não está em `buildFilter.ignoredPaths` do `render.yaml`: um merge que só muda `web/` redeploya a API (sem efeito).

## Atualização (ADR-513)
O site deixou de abrir o agendamento do app novo num iframe: o Novo agendamento e o histórico de agendamento são do próprio site.
