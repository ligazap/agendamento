# ADR-670 — Radioterapia: time-out diário de posicionamento por fração

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 273

## Contexto
A radioterapia (ADR-061) cria o plano (curso) com N frações, cada uma um agendamento. Havia reposição de faltas e suspensão, mas não havia a **checagem de segurança antes de cada sessão** (time-out de posicionamento na máquina): confirmar paciente, região/lateralidade, plano e fração, imobilização, imagem de verificação (IGRT) e dose no console. O time-out cirúrgico (ADR) não cobre a radioterapia.

## Decisão
- Tabela nova `radiotherapy_timeouts`: um registro por fração (agendamento), com os seis itens booleanos, `conforme` (CHECK obriga `conforme = AND dos itens`), observação (CHECK obriga observação quando não conforme), quem e quando. Chaves compostas para `appointments(tenant_id, id)` e `radiotherapy_courses(tenant_id, id)`.
- Serviço `rtTimeout.ts`: `registrar` (upsert — pode refazer enquanto a fração não foi realizada; bloqueia depois), `verPorFracao` e `exigirAntesDaSessao`. O gate `exigirAntesDaSessao` entra em `appointments.changeStatus`: uma fração de radioterapia (agendamento com `radiotherapy_course_id`) só vira `realizado` com um time-out **conforme** (senão 422 TIMEOUT_RADIOTERAPIA_PENDENTE / NAO_CONFORME). Agendamento sem curso de radioterapia não é afetado.
- Rotas `/radiotherapy/fractions/:id/timeout` (GET/POST, STAFF). UI: o cronograma do plano ganha a coluna Time-out por fração, com o estado (conforme / não conforme / —) e o diálogo de registro.

## Segurança
Tabela com RLS e política `tenant_isolation`, `GRANT SELECT, INSERT, UPDATE` a `ligasystem_app` (sem DELETE), sem grant a anon/authenticated nem ao worker. O registro é auditado (fração, conforme, observação). O gate é uma trava de segurança do paciente, não burlável pela interface. Nada pago (ADR-006).

## Alternativas
- Bloco de segurança genérico no check-in (`em_atendimento`): recusado — o time-out de RT tem itens próprios (IGRT, dose por fração) e vale por fração, a cada dia.
- Registrar o time-out sem travar o `realizado`: recusado — sem a trava o controle vira só um formulário opcional.
- Reusar o time-out cirúrgico: recusado — fases e itens são de cirurgia, não de radioterapia.
