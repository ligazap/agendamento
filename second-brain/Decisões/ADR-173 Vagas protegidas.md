---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, vagas, whatsapp, portal]
---
# ADR-173: Vagas protegidas

## Contexto
O bot e o portal preenchiam toda a agenda do médico. Não sobrava horário para urgências, pacientes novos de oncologia e retornos que o próprio médico pedia, e a recepção recorria ao encaixe.

## Decisão
- **Regra por profissional** (administrador):
  - dias da semana e faixa de horário;
  - `liberar_horas` (0 a 336): quantas horas antes do horário a vaga volta para o canal automático. Com 0, só a equipe marca;
  - motivo.
- **Bot e portal:** a busca não oferece o horário protegido ainda não liberado, e o agendamento dele → 422 `VAGA_PROTEGIDA`.
- **Equipe:** vê o horário marcado (`vaga_protegida`: motivo e quando libera; 🔒 na tela) e agenda normalmente. O encaixe não é afetado.
- Regras sobrepostas do mesmo profissional → 409. A regra não se edita: desative e crie outra.

## Consequências
- **Migration 159:** `protected_slot_rules`, com RLS, política e gatilho.
- **API:**
  - `GET /api/v1/protected-slots`;
  - `POST /protected-slots` e `/:id/deactivate` (administrador).
- **Aba "Vagas protegidas"** (prefixo `kv`).
- **e2e 98zzzzm.**
