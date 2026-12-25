---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, agendamento, pacientes]
---
# ADR-531: Histórico do paciente com filtros, linha do tempo e impressão

## Contexto
O histórico de agendamentos (ADR-223) filtrava por coluna, mas não por período, e só tinha a tabela.

## Decisão
- **API:** `GET /patients/:id/appointments` aceita `de`, `ate` (pelo dia do agendamento), `status` e `profissional_id`.
  - Devolve também os profissionais que já atenderam o paciente e os indicadores (ADR-532).
- **Tela:**
  - período De/Até e "Limpar filtros";
  - "Tabela" ou "Linha do tempo" (por mês, com a cor da situação);
  - "Imprimir / PDF": a impressão esconde filtros e botões.
- **Indicadores** no topo do histórico.

## Consequências
- Sem tabela nova; os filtros antigos por coluna continuam.
