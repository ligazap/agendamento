---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, segunda-opiniao, whatsapp]
---
# ADR-206: Segunda opinião

## Contexto
Pacientes chegam de outras instituições pedindo segunda opinião (confirmar diagnóstico ou conduta). O pedido chegava por telefone, sem triagem, sem prazo e sem registro dos exames trazidos.

## Decisão
- **Pedido:** paciente, especialidade, instituição e médico de origem, pergunta (10 a 2000 caracteres), diagnóstico informado e lista de documentos trazidos (até 30: laudo, imagem, anatomopatológico, laboratório, relatório, outro). Um pedido em aberto por paciente e especialidade.
- **Triagem:** aceito (prioridade e profissional da mesma especialidade) ou recusado (motivo). O prazo para marcar vem da prioridade: urgente 3, alta 7, normal 15 dias.
- **Marcação:** com um horário da especialidade; o pedido vira "agendado" e informa se ficou no prazo.
- **Estados só avançam:** recebido → aceito/recusado/cancelado; aceito → agendado/cancelado. A triagem não muda depois de aceita.
- **Aviso:** `second_opinion.triaged`, com mensagem ao paciente. O motivo da recusa não vai na mensagem.

## Consequências
- **Migration 190:** tabela `second_opinion_requests` com gatilho de guarda, RLS e grants.
- **API:** `GET /api/v1/second-opinions`, `POST /second-opinions`, `POST /second-opinions/{id}/triage`, `/schedule` e `/cancel`.
- **Aba "Segunda opinião"** com resumo (a triar, a marcar, fora do prazo, agendados em 30 dias).
- A marcação segue as regras comuns do agendamento (pendência financeira, carteirinha vencida etc.).
