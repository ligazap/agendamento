# ADR-638 — Hub de dashboards analíticos por área

## Contexto
Inspirado no Conceive (dashboards por área). Os números de cada área já existem espalhados pelas telas; faltava um lugar
só que mostrasse os principais de uma vez, para a gestão.

## Decisão
- Endpoint **somente-leitura** `GET /dashboards/hub` (faturamento, admin), sem tabela nova, agregando de dados existentes:
  - **Agendamentos (hoje):** previstos, realizados, faltas, total do dia, orçamentos avulsos abertos.
  - **Assistência:** em atendimento agora, contas particulares pendentes.
  - **Exames (hoje):** agendados e realizados (agendamentos do tipo exame).
  - **Repasse médico:** total e nº de atendimentos da competência atual (honorários fechados).
- Visão de gestão: não aparece para a recepção (dados de repasse são sensíveis).

## Interface
- Nova tela **Painel por área** (Início, ao lado do Meu dia): um cartão por área com os números e um botão "Abrir" que leva
  ao detalhe (agenda, fila, repasse por eixo).

## Consequências
- Guardado no e2e (seção 98zzzzzzzzzzD): as quatro áreas presentes, contas pendentes e orçamentos avulsos abertos batem
  com o banco, números não negativos e recepção → 403.
- Não guarda dado por visita nem cache de API (os números vêm sempre do servidor, respeitando RLS do tenant).
