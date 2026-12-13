---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, whatsapp, ligazap, outbox, lgpd]
---
# ADR-185: Janela de envio do WhatsApp

## Contexto
Lembretes, convites e cobranças saíam quando o worker os gerava, às vezes de madrugada ou no domingo, o que irrita o paciente e aumenta o bloqueio do número. Mas cancelamento e remarcação precisam sair na hora.

## Decisão
- **Uma janela por hospital** (administrador): faixa de horas no fuso do hospital e dias da semana; criar outra substitui a atual. Lista de **eventos adiáveis** (padrão: `appointment.reminder`, `appointment.preparo`, `patient.reactivation`, `task_force.invitation`, `screening.invitation`, `follow_up.due`, `billing.reminder`, `quote.sent`). Eventos urgentes (cancelamento, remarcação, atraso, vaga da lista de espera, teleconsulta, portal, pós-procedimento) não podem ser adiados: 422 `EVENTO_URGENTE`.
- **No banco:** um gatilho `BEFORE INSERT` no `webhook_outbox` adia o evento adiável gerado fora da janela para a próxima abertura (`next_attempt_at` e `held_until`). Vale para tudo, inclusive os lembretes do pg_cron, sem mudar o despacho.
- **Ordem preservada:** o despacho entrega por entidade na ordem; um evento urgente libera na hora os retidos da mesma entidade (`payload.id`) e da mesma assinatura, para o cancelamento não ficar atrás do lembrete.
- **Liberar agora** e **desativar** soltam os retidos. A tela mostra os retidos por evento e quando saem.

## Consequências
- **Migration 171:** `message_send_windows` (com RLS, política e gatilho de imutabilidade), coluna `webhook_outbox.held_until`, índice e a função `outbox_janela_envio` (SECURITY DEFINER, sem EXECUTE para PUBLIC).
- **API:** `GET` e `POST /api/v1/send-window`, `POST /send-window/deactivate` e `/send-window/release`.
- **Interface:** aba Janela de envio. **e2e 98zzzzz.**
