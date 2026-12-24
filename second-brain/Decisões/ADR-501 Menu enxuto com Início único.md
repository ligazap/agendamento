---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, interface, navegacao, menu, acessibilidade]
---
# ADR-501: Menu enxuto com Início único ("opção A")

Reorganiza o menu lateral sobre a base da ADR-480. Ficam como estavam:
- as cores do menu (`--cap`/`--brand`, azul-marinho);
- as seções Início, Atendimento, Clínico, Apoio e logística, Gestão financeira e Configurações;
- o licenciamento por módulo.

Só interface: banco e API não mudam. Nada pago nem externo (ADR-006).

## Contexto
O menu tinha dois itens de entrada, "Liga System" (a roda) e "Meu dia". Ele também tinha:
- a caixa Recentes/Favoritas;
- dois campos de busca, "Buscar tela" e o botão "Busca geral (Ctrl K)";
- um rodapé de cerca de 226 px, com nome, perfil, conexão, relógio e sete botões soltos.

Em 1366x768 o grupo Clínico ficava quase fora da tela.

## Decisão
- **Busca única** (`public/menu.js`): o campo "Buscar tela ou paciente" mostra o atalho Ctrl K.
  - **Sem texto, ao focar ou com Ctrl K:** as últimas 5 telas abertas (`lsRecentes`) e depois os Favoritos (`lsFavoritas`).
  - **Com texto:** as telas que batem e os pacientes, a partir de 3 letras (`GET /patients?busca=`, a rota de sempre). No fim, "Mais resultados na busca geral" abre a paleta (`paleta.js`) com ações, ramais e protocolo.
  - Mostra só o que o perfil e o plano liberam (`liberada`).
  - Funciona por teclado: setas, Enter e Esc.
  - O botão `#plAbrir` e a caixa `.nav-atalhos` saíram.
- **Início:** um item só (ícone de casa), rota `#/inicio`.
  - A tela tem, de cima para baixo, o atalho "Ir para módulos", o Meu dia (`#meu-dia`) e a roda sob o título "Módulos" (`#modulos`).
  - Rotas antigas: `#/meu-dia` e `#/meudia` levam a `#/inicio#meu-dia`. `#/ligasystem`, `#/liga-system`, `#/hub` e `#/home` levam a `#/inicio`.
  - O botão oculto `meudia` continua existindo, como filha do Início, para links e preferências antigas.
  - O logo leva ao Início, e a trilha começa em "Início".
- **Rodapé** (`public/rodape.js`): uma linha com:
  - avatar com as iniciais;
  - nome, selo do perfil e bolinha da conexão;
  - hora e plantão, e uma seta para cima.
  - O clique abre um menu para cima (`role=menu`) com os botões que os módulos já criam: Minha conta, Novidades, Instalar aplicativo, Preferências, Tema, Trocar senha, uma linha e Sair.
  - Os botões continuam os mesmos, só mudam de lugar, e um `MutationObserver` mantém a ordem.
  - Uma novidade não lida acende o ponto laranja no avatar.
  - O menu fecha com Esc, com clique fora ou ao escolher uma opção, e funciona com setas, Home, End e Enter.
- **Espaço:** itens mais baixos. Em 1366x768, Início, Atendimento e Clínico aparecem sem rolar.
  - O indicador de pendência aparece uma vez por item, à direita. Quando dois cartões do Meu dia apontam para a mesma tela, o número é a soma.
  - O ponto no grupo some quando o grupo está aberto.
- **Acessibilidade:**
  - foco visível no fundo azul;
  - `aria-label` na linha do usuário;
  - combobox na busca (`aria-expanded`, `aria-controls`, `aria-keyshortcuts`);
  - texto claro sobre o azul.

## Consequências
- Ctrl K agora põe o cursor na busca do menu, e no celular abre o menu. A paleta continua existindo, por "Mais resultados", Alt+P e as ações.
- O tour (`recursos.js`) aponta para `#navBusca`, para o item Início e para a linha do usuário.
- Arquivo novo `public/rodape.js` no `SHELL` (cache v16). Novidade 2026-12-r.
- Prints de antes e depois em `docs/prints/menu-a/`.
- Pendente da ADR-480: gravar `licenses.plano` no banco e barrar na API as rotas fora do plano. A interface lê `me.licencas.plano`, e na falta dele vale Hospitais Oncológicos.
