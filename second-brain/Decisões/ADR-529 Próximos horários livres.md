---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, agendamento]
---
# ADR-529: Próximos horários livres

## Contexto
Na busca do Novo agendamento a recepção escolhia o médico, depois o dia e só então o horário, mesmo quando o paciente só queria
"o primeiro que tiver".

## Decisão
- **Faixa "Próximos horários livres"** acima dos médicos do dia: os 5 primeiros horários da busca, de qualquer agenda do filtro.
  - Cada um mostra dia, hora e médico, um por hora e médico.
  - Ficam de fora os já passados e os sem cobertura.
- **Um clique abre a confirmação** (ADR-530).

## Consequências
- Usa o resultado da busca que já existe (`/availability`): nenhuma chamada a mais.
