# ADR-643 — Indicadores da Manutenção (MTTR, parada média, % de preventivas)

## Contexto
A tela de Manutenção listava as OS e os planos, mas não tinha indicadores de desempenho. No Tasy/Amigo a gestão de
engenharia clínica acompanha o **MTTR** (tempo médio de reparo das corretivas), a **parada média** por OS, o percentual
de **preventivas** (manutenção planejada × corretiva) e as OS abertas. Item 3 — caça a lacunas pontuais.

## Decisão (só leitura; nenhuma tabela ou migração)
- `manutencao.painelManutencao` passa a devolver um `resumo` (janela de 90 dias):
  - `abertas` e `abertas_urgentes` (prioridade crítica/alta);
  - `concluidas_90d`;
  - `mttr_horas` = média de `finished_at − created_at` das **corretivas** concluídas;
  - `parada_media_horas` = média da parada (`downtime`) das OS concluídas;
  - `preventivas_pct` = preventivas+calibrações ÷ total de concluídas.
- A tela de Manutenção ganha uma faixa de cartões com esses números (novo `#mnResumo`).

## Consequências
- `npm run -s check`: typecheck ok; e2e **4132 OK / 0 falhas** (nova verificação do resumo após concluir OS corretiva e
  preventiva no fluxo). Contrato LigaZap 34 ok.
- Interface acrescenta a faixa e um elemento no index; service worker vai a `croft-interface-v48`.
