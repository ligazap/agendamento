# ADR-663 — Laboratório: delta check (variação vs. resultado anterior)

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 271

## Contexto
Um resultado pode ser tecnicamente válido e mesmo assim estar errado para aquele paciente — troca de amostra, erro de pipetagem. O jeito clássico de pegar isso é o **delta check**: comparar o novo valor com o anterior do mesmo paciente e alertar quando a variação é grande demais para ser real.

## Decisão
- Coluna `delta_limit_pct` em `lab_analytes` (NULL = sem delta check). O catálogo padrão ativa em analitos sensíveis (creatinina, sódio, potássio, hemoglobina, plaquetas, leucócitos), 50%.
- Ao **lançar resultados**, para cada analito com limite, busca o último valor **liberado** do paciente para aquele analito (outro pedido), calcula a variação % e grava em `lab_results`: `prev_value`, `prev_at`, `delta_pct`, `delta_alert`. Alterar o valor zera a conferência (como já zera a comunicação de crítico).
- **Trava na liberação**: resultado com `delta_alert` e ainda não conferido impede liberar (422 `DELTA_NAO_CONFERIDO`). `POST /lab/results/:id/delta-ack` (STAFF) registra a conferência (`delta_ack_by/at`, auditada `delta_conferido`).
- UI: coluna **"Delta check"** no detalhe mostra a variação e o valor anterior, com botão **"Conferir"**; aviso de quantos faltam conferir antes de liberar.

## Segurança
Sem tabela nova (colunas em `lab_results`, que o app já atualiza). Conferência auditada. A trava é no serviço (`liberar`), não só na tela. Nada pago (ADR-006).

## Alternativas
- Comparar com qualquer resultado, não só liberado: recusado — valor não liberado ainda pode mudar; a base do delta é o laudo anterior.
- Bloquear o lançamento em vez da liberação: recusado — o técnico precisa lançar para ver a variação; a decisão (conferir) é de quem libera.
