---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, agendamento, pacientes]
---
# ADR-532: Indicadores do paciente

## Contexto
A recepção não via, ao agendar, que o paciente falta muito, nem quando foi o último atendimento.

## Decisão
- **`GET /patients/:id/indicadores`** (equipe) devolve:
  - contagens: realizados, faltas, cancelados;
  - taxa de faltas: faltas ÷ (realizados + faltas);
  - o último atendimento realizado e o próximo agendado.
- **"Falta muito":** ao menos 3 faltas e taxa de 30% ou mais.
- **Onde aparece:**
  - na ficha (ADR-528) e no histórico (ADR-531);
  - no Novo agendamento, ao escolher o paciente: aviso vermelho "Falta muito";
  - no resumo da confirmação (ADR-530).
- **Não bloqueia:** a política de faltas (ADR-167) continua sendo a regra de bloqueio.

## Consequências
- A recepção confirma a presença de quem falta muito perto da data, sem regra nova no banco.
