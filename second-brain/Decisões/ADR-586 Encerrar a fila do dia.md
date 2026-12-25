---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-586: Encerrar a fila do dia

## Contexto
As senhas que sobravam no fim do dia ficavam "aguardando" para sempre e sujavam a fila e os relatórios.

## Decisão
- `GET /queue/day-close?dia=` (equipe): as senhas em aberto ou, depois, as encerradas.
- `POST /queue/day-close {dia?, motivo}` (recepção e admin): hoje ou dia passado (futuro → 422); as senhas aguardando, chamadas ou ausentes viram canceladas com "Fila encerrada: motivo" e a marca `day_closed`; quem está em atendimento não muda.
- Uma vez por dia (409); o dia encerrado não aceita senha nova (409 FILA_ENCERRADA), com a mesma trava da emissão.

## Consequências
- Tabela `queue_day_closures` com os totais por situação.
- Não dá para desfazer.
