---
tipo: decisao
status: aceita
data: 2026-12-21
projeto: "[[LigaSystem]]"
tags: [adr, agenda, ginecologia, seguranca]
---
# ADR-266: Data da menstruação

## Contexto
Alguns procedimentos só podem ser feitos numa fase do ciclo (a histerossalpingografia, por exemplo, depois da menstruação e antes da ovulação, entre o 7º e o 12º dia). A agenda não pedia a data da última menstruação, e o exame era suspenso no dia.

## Decisão
- **Janela por procedimento (admin):** dia N a M do ciclo (DUM = dia 1); uma ativa por procedimento; só desativada.
- **DUM (equipe):** não futura, até 60 dias atrás; só inserção; vale a mais recente.
- **Na marcação** (paciente que não seja do sexo masculino): sem DUM, ou o exame a mais de 60 dias dela → 422 `DUM_NAO_INFORMADA`; fora da janela → 409 `FORA_DA_JANELA_MENSTRUAL` com as datas da janela. A busca só oferece os dias da janela (filtro único da busca). Aviso com o dia do ciclo.
- **Painel:** exames com janela nos próximos 30 dias, o dia do ciclo e a situação (na janela, fora, sem DUM).

## Consequências
- **Migration 211:** `menstrual_window_rules` e `patient_menstrual_dates`.
- **API:** `GET/POST /api/v1/menstrual-window-rules` (+`/:id/deactivate`), `POST /api/v1/menstrual-dates`, `GET /api/v1/menstrual-windows`.
- **Aba "Data da menstruação"** (Preparo e confirmação).
- e2e 98zzzzzzzzzv.
