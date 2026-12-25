---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-560: Senha impressa

## Contexto
O paciente sem celular pede a senha em papel; a reimpressão não era registrada.

## Decisão
- `GET /queue/tickets/:id/impressao`: ticket de 80 mm (senha, prioridade, sala, horário, chegada). Cada impressão soma em `printed_count` e é auditada (`senha_impressa`, com a via); da segunda em diante sai "2ª via".
- A fila ganha o botão Imprimir / 2ª via; ao registrar a chegada, a recepção pode imprimir na hora.

## Consequências
- Sem dado clínico no papel.
