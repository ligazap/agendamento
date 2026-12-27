# ADR-644 — Taxas de hemovigilância (reação transfusional e descarte de bolsas)

## Contexto
O painel da Agência Transfusional já trazia contagens dos últimos 30 dias (transfusões, reações, descartes), mas não as
**taxas** que a hemovigilância acompanha (padrão no Tasy/Amigo): taxa de reação transfusional e taxa de descarte de
bolsas. Sem o denominador, a contagem não é comparável entre períodos. Item 3 — caça a lacunas pontuais, mesmo padrão do
IRAS (ADR-642): de contagem para taxa.

## Decisão (só leitura; nenhuma tabela ou migração)
- `agenciaTransfusional.painelAgencia` passa a contar as bolsas **recebidas** nos últimos 30 dias e a expor no `resumo`:
  - `recebidas_30_dias`;
  - `taxa_reacao_pct` = reações ÷ transfusões concluídas/interrompidas × 100;
  - `taxa_descarte_pct` = bolsas descartadas ÷ bolsas recebidas × 100.
  Quando não há denominador, a taxa vem `null` (— na tela).
- Dois indicadores a mais no painel da Agência Transfusional. Sem rota nova, tabela ou migração.

## Consequências
- `npm run -s check`: typecheck ok; e2e **4133 OK / 0 falhas** (nova verificação das taxas no painel). Contrato
  LigaZap 34 ok.
- Interface só acrescenta dois cartões ao `#bsResumo` existente; nenhum arquivo novo e service worker inalterado.
