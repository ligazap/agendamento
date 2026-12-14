---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, encaixe, whatsapp, ligazap]
---
# ADR-203: Sobreaviso do dia

## Contexto
A vaga que abre poucas horas antes não cabe na oferta em cascata (prazo de resposta e antecedência) nem na antecipação (aviso mínimo). Ela fica ociosa, embora haja pacientes que moram perto e viriam com uma hora de aviso.

## Decisão
- **Entrada no sobreaviso:** o paciente fica de sobreaviso num dia (de hoje até 7 dias à frente), para um procedimento e, se quiser, um profissional. Ele diz em quanto tempo chega (30 a 240 min). A entrada é feita pelo bot ou pela recepção.
- **Vaga do mesmo dia:** a vaga liberada no próprio dia, não oferecida à antecipação nem à cascata, vai na hora para até 5 compatíveis que chegam a tempo. O evento `standby.slot_available` já leva o horário pronto para marcar (`slot_token`).
- **Quem responde primeiro leva.** A marcação segue as regras da equipe, porque a pessoa já aceitou vir em cima da hora. Para os demais, o horário dá 409.
- **Fim do sobreaviso:** a entrada sai ao marcar ou ao ser retirada. A do dia que passou aparece como "expirado".

## Consequências
- **Migration 187:** `standby_entries`, com RLS e guarda.
- **API:** `GET|POST /api/v1/standby`, `POST /standby/{id}/cancel` e `POST /standby/{id}/accept`.
- **Fora de alcance:** perto da meia-noite, a vaga "de hoje" que já passou não é oferecida.
