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
