---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, recorrente, sessoes]
---
# ADR-147: Agendamento recorrente

## Contexto
Psico-oncologia, nutrição, fisioterapia e curativos acontecem em séries semanais. A recepção marcava sessão por sessão, e mudar o dia da semana do paciente exigia remarcar uma a uma.

## Decisão
- **Série:**
  - consulta ou exame;
  - profissional opcional;
  - dias da semana e horário preferido;
  - data de início e número de sessões (2 a 60).
  - A quimioterapia usa o plano de ciclos (ADR-141), e a cirurgia usa a fila cirúrgica (ADR-145).
- **Agenda as sessões de uma vez:**
  - cada uma vai para o horário livre mais perto do preferido no dia;
  - dia sem vaga passa para o próximo dia da série, sem perder a sessão;
  - os dias pulados aparecem na tela;
  - a série desiste depois de 3 vezes o número de sessões em tentativas.
- **Alterar:** a partir de uma data, novos dias e horário. As sessões pendentes são liberadas como reagendadas e remarcadas, mantendo a numeração.
- **Encerrar:** com motivo; cancela as sessões futuras.
- **Notificação:** o paciente recebe a confirmação da primeira sessão; as demais vão no cronograma.

## Consequências
- **Migration 135:**
  - `appointment_series`;
  - `appointments.series_id` e `series_session`;
  - gatilho que só deixa mudar dias, horário e encerramento.
  - RLS e política.
- **API:**
  - `GET /api/v1/appointment-series`, `/appointment-series/patient` e `/appointment-series/:id`;
  - `POST /appointment-series`, `/:id/change` e `/:id/close`.
- **Aba "Sessões recorrentes"** (prefixo `sr`).
- **e2e 98zzzn.**
