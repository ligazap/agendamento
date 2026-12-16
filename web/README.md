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
- Estrutura em `src/components/layout` (menu lateral por perfil, gaveta no celular, busca Ctrl+K).
- Vitrine: `/app/design`.
- Telas do front atual na busca: `python3 web/scripts/telas-legadas.py` (na raiz) regenera `src/app/telas-legadas.ts`.
