# ADR-654 — Lembrete escalonado configurável

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 266

## Contexto
Os lembretes de consulta/exame pelo WhatsApp (`appointment.reminder`) já são escalonados: `enqueue_reminders()` (migration 007) envia uma vez por janela de antecedência, só para quem marcou antes de a janela abrir. As janelas vinham apenas de `tenants.settings.reminder_hours` (padrão 48h e 24h), que o app **não pode alterar** (sem UPDATE em `tenants` desde a migration 002). Não havia tela para o hospital ajustar os estágios.

## Decisão
- Regra por hospital em `staggered_reminder_rules` (uma ativa, só desativa; gatilho de imutabilidade como o lembrete do dia): `hours` = vetor de 1 a 5 horas de antecedência (cada uma de 1 a 720, sem repetir), p.ex. `[72, 24]`.
- `enqueue_reminders()` reescrita (idêntica à 007, só muda a origem das janelas): **regra ativa → `settings.reminder_hours` → 24h/48h**. Nada mais muda no envio.
- Tela em Configurações › Agenda › **Lembrete escalonado**: mostra as horas efetivas, configura (admin) e volta ao padrão (desativar). Uma regra nova substitui a anterior, que vai para o histórico.

## Segurança
`staggered_reminder_rules`: RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE) e SELECT a `ligasystem_worker` (leitura das janelas no envio); REVOKE anon/authenticated. Configurar é só admin; ler é STAFF. Inclusão e desativação auditadas.

## Alternativas
- Gravar em `tenants.settings`: recusado — `ligasystem_app` não tem UPDATE em `tenants` (migration 002), e só a plataforma muda `tenants`.
- Tabela por janela: desnecessário — um vetor de horas numa regra ativa basta e casa com o laço de `enqueue_reminders()`.
