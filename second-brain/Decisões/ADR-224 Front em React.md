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

## Fora desta etapa
- Publicar: a API ainda não serve `web/dist`. Para publicar, falta (1) o build do `web/` no deploy do Render (o comando de build
  hoje é só `npm ci`) e (2) uma rota estática `/app` no `src/app.ts`. Fica para quando o Rauan decidir publicar.
- Nenhuma migration: o app novo só usa o que o banco já tem.

## Consequências
- Dois fronts convivem por um tempo; um módulo migrado deve continuar funcionando também no `public/` até o front antigo sair.
- `web/` não está em `buildFilter.ignoredPaths` do `render.yaml`: um merge que só muda `web/` redeploya a API (sem efeito).
