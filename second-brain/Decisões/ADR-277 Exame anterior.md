---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, sadt, laudos]
---
# ADR-277: Exame anterior para comparação

## Contexto
O radiologista compara com o exame anterior feito em outro serviço. Sem controle, o laudo saía sem a comparação ou ficava parado sem prazo.

## Decisão
- **Registrar (equipe), no exame:** a descrição do exame anterior e o prazo (até 30 dias). Uma pendência aberta por exame; não depois do laudo liberado.
- **Enquanto aberta:** o laudo não começa nem é liberado (409 AGUARDANDO_EXAME_ANTERIOR). A fila de laudos mostra a pendência.
- **Fecha uma vez:** recebido (com a observação) ou dispensado com o motivo (o laudo segue sem a comparação).
- **Painel:** as abertas (vencidas em destaque) e as fechadas em 30 dias.

## Consequências
- **Migration 214:** `prior_exam_requests` e a função de trava `fechamento_unico()` (só o fechamento muda, uma vez).
- **API:** `POST /api/v1/appointments/:id/prior-exam`, `POST /api/v1/prior-exams/:id/receive|dismiss`, `GET /api/v1/prior-exams`.
- **Aba "Exame anterior"** (SADT).
- e2e 98zzzzzzzzzzg.
