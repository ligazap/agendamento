---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, lista-de-espera, whatsapp, ligazap]
---
# ADR-201: Antecipação de consulta

## Contexto
Muitos pacientes marcados aceitariam vir antes, mas só a lista de espera (de quem não tem horário) recebia as vagas liberadas. Quem tinha consulta daqui a um mês esperava, enquanto vagas próximas abriam e eram oferecidas a outras pessoas.

## Decisão
- **Pedido de antecipação:** o paciente marcado pede para ser avisado se abrir uma vaga antes. Ele escolhe:
  - o mesmo profissional ou qualquer um;
  - o aviso mínimo de que precisa (1 a 168 h).

  O bot pede com o telefone do titular ou de um responsável. A recepção pede pelo protocolo. Há um pedido ativo por agendamento.
- **Ordem na vaga liberada:** primeiro a antecipação, depois a oferta em cascata da lista de espera (ADR-197), o sobreaviso (ADR-203) e o aviso antigo.
- **Escolha do pedido:** `early_offer_next` (SQL) reserva a vaga (`slot_holds`, origem `antecipacao`) para o pedido mais antigo compatível. Compatível quer dizer:
  - mesmo procedimento;
  - o profissional aceito pelo pedido;
  - o horário atual depois da vaga;
  - o aviso mínimo respeitado;
  - sem conflito de horário.
- **Prazo de resposta:** o da oferta em cascata, se ligada; senão, 60 min. O evento é `appointment.earlier_slot_offered`.
- **Resposta 1 (aceita):** o paciente é remarcado para a vaga, com as regras da equipe, porque a vaga já foi escolhida. O horário antigo volta à agenda e entra na mesma roda, e pode ir para o próximo pedido.
- **Resposta 2 (mantém) ou sem resposta:** o pedido continua e a vaga segue adiante. O pg_cron trata a falta de resposta no mesmo job da cascata.

## Consequências
- **Migration 185:**
  - tabelas `early_requests` e `early_offers`, com RLS e guarda;
  - origem `antecipacao` em `slot_holds`;
  - função `early_offer_next`;
  - `advance_waitlist_offers` passa a tratar também as ofertas de antecipação.
- **API:**
  - `POST /api/v1/appointments/{id}/early-request` e `POST /early-requests` (pelo protocolo);
  - `GET /early-requests` e `POST /early-requests/{id}/cancel`;
  - `POST /early-offers/{id}/accept|decline`.
