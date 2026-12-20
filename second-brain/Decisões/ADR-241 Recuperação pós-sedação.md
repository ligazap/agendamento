---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, anestesia]
---
# ADR-241: Recuperação pós-sedação

## Contexto
Depois do exame sedado (ADR-238), o paciente fica num leito de recuperação. Com poucos leitos, exames sedados em sequência rápida não têm onde se recuperar.

## Decisão
- **Configuração (admin):** leitos (1 a 50) e o tempo padrão de recuperação (15 a 240 min); uma ativa, só desativada. O procedimento com `rpa_minutes` usa o dele.
- **Ocupação:** cada exame sedado ativo ocupa um leito do fim do exame até o fim da recuperação.
- **Marcação:** se a nova recuperação passar dos leitos em algum instante → 409 `RECUPERACAO_LOTADA`, em todos os canais. **Busca:** não oferece o horário (filtro único da busca). Sem configuração ativa, a regra não vale.
- **Painel do dia:** os exames sedados, a janela de recuperação e o pico de leitos.

## Consequências
- **Migration 205:** `sedation_recovery_settings`.
- **API:** `GET /api/v1/sedation-recovery?data=`, `GET/POST /api/v1/sedation-recovery-settings`, `POST /:id/deactivate`.
- **Aba "Recuperação pós-sedação"** (Regras da agenda).
- O pico é calculado nos instantes em que a ocupação sobe (início da janela e inícios das outras recuperações).
- e2e 98zzzzzzzzw.
