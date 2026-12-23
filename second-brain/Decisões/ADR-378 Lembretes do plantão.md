---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, lembretes]
---
# ADR-378: Lembretes do plantão

Parte da leva 4 de melhorias de interface (ADR-370 a ADR-379). Nada pago nem externo (ADR-006).

## Contexto
Tarefas do plantão (conferir a geladeira de vacinas, ligar para o laboratório) ficavam em papel.

## Decisão
- **Lembretes:** texto e hora, guardados só no navegador.
- **Aviso:** na hora marcada aparece um aviso na tela e, se as notificações estiverem ligadas (ADR-361), uma notificação.
- **Sem paciente:** a tela pede para não colocar dado de paciente.
- **Limpeza:** lembretes avisados somem depois de 12 horas.

## Consequências
- **Sem servidor:** não vai para o banco. Por isso vale só naquele computador.
