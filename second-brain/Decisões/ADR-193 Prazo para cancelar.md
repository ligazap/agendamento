---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, cancelamento, portal, whatsapp]
---
# ADR-193: Prazo para cancelar por especialidade ou tipo

## Contexto
O prazo para o paciente cancelar ou remarcar sozinho era um só (`bot_cancel_min_hours`, 12 h no padrão). Exames com preparo, cirurgias e especialidades disputadas precisam de mais antecedência; consultas simples, de menos.

## Decisão
- **Regra:** antecedência mínima em horas (0 a 168), com escopo geral, por tipo de atendimento ou por especialidade (tipo e especialidade não vão juntos). Uma regra ativa por escopo; só é desativada.
- **Qual vale:** a da especialidade vence a do tipo, que vence a geral desta tabela; sem regra, vale o padrão do hospital.
- **Onde:** cancelamento e remarcação pelo bot e pelo portal (`CANCELAMENTO_FORA_DO_PRAZO` / `REAGENDAMENTO_FORA_DO_PRAZO`, com `detalhes.prazo_horas`). O portal esconde "Cancelar" fora do prazo e avisa quando o prazo varia por especialidade. A equipe cancela a qualquer momento.

## Consequências
- **Migration 178:** `cancellation_deadline_rules` (RLS, política, gatilho de guarda, grants sem DELETE).
- **API:** `GET/POST /api/v1/cancellation-deadlines`, `POST /cancellation-deadlines/:id/deactivate` (admin cria e desativa).
- A mensagem de recusa do bot passa a dizer "pelo WhatsApp ou pelo portal só até Nh antes".
