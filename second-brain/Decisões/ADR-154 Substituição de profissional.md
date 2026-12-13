---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, substituicao, profissional]
---
# ADR-154: Substituição de profissional

## Contexto
Quando um médico falta (licença, congresso), a remarcação em lote empurra os pacientes para outras datas. Muitas vezes outro profissional da mesma especialidade tem grade livre no mesmo horário, e o paciente não precisaria mudar de dia.

## Decisão
- **Proposta:** o profissional ausente, o período (até 62 dias), o motivo e, opcionalmente, o substituto. Código `SUB-AAAA-NNNNNN`.
  - Entram os agendamentos futuros (agendado ou confirmado) do período, fora cirurgia, que segue pelo mapa cirúrgico.
  - **Substituto de cada horário:** o indicado, ou um profissional ativo da mesma especialidade.
    - Tem grade ativa naquele dia que cobre o horário inteiro, com o mesmo tipo e procedimento (a sala é a da grade).
    - Está livre (`slot_conflicts`, ignorando o próprio agendamento).
    - Dois itens não recebem o mesmo substituto ou a mesma sala no mesmo horário.
  - Sem substituto, o item fica registrado com o motivo.
  - Um agendamento não entra em duas propostas abertas.
- **Aplicação:** a recepção pode ignorar itens.
  - Cada item é remarcado pelo núcleo da agenda: novo agendamento no mesmo horário com o substituto, e o paciente avisado da troca.
  - Há um savepoint por item: a falha fica registrada sem desfazer os outros.
- **Sem substituto:** a tela leva os itens para a remarcação em lote (ADR-142).

## Consequências
- **Migration 141:** `professional_substitutions` e `professional_substitution_items`, com RLS, política e gatilhos.
- **API:**
  - `GET /api/v1/professional-substitutions` e `/:id`;
  - `POST /professional-substitutions`, `/:id/apply` e `/:id/cancel`.
- **Aba "Substituição"** (prefixo `sb`).
- **e2e 98zzzu.**
