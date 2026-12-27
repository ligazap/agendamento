# ADR-666 — Imagem: nota técnica do exame para o laudo

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 272

## Contexto
O técnico que faz o exame costuma ter informação que o radiologista precisa no laudo: limitação técnica (paciente não colaborou), incidência extra, contraste usado (agente e volume) ou intercorrência durante a aquisição. Hoje isso só chega por bilhete solto. Não substitui "exame interrompido" (ADR-270), que cancela/remarca.

## Decisão
- Tabela `exam_technical_notes` (tenant, exame = agendamento, paciente, `category`, `note` 3..1000, `contrast_agent`, `contrast_volume_ml`, autor, data). Categorias: limitação técnica, incidência extra, contraste, intercorrência, outro.
- `POST /exams/:id/tech-notes` (STAFF) `{ categoria, nota, contraste?, contraste_volume_ml? }`: só de exame **realizado** (senão 422 `EXAME_NAO_REALIZADO`). Registro imutável (sem rota de edição/remoção).
- `GET /exams/:id/tech-notes` (STAFF): as notas do exame, em ordem.
- UI: botão **Nota técnica** na fila de laudos; o diálogo lista as notas existentes e registra uma nova.

## Segurança
Tabela nova com RLS `tenant_isolation`, GRANT SELECT/INSERT/UPDATE a `ligasystem_app` (sem DELETE), sem anon/authenticated e sem grant ao worker. Cada registro auditado (`registro`). Nada pago (ADR-006).

## Alternativas
- Campo livre no laudo: recusado — a nota é do técnico, anterior ao laudo, e precisa de autoria e rastro próprios.
- Reusar "exame interrompido": recusado — aquele fluxo encerra o exame; a nota técnica acompanha um exame que foi concluído.
