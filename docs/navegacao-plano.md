# Plano: navegação por módulo e licenciamento (LigaSystem)

## Como está hoje
- **Front das imagens:** `public/` (JavaScript sem framework). O React em `web/` (servido em `/app`) é uma migração parcial e fica de fora.
- **Fontes da navegação:** três listas separadas.
  - `public/menu.js` (GRUPOS): 13 grupos e 323 telas.
  - `public/modules.js` (MODULOS): 10 círculos da roda, com cerca de 70 submódulos, cada um apontando para uma tela.
  - `public/telas.js`: cabeçalho de cada tela, "Meu dia", favoritos e recentes.
- **Rotas:** por hash, `#/agenda`, com voltar e avançar do navegador.
- **Meu dia:** fica na tela inicial, acima da roda. Os cartões vêm da API `/meu-dia` e cada um já aponta para uma tela.
- **Plano do cliente:** o `/me` já devolve `licencas` (coluna jsonb `tenants.licenses`, hoje `{"agendamento":true,"whatsapp":true}`).
- **Papéis de login:** recepção, farmácia, faturamento e admin. "Médico" e "Gestor" existem só como filtro visual da roda.

## O que faço (só no front `public/`, sem banco nem API)
1. **`public/navegacao.js`: fonte única da navegação.**
   - Seções → módulos (nome, ícone, cor) → telas (id da aba, nome, perfis, planos, relacionados).
   - Alimenta menu, roda, página do módulo, Meu dia, busca, Ctrl K, breadcrumb, licenças e "Relacionados".
   - `menu.js` e `modules.js` passam a ler dela, sem listas duplicadas.
2. **Menu lateral.**
   - **Seções:** Início (Liga System, Meu dia) · Atendimento · Clínico · Apoio e logística · Gestão financeira · Configurações (no fim).
   - **Comportamento:** um grupo aberto por vez, item atual destacado, mesmos nomes e ícones da roda.
   - **Mantido:** azul-marinho, topo, Buscar tela, Busca geral, Recentes e rodapé.
3. **Meu dia em rota própria (`#/meu-dia`).**
   - Item próprio no menu.
   - Cartões clicáveis, filtrados por licença e perfil, em grade responsiva.
   - Mantidos: Modo painel, "ao vivo" e "Tudo em dia".
4. **Roda.**
   - 11 círculos (Oncologia ganha o seu), cada um só com nome e ícone.
   - O clique abre `#/modulo/<id>`: página do módulo com as telas em cartões, e o mesmo grupo abre no menu.
   - Módulo não licenciado: cinza, com cadeado e "Disponível no plano X"; não abre.
   - Busca e filtro por perfil mantidos; o filtro também esconde ou destaca itens do menu.
5. **Configurações (admin).**
   - **Agenda:** as 50 telas de "Regras da agenda" mais Feriados e Bloqueios.
   - **Acesso:** Usuários e Acessos.
   - **Licenças:** tela nova, só leitura, com o plano e os módulos ativos.
   - A Agenda ganha o atalho "Configurar agenda".
6. **"Relacionados" no topo das telas.** Ex.: Agenda ↔ Fila de Espera ↔ Pedidos de encaixe; Faturamento ↔ Glosas e Recursos ↔ Retorno de Convênio; Estoque ↔ Farmácia; Oncologia ↔ Quimioterapia ↔ Radioterapia.
7. **Licenças.**
   - **Plano:** lido de `me.licencas.plano` (`clinicas` | `hospitais` | `hospitais_cc` | `hospitais_onco`). Sem esse campo, vale "Hospitais Oncológicos".
   - **Tela não contratada aberta pela URL:** mostra a página "Módulo não contratado", sem erro.
8. **Rotas antigas.** Continuam valendo (`#/agenda`, `#/glosas`…). `#/inicio` segue sendo a roda.
9. **Qualidade.** Navegação por teclado, foco visível, aria-labels e contraste. Testes com `npm run -s check`, Playwright e prints de antes e depois.

## Proposta de licenças por plano (para validar)
| Módulo / tela | Clínicas | Hospitais | Hosp. c/ Centro Cirúrgico | Hosp. Oncológicos |
|---|---|---|---|---|
| Atendimento (sem Recepção e Internação) | ✓ | ✓ | ✓ | ✓ |
| Atendimento › Recepção e Internação | — | ✓ | ✓ | ✓ |
| Assistencial (PEP, Enfermagem, PA, Check-up, Consultório, Home Care, documentos médicos) | ✓ | ✓ | ✓ | ✓ |
| Assistencial › Centro Cirúrgico, UTI | — | — | ✓ | ✓ |
| SADT básico: Laboratório, Exames, Gestão de Laudos, Imunização | ✓ | ✓ | ✓ | ✓ |
| SADT completo: Anatomia Patológica, Banco de Sangue, Hemodiálise, Transplantes | — | ✓ | ✓ | ✓ |
| Hotelaria, Apoio, Suprimentos, Controladoria | — | ✓ | ✓ | ✓ |
| Apoio › CME; Suprimentos › Consignados / OPME | — | — | ✓ | ✓ |
| Oncologia (inclui Quimioterapia e Radioterapia, que saem do SADT) | — | — | — | ✓ |
| Faturamento, Financeiro, Gerencial | ✓ | ✓ | ✓ | ✓ |
| Configurações | ✓ | ✓ | ✓ | ✓ |

## O que faltaria no banco e na API (não vou mexer)
- **Gravar o plano:** nenhuma coluna nova é necessária. Basta gravar `"plano": "clinicas"` no jsonb `tenants.licenses` de cada hospital; o `/me` já o devolve.
- **Bloqueio na API:** hoje a API não barra rotas por módulo. Até isso existir, o bloqueio é só visual: uma tela fora do plano some do front, mas a API ainda responde a quem chamar direto. Para valer de verdade, falta um middleware por módulo que leia `licenses.plano`.
- **Administrar o plano:** falta uma rota de suporte para trocar o plano do cliente.
- **Papel "gestor":** não existe login com esse papel. Configurações ficaria visível só para o admin até ele ser criado.
