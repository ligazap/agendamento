---
tipo: decisao
status: aceita
data: 2026-12-16
projeto: "[[LigaSystem]]"
tags: [adr, ui]
---
# ADR-218: Mapa de módulos em círculos

## Contexto
A tela inicial era um menu radial escuro ([[ADR-009 Menu radial Liga System]]) que só mostrava o nome das 10 áreas:
os submódulos apareciam depois de clicar na área, num painel lateral. O hospital pediu uma tela inicial no estilo dos
mapas de módulos de sistemas hospitalares, com tudo à vista e fácil para a recepção, o faturamento e a gestão.

## Decisão
- A aba `inicio` passa a ser um **mapa claro**: o logo do Liga System no centro e as 10 áreas em círculos azuis ao redor,
  sobre pétalas azul-claras. Cada círculo tem uma faixa com o nome da área e a lista dos seus submódulos.
- **Um clique** num submódulo integrado abre a tela (mesmo `navigate(ir)` de antes). Em breve ou restrito ao papel abre
  um painel (`<dialog>`) com a descrição, o motivo e os outros módulos da área.
- A busca (sem acento) acende os submódulos encontrados e apaga as áreas sem resultado; Enter abre o primeiro.
- Recepção, Farmácia e Faturamento ganham o botão "Destacar áreas …", que apaga as áreas que o papel menos usa.
  É só visual: permissões continuam no `role` de `modules.js` e nas rotas da API.
- Continua vanilla, sem fonte, imagem ou biblioteca externa (CSP `font-src 'self'`), nos mesmos três arquivos e com a
  mesma assinatura `initHub(root, { navigate, getRole })`. Abaixo de 760 px de largura o mapa vira cartões em grade;
  `prefers-reduced-motion` desliga a animação. Geometria em `%` e `cqw` (container query), sem cálculo no redimensionamento.

## Consequências
- Ligar ou incluir submódulo continua sendo só editar `public/modules.js`; áreas novas entram no fim da ordem do mapa.
- Nomes longos são encurtados no círculo (sem parênteses); o nome inteiro fica no `title` e no painel.
- Áreas com mais de 10 submódulos ficarão apertadas no círculo; nesse caso, dividir a área ou mostrar "+N" no fim.

## Atualização (16/12/2026): fundo escuro e fileira de perfis
A pedido do hospital, a tela inicial segue o modelo escuro da proposta: fundo azul-noite com pétalas escuras, logo claro
no centro, e uma fileira só com a busca e os botões de perfil (Todos, Recepção, Médico, Farmácia, Faturamento, Gestor,
Administrador), no lugar do botão "Destacar áreas …". Médico e Gestor ainda não são papéis de login; os botões só
destacam as áreas que cada perfil mais usa. O resto do sistema continua no tema claro ([[ADR-219 Visual do mapa no sistema todo]]).

## Atualização (16/12/2026): de volta ao fundo claro e ajustes do mapa
Em produção o fundo escuro não agradou; a tela inicial volta ao branco com pétalas azul-claras (cor padrão do sistema),
mantendo a fileira de busca e perfis, agora com botões claros. Erros corrigidos no mesmo passo:
- o `<main>` encolhia dentro da coluna ao lado do menu (`margin: 0 auto` num item de grid); agora ocupa a largura toda, em todas as telas;
- o mapa era mais alto que a tela e cortava a última fileira de círculos; agora a largura segue a altura da janela
  (mínimo de 780px, para o texto não ficar ilegível);
- itens no fim dos círculos maiores (SADT, Assistencial) ficavam cortados; o título desceu menos e as linhas ficaram mais justas;
- círculos vizinhos encostavam; o anel passou de 37,5% para 39% e os círculos de 23,5% para 23%.

## Atualização (16/12/2026): sem legenda
A legenda "Em uso / Em breve" abaixo do mapa saiu a pedido do hospital: todos os submódulos estão integrados, e um item
em breve continua aparecendo em itálico e abrindo o painel com o motivo. O espaço vai para o mapa.
