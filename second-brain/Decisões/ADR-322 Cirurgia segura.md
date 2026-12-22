---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, centro-cirurgico, seguranca-do-paciente]
---
# ADR-322: Cirurgia segura

## Contexto
O checklist de cirurgia segura da OMS reduz complicações e mortes; ele só funciona feito na ordem, com todos os itens, em cada cirurgia do mapa.

## Decisão
- **Três fases por cirurgia do mapa:**
  - antes da indução: identidade, sítio, anestesia, oxímetro, alergias, via aérea, sangramento;
  - antes da incisão: equipe, confirmação em voz alta, antibiótico, eventos críticos, imagens;
  - antes da saída: procedimento, contagem, amostras, equipamentos, recuperação.
- **Regras:**
  - fora de ordem → 422 FASE_ANTERIOR_PENDENTE;
  - itens faltando → 422 ITENS_PENDENTES com a lista;
  - cada fase uma vez (409); cirurgia suspensa → 422; só inserção.
- **Painel do dia:** fases feitas e a próxima de cada cirurgia.

## Consequências
- **Migration 225:** `safe_surgery_checks` (única por cirurgia e fase).
- **API:** `GET /api/v1/safe-surgery`, `POST /api/v1/surgeries/:id/safe-surgery`.
- **Aba "Cirurgia segura"** (Assistencial). e2e 98zzzzzzzzzzzz.
