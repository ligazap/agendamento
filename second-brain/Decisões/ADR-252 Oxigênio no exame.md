---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, oxigenio, seguranca]
---
# ADR-252: Oxigênio no exame

## Contexto
Paciente em oxigenoterapia chegava a salas sem ponto de oxigênio e dependia do cilindro durante todo o exame. Nada na agenda dizia quem usa oxigênio nem quais salas têm o ponto.

## Decisão
- **Cadastro do paciente (equipe):** fluxo (0,5 a 15 L/min) e dispositivo (cateter, máscara, concentrador); um ativo por paciente; só desativado (para mudar o fluxo, desmarca e marca de novo).
- **Sala (admin):** marca se tem ponto de oxigênio; auditado.
- **Regra:** vale quando ao menos uma sala tem ponto. Paciente em oxigênio em sala sem ponto: 422 `OXIGENIO_SEM_PONTO`; a busca não oferece esses horários (filtro único da busca).
- **Aviso na marcação:** fluxo e dispositivo, para separar o cilindro de transporte.
- **Painel do dia:** exames de pacientes em oxigênio e se a sala tem ponto.

## Consequências
- **Migration 208:** `rooms.oxygen_point`, `patient_oxygen`.
- **API:** `GET/POST /api/v1/oxygen-patients` (+`/:id/deactivate`), `PUT /api/v1/oxygen-rooms/:id`, `GET /api/v1/oxygen?data=`.
- **Aba "Oxigênio no exame"** (Preparo e confirmação).
- e2e 98zzzzzzzzzh.
