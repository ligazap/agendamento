# LigaSystem — app em React (`web/`)

Migração gradual do front (`public/`) para React. Ver `second-brain/Decisões/ADR-224 Front em React.md`.

## Rodar
```bash
# na raiz: API local em :3000 (precisa do .env e do banco, como de costume)
npm run dev
# em outra aba
cd web && npm install && npm run dev   # http://localhost:5173/app/
```
O Vite repassa `/api` para `http://localhost:3000` (ou para `LIGASYSTEM_API`).

## Testes
```bash
npm run lint && npm run typecheck && npm test && npm run build
```

## Regras
- Mesma origem da API: nada de CDN (scripts, fontes e imagens ficam no bundle).
- Sem dados reais de pacientes no código, nos testes ou nas imagens.
- O front antigo não muda por causa deste app.

## Sistema de design
- Tokens em `src/styles/index.css` (cores OKLCH, raios, sombras, densidade). Tema escuro: `[data-theme="dark"]`; modo
  compacto: `[data-density="compact"]`. O Tailwind lê os tokens (`bg-surface`, `text-ink-2`, `h-control`, `p-pad`…).
- Status com cor fixa e ícone: `src/lib/status.ts` e `<StatusBadge status="confirmado" />`.
- Componentes em `src/components/ui` (botão, card, campo, select, janela, aviso, abas, tabela, gráfico, número do dia).
- Marca azul-marinho (`--brand`, #0d3b66 no tema claro; um azul claro no escuro) com acento azul-céu (`--pulse`).
- Estrutura em `src/components/layout` (menu lateral azul-marinho por perfil, recolhível no computador e guardado em
  `localStorage` `lsMenu`; gaveta no celular; busca Ctrl+K). Dentro do menu, a classe `.menu-marinho` troca só os tokens dele.
- Dica (tooltip) acessível: `<Dica texto="…">` em `src/components/ui/dica.tsx`; o botão leva o próprio `aria-label`.
- Vitrine: `/app/design`.
- Telas do front atual na busca: `python3 web/scripts/telas-legadas.py` (na raiz) regenera `src/app/telas-legadas.ts`.

## Login e permissões
- Mesma sessão do front atual: token em `sessionStorage` (`ligasystemKey`), cabeçalho `Bearer`, `/api/v1/me` diz o papel.
  Entrar no app novo vale para o atual na mesma aba, e o contrário também.
- E-mail e senha, chave de API e login do hospital (SSO). A volta do SSO continua indo para o front atual (`/#sso=`);
  o app novo também aceita `/app/#sso=`.
- Senha provisória: a troca é pedida antes de abrir o app. Sessão expirada (401) volta ao login com aviso.
- Chaves do agente de IA e de integração FHIR não entram na interface (igual ao front atual).
- Permissão por tela: `papeis` no item do menu e `<ComPermissao papeis={[...]}>` na rota, com a mesma regra do
  `allow()` da API (admin passa em tudo). A API continua sendo quem decide; o app só esconde o que daria erro.

## Agendamento

`/app/agendamento` (recepção e admin), em `src/features/agendamento/`: mesmo fluxo e mesmas regras do front atual (ADR-224).

- `pagina.tsx` junta tudo: paciente → filtros → **Buscar** → agenda (seletor compacto, a primeira já vem escolhida) → dias
  com vaga no calendário → grade do dia → agendar.
- `filtros.tsx` (listas dependentes), `agendas.tsx` (agrupamento por serviço e prestador), `calendario.tsx`, `grade.tsx`
  (grade única do dia), `agendar.tsx` (formulário e justificativas), `paciente.tsx` (busca e histórico),
  `avisos.tsx` (aba Avisos).
- Paciente em uma linha (`BarraPaciente`): um CPF válido completo busca sozinho (250 ms depois da última tecla; a
  requisição anterior é cancelada pelo `signal` e o resultado fica 5 min em cache, chave `['paciente-cpf', cpf]`); nome e
  telefone buscam com Enter. Achado: check verde, resumo ao lado e **Trocar paciente**. CPF não encontrado: **Cadastrar
  paciente** (CPF já preenchido) ou **Limpar**. Encaixe, Jornada multidisciplinar e Histórico de pacientes ficam como ícones
  com dica no cabeçalho. `src/lib/cpf.ts` confere os dígitos.
- `panorama.tsx`: panorama do dia (anel de ocupação, barra das situações das vagas, primeiros horários livres e o mapa do
  dia por prestador numa linha do tempo, com a linha do "agora"). Aparece só antes da busca, para ver.
- `grade.tsx` (`GradeDoDia`): uma grade só, à direita do calendário. Junta as linhas de `GET /schedule-day` do prestador
  (livres, ocupados e bloqueados) com os horários livres da busca; só o livre que a busca oferece ganha **Agendar** (vale a
  duração e as regras do serviço). Cabeçalho com prestador, local, dia e contadores (vagas, livres, ocupadas, bloqueadas),
  legenda em linha das 7 situações e as colunas Hora/Consultório, Situação, Paciente, Idade/Prontuário, Serviço/Duração,
  Convênio/Plano (separados no front) e Ações (**Ver detalhes** e o menu **Ações**, os mesmos diálogos da Agenda do dia, em
  `features/agenda/usar-acoes.tsx`).
- Cache (`cache.ts`): 60 s para a busca do mês, os dias com vaga, os horários e a grade; 5 min para o catálogo e o CPF.
  Cada consulta passa o `signal` (a anterior é cancelada quando a chave muda). Ao trocar de mês, as agendas do mês anterior
  ficam na tela até o novo chegar e a agenda escolhida continua; voltar a um mês já visto ou trocar a aba Avisos/Feriados
  não refaz a busca. Agendar e as ações da grade invalidam `disponibilidade` e `agenda-dia`.
- Encaixe, jornada e cadastro de paciente abrem no sistema atual.
- Testes em `agendamento.test.tsx` e `panorama.test.tsx`, só com dados fictícios.

## Agenda do dia

`/app/agenda` (toda a equipe), em `src/features/agenda/`: a aba **Agenda** do front atual.

- `pagina.tsx`: dia, tipo e situação; resumo por situação (clicar filtra); uma tabela por tipo.
- `acoes.ts`: ações de cada linha por perfil (as mesmas do `actionsFor` do `public/app.js`), agrupamento e contagem.
- `dialogos.tsx`: detalhes do agendamento e os formulários de cancelar, chegada, farmácia e guia.
- Testes em `agenda.test.tsx`, só com dados fictícios.

## Pacientes

`/app/pacientes` (toda a equipe), em `src/features/pacientes/`: a aba **Pacientes** do front atual.

- `pagina.tsx`: busca por CPF, nome, telefone ou prontuário; carteirinha vencida em destaque; histórico de agendamentos.
- `formulario.tsx`: cadastro e edição (recepção), com os erros da API presos a cada campo. O agendamento usa o mesmo formulário em "Cadastrar novo paciente".
- "Agendar" abre `/app/agendamento` com o paciente já escolhido.
- Testes em `pacientes.test.tsx`, só com dados fictícios.

## Fila e chamada

`/app/fila` (toda a equipe), em `src/features/fila/`: a aba **Painel de chamada** do front atual (ADR-099).

- `pagina.tsx`: as senhas do dia por sala, o resumo da espera e as ações de cada senha; a lista se atualiza a cada 15 s.
- `acoes.ts`: quem faz o quê. Recepção e farmácia chamam, rechamam, iniciam e marcam ausência; a recepção registra a chegada, a prioridade e o cancelamento.
- `dialogos.tsx`: registrar chegada, prioridade e cancelamento. `paineis.tsx`: painéis de TV (só a administração).
- Testes em `fila.test.tsx`, só com dados fictícios.

## Fila de espera

`/app/espera` (toda a equipe), em `src/features/espera/`: a aba **Fila de espera** do front atual.

- `pagina.tsx`: quem aguarda vaga, na ordem em que a API oferece as vagas, com prazo clínico (vencido em destaque), aviso da vaga e um resumo. Só leitura, como hoje.
- Testes em `espera.test.tsx`, só com dados fictícios.
