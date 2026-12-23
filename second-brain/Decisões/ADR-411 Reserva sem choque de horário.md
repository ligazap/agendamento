---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, apoio, servicos-internos, reservas]
---
# ADR-411: Reserva sem choque de horário

Parte da leva 8 de melhorias (ADR-410 a ADR-419): serviços internos entre setores. Nada pago nem externo (ADR-006).

## Contexto
Duas reservas no mesmo horário para a mesma sala geram conflito no dia.

## Decisão
- **Reservar:** a equipe reserva (`POST /internal/bookings`) com título, início e fim: até 12 h, não no passado, até 90 dias à frente.
- **Conflito:** sobreposição → 409 com o título e quem reservou. Horário encostado (fim = início) é aceito.
- **Garantia no banco:** restrição de exclusão por intervalo (`tstzrange`, gist), a mesma técnica da agenda de pacientes.
- **Tela:** o dia escolhido é mostrado sala por sala; as minhas reservas em destaque.

## Consequências
- **Horário:** a tela usa o relógio do computador da equipe.
- **Auditoria:** `reservar_recurso`.
