# ADR-635 — Adiantamento / crédito do paciente

## Contexto
Inspirado no Conceive (Caixa › Adiantamento). Faltava no Croft um jeito de o paciente pagar adiantado
e ficar com saldo para abater contas particulares depois, sem cobrar de novo.

## Decisão
- Ledger append-only `patient_credits` (migration 259): saldo do paciente = soma dos deltas (`+` entra, `−` sai).
  Tipos: `adiantamento` (entra, com forma), `uso` (sai, abatendo uma conta particular), `estorno` (reverte) e
  `devolucao` (reservado para o futuro). RLS `tenant_isolation`, grants SELECT/INSERT/UPDATE a `ligasystem_app`
  (UPDATE só para travar linhas em `SELECT ... FOR UPDATE`; o app nunca altera o ledger; sem DELETE; worker sem grant).
- O adiantamento passa **pelo caixa**: `cash_movements` ganhou o tipo `adiantamento` (e a coluna `patient_id`), para o
  dinheiro contar no fechamento cego da tesouraria (ADR-042). O saldo recebido é dinheiro que entra no turno, como o
  recebimento.
- Aplicar o saldo numa conta particular em aberto (`particular_pendente`) a torna `particular_pago` e lança um `uso`
  (delta −), sem passar pelo caixa de novo (o dinheiro já entrou no adiantamento). O saldo nunca fica negativo
  (conferido na aplicação, com as linhas travadas).
- Estorno de um adiantamento lançado por engano (tesouraria.estornar): desfaz o movimento do caixa e o ledger, só no
  turno aberto e enquanto o saldo ainda cobre o valor (adiantamento não usado).

## Interface
- Nova tela **Adiantamento do paciente** (Financeiro): opera no paciente selecionado; mostra saldo, extrato e as contas
  particulares em aberto, com "Novo adiantamento" (entra no turno de caixa aberto) e "Usar saldo" em cada conta.

## Rotas
- `POST /cash/sessions/:id/advance` (recepção/faturamento) — lança o adiantamento no turno.
- `POST /patient-credit/apply` — abate uma conta particular com o saldo.
- `GET /patients/:id/credit` — saldo, extrato e contas pendentes.

## Consequências
- Guardado no e2e (seção 98zzzzzzzzzzA): adiantamento no caixa, saldo insuficiente, abatimento da conta, estorno
  (bloqueado se já usado), extrato, auditoria (`patient_credit`) e RLS.
- A devolução de saldo em dinheiro ao paciente ficou para uma próxima ADR.
