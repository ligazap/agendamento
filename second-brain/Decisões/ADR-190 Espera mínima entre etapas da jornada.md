---
tipo: decisao
status: aceita
data: 2026-12-14
projeto: "[[LigaSystem]]"
tags: [adr, agenda, jornada, recepcao]
---
# ADR-190: Espera mínima entre etapas da jornada

## Contexto
A jornada sequencial (ADR-060) só tinha a espera máxima entre as etapas. Para "exame de sangue e consulta com o resultado", a consulta não pode começar logo depois da coleta.

## Decisão
- **Espera mínima por etapa** (0 a 480 min; a primeira é 0). A etapa k começa entre a espera mínima e a mínima + a espera máxima da jornada depois do fim da etapa k-1.
- Vale na busca das combinações e é revalidada no agendamento (`JORNADA_HORARIOS_INCOMPATIVEIS`).
- Só na jornada sequencial. O administrador define no cadastro ou altera depois ("Esperas").

## Consequências
- **Migration 175:** coluna `care_pathway_steps.min_wait_minutes` com CHECK e `GRANT UPDATE` só nessa coluna.
- **API:** `esperas_min` em `POST /api/v1/pathways`; `PATCH /pathways/:id` aceita `esperas_min` (auditoria `care_pathway:esperas`); `espera_min_min` em cada etapa.
