---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, reativacao, whatsapp, lgpd]
---
# ADR-178: Reativação de pacientes sem retorno

## Contexto
Pacientes em acompanhamento (sobreviventes de câncer, crônicos) somem depois do tratamento e só voltam com o problema avançado. Não havia como achar quem está há muito tempo sem vir.

## Decisão
- **Candidatos:** o último atendimento realizado (geral ou na especialidade) foi há N meses ou mais (3 a 60) e não há nada marcado.
- **Ficam de fora:**
  - óbito registrado (ADR-172);
  - sem WhatsApp;
  - oposição LGPD a mensagens não essenciais;
  - convite nos últimos 90 dias.
- **Envio** (recepção e administrador), com simulação e limite por envio: o convite vai pelo LigaZap (`patient.reactivation`), com a opção de responder SAIR. Cada convite fica registrado.
- **Resultado:** convidados nos últimos N dias e quantos agendaram depois do convite.

## Consequências
- **Migration 164:** `reactivation_invitations`, com RLS, política e gatilho (o convite não muda).
- **API:**
  - `GET /api/v1/reactivation?meses=&especialidade_id=`;
  - `POST /reactivation/send`;
  - `GET /reactivation/results?dias=`.
- **Aba "Reativação de pacientes"** (prefixo `ka`).
- **e2e 98zzzzs.**
