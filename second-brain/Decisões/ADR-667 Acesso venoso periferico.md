# ADR-667 — Enfermagem: acesso venoso periférico à beira do leito

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 272

## Contexto
O acesso venoso periférico (jelco) precisa de controle: onde foi puncionado, calibre, quantas tentativas, troca programada (72–96 h) e avaliação por turno pela escala de flebite (VIP, 0 a 4) para trocar a tempo. É diferente do "acesso venoso difícil" (ADR-205), que é a avaliação prévia de dificuldade de punção.

## Decisão
- Tabela `vascular_accesses` (tenant, paciente, atendimento opcional, `site`, `gauge` 14–24, `attempts` 1–10, quem/quando puncionou, `due_at`, retirada com quem/quando/motivo/observação).
- Tabela `vascular_access_assessments` (tenant, acesso, `phlebitis_grade` 0–4 VIP, `signs text[]`, observação, quem/quando).
- `POST /vascular-access` (STAFF): punção por prontuário ou atendimento; `due_at = agora + horas_troca` (96 por padrão).
- `POST /vascular-access/:id/assess` (STAFF): avaliação VIP com os sinais; bloqueada se já retirado (409 `ACESSO_RETIRADO`).
- `POST /vascular-access/:id/remove` (STAFF): retirada com motivo (programada, flebite, infiltração, obstrução, tração, suspeita de infecção, fim do tratamento, outro).
- `GET /vascular-access?situacao=abertos|vencidos|todos` e `GET /vascular-access/:id`: painel com resumo (abertos, troca vencida) e a última avaliação.
- UI: nova tela **Acesso venoso periférico** em Enfermagem — punção, avaliar (VIP), retirar e o painel por situação.

## Segurança
Duas tabelas novas com RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE), sem anon/authenticated e sem grant ao worker. Punção, avaliação e retirada auditadas. Nada pago (ADR-006).

## Alternativas
- Reusar "acesso venoso difícil" (ADR-205): recusado — aquele é um alerta prévio; este é o dispositivo em uso, com ciclo de vida e flebite.
- Troca automática no vencimento: adiado — o painel destaca as vencidas; a retirada é sempre do enfermeiro, com motivo.
