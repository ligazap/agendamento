---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, lista-de-espera, whatsapp, ligazap]
---
# ADR-197: Oferta em cascata da vaga liberada

## Contexto
A vaga liberada (cancelamento, remarcação, liberação automática do ADR-194) só avisava a lista de espera (`waitlist.slot_available`) sem reservar nada. Vários pacientes recebiam o mesmo aviso, o primeiro a responder ficava com a vaga e os demais chegavam tarde. Quando ninguém respondia, a vaga ficava ociosa.

## Decisão
- **Regra do hospital:** minutos para responder (15 a 1440) e antecedência mínima da vaga além do prazo (0 a 1440). Uma regra ativa; a nova substitui a anterior; só é desativada. Desligada, vale o aviso antigo.
- **Uma pessoa por vez:** ao liberar a vaga, `waitlist_offer_next` (SQL) escolhe o primeiro compatível da fila: aguardando, mesmo tipo, mesmo procedimento (ou especialidade sem procedimento), profissional livre ou o mesmo, prazo desejado não vencido, sem conflito de horário, que não recebeu esta vaga antes. A ordem é prioridade (urgente, alta, normal) e, depois, a data de entrada.
- **Reserva da vaga:** uma `slot_hold` de origem `lista_espera`, que pode durar até 24 h (as demais seguem com 15 min), some da busca enquanto a oferta está aberta.
- **Resposta:** 1 = `POST /waitlist-offers/{id}/accept` (marca na reserva, com as regras da equipe, porque a vaga já foi escolhida pela fila); 2 = `/decline` (libera a reserva, devolve o paciente à fila e oferece ao próximo). O bot informa o telefone, conferido com o paciente da oferta.
- **Sem resposta:** o pg_cron (`advance_waitlist_offers`, a cada 5 min; localmente, o worker) expira a oferta, libera a reserva e passa ao próximo.
- **Evento:** `waitlist.slot_offered`, com a posição, o prazo e a mensagem "Responda 1 ou 2".

## Consequências
- **Migration 181:**
  - Novas tabelas `waitlist_cascade_rules` e `waitlist_offers`, com RLS, guarda e uma oferta aberta por vaga.
  - `slot_holds` aceita a origem `lista_espera`.
  - Novas funções `waitlist_offer_next` e `advance_waitlist_offers`, e o agendamento no pg_cron.
- **API:**
  - `GET /api/v1/waitlist-offers` (painel por vaga).
  - `GET|POST /waitlist-offers/settings` e `POST /waitlist-offers/settings/deactivate`.
  - `POST /waitlist-offers/{id}/accept|decline`.
- **Vaga em cima da hora:** a vaga a menos de "prazo + antecedência" do início não é oferecida, porque não dá tempo de responder.
