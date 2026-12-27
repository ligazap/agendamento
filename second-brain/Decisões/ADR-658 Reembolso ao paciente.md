# ADR-658 — Reembolso ao paciente

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 269

## Contexto
O paciente às vezes tem valor a receber do hospital: sobra de adiantamento (ADR-635) ou pagamento a maior. A tabela `patient_credits` já previa o tipo `devolucao` (delta negativo), mas **nenhum código** devolvia — só dava para estornar um adiantamento inteiro, não devolver o saldo.

## Decisão
- `tesouraria.devolver`: devolve pelo caixa (dinheiro ou pix) um valor até o saldo de crédito do paciente (`adiantamento.saldoDe`), abatendo o crédito (`patient_credits` kind `devolucao`, delta negativo). Exige motivo e sai do turno aberto de quem opera.
- `cash_movements` ganha o kind `devolucao` (migration 269, com `CHECK`: dinheiro/pix, ligado ao paciente, com descrição). O fechamento cego (`saldos`) passa a subtrair a devolução da gaveta/pix, como o estorno.
- Autorização do admin: rota `POST /cash/sessions/:id/refund` só para `admin`. Devolução auditada (saldo antes/depois).
- UI: Caixa › **Reembolsar paciente** (admin): prontuário, valor, forma e motivo.

## Segurança
Sem tabela nova: usa `cash_movements`/`patient_credits` (grants de 042/259). A devolução respeita o dinheiro em gaveta e nunca passa do saldo a receber. Ação só do admin e auditada.

## Alternativas
- Tratar como sangria: recusado — perde o vínculo com o paciente e o abatimento do crédito.
- Estorno do recebimento: já existe e é outra coisa (desfaz um pagamento; aqui devolve saldo a favor do paciente).
