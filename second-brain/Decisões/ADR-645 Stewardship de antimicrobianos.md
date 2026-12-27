# ADR-645 — Indicadores de stewardship de antimicrobianos (CCIH)

## Contexto
O painel da CCIH já trazia os pacientes-dia e a densidade de IRAS (ADR-642) e as contagens de antimicrobianos
(aguardando, em uso, reprovadas, decididas), mas não os indicadores de gerenciamento de antimicrobianos (stewardship)
que o Tasy/Amigo acompanham: a **densidade de uso** (antimicrobianos iniciados por 1000 pacientes-dia) e a **taxa de
reprovação**. Item 3 — caça a lacunas pontuais; aproveita o helper de densidade já existente.

## Decisão (só leitura; nenhuma tabela ou migração)
- `ccih.painelCcih` passa a contar os antimicrobianos **aprovados** nos últimos 30 dias e a expor no `resumo`:
  - `densidade_uso_atb_1000` = aprovados ÷ pacientes-dia × 1000 (reusa o `dens()` da ADR-642);
  - `taxa_reprovacao_pct` = reprovados ÷ decididos × 100.
  Sem pacientes-dia/decisões, o indicador vem `null` (— na tela).
- Dois indicadores a mais no painel de Controle de Infecção. Sem rota nova, tabela ou migração.

## Consequências
- `npm run -s check`: typecheck ok; e2e **4134 OK / 0 falhas** (nova verificação da densidade de uso e da taxa de
  reprovação). Contrato LigaZap 34 ok.
- Interface só acrescenta dois cartões ao `#ihResumo` existente; nenhum arquivo novo e service worker inalterado.
