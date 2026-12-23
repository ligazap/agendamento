---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, navegacao, licencas]
---
# ADR-480: Navegação por módulos e licenciamento

Reorganiza o menu lateral, a roda de módulos e o Meu dia para a venda por módulo. Só interface: banco e API não mudam. Nada pago nem externo (ADR-006).

## Contexto
- O menu tinha 13 grupos com 323 telas.
- A roda tinha 10 círculos com os submódulos dentro, numa lista separada (`modules.js`).
- O Meu dia ficava acima da roda, na tela inicial.
- Havia três listas de navegação, nenhuma ligada a licença.

## Decisão
- **Fonte única: `public/navegacao.js`.** Seção → módulo → tela principal → telas filhas, com planos, perfis e relações. Dela saem:
  - menu, roda, página do módulo, Meu dia;
  - busca de telas e Ctrl K;
  - caminho (breadcrumb) e Relacionados.
  - `modules.js` foi removido.
  - `scripts/check-navegacao.mjs`, dentro do `npm run check`, confere que toda tela de `index.html` tem lugar.
- **Menu:** seções Início, Atendimento, Clínico, Apoio e logística, Gestão financeira e Configurações (só admin).
  - Mostra só as telas principais; as filhas aparecem na busca, na página do módulo e nos Relacionados.
  - Um grupo aberto por vez, item atual destacado.
  - Os botões originais de `#tabs` ficam num contêiner oculto. Eles continuam tratando clique, permissão e carga.
- **Rotas:**
  - `#/<tela>`, como antes;
  - `#/meu-dia`;
  - `#/modulo/<id>`.
  - Tela fora do plano aberta pela URL mostra "Módulo não contratado", sem erro.
- **Roda:** 11 módulos (Oncologia ganhou o seu), só nome e ícone. O clique abre a página do módulo e o grupo no menu.
  - O filtro por perfil destaca os módulos na roda e esconde os demais no menu.
  - Fora do plano: cinza, com cadeado e "Disponível no plano X". Não abre e não entra no menu nem na busca.
- **Planos cumulativos:** Clínicas < Hospitais < Hospitais com Centro Cirúrgico < Hospitais Oncológicos.
  - O plano é lido de `licencas.plano` do `/me` (jsonb `tenants.licenses`).
  - Sem esse campo, vale Hospitais Oncológicos.
  - Uma tela pode pedir plano maior que o do módulo. Exemplos: Centro Cirúrgico, UTI, CME, OPME, AIH, SADT completo.
- **Configurações:**
  - Agenda: Feriados e Bloqueios e as regras da agenda.
  - Acesso: Usuários, auditoria e webhooks.
  - Licenças: tela só de leitura.
  - A Agenda ganha o atalho "Configurar agenda".

## Consequências
- **Bloqueio só no front.** A licença hoje esconde a tela, mas a API ainda responde a quem chamar direto. Pendências:
  - gravar `licenses.plano` de cada hospital;
  - um middleware por módulo na API.
- **Papel "gestor":** não existe login com ele. Configurações fica com o admin, e as regras da agenda saem da vista da recepção.
- **Tela nova:** entra em `navegacao.js`, numa lista `filhas` ou como principal.
