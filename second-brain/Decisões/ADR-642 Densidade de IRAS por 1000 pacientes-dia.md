# ADR-642 — Densidade de IRAS por 1000 pacientes-dia (CCIH)

## Contexto
O painel da CCIH mostrava as IRAS (infecções relacionadas à assistência) como contagem bruta dos últimos 30 dias. O
indicador epidemiológico correto — e padrão no Tasy/Amigo — é a **densidade de incidência**: casos por 1000
pacientes-dia. Sem o denominador (pacientes-dia), a contagem não é comparável entre períodos ou serviços. Item 3 — caça
a lacunas pontuais.

## Decisão (só leitura; nenhuma tabela ou migração)
- `ccih.painelCcih` passa a calcular os **pacientes-dia dos últimos 30 dias** pela ocupação de leitos (reservas
  `ocupado`/`liberado` intersectadas com a janela) e a expor, no `resumo`:
  - `pacientes_dia_30_dias`;
  - `densidade_iras_1000` = IRAS confirmadas (30 d) ÷ pacientes-dia × 1000;
  - `densidade_ics_cateter_1000` = infecção de corrente sanguínea associada a cateter ÷ pacientes-dia × 1000.
  Quando não há pacientes-dia no período, a densidade vem `null` (— na tela).
- Três indicadores a mais no painel de Controle de Infecção (CCIH). Sem rota nova, tabela ou migração.

## Consequências
- `npm run -s check`: typecheck ok; e2e **4130 OK / 0 falhas** (nova verificação: o painel traz pacientes-dia e a
  densidade da ICS de cateter). Contrato LigaZap 34 ok.
- `node --check public/app.js` ok. Interface só acrescenta indicadores (service worker segue `croft-interface-v47`).
