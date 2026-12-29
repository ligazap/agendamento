---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, cirurgia, prontuario, seguranca-do-paciente]
---
# ADR-706: Descrição cirúrgica e implantes

## Contexto
O centro cirúrgico registrava mapa, checklist e anestesia, mas não o relato do cirurgião nem qual implante ficou em qual paciente. Num recolhimento de lote, a busca seria no papel.

## Decisão
- Descrição por cirurgia, com modelos por procedimento, código `CIR-AAAA-NNNNNN`, texto congelado (hash e gatilho) e conferência em `/verificar` sem dado clínico. Tabelas `surgical_note_templates`, `surgical_notes` e `surgical_implants` (migration 293).
- Uma descrição válida por cirurgia. Para corrigir, cancela com motivo e emite outra, que já abre preenchida.
- Implante exige lote ou número de série. Série não repete em outro paciente. Vencido só com ciência, e fica escrito no texto. Cirurgia marcada com OPME exige o implante ou a declaração de que não houve.
- A baixa no estoque é opcional e não se repete na reemissão.
- Busca de recolhimento por lote, série, registro na Anvisa, nome ou fabricante, com telefone e planilha; cada busca entra na auditoria. Implante de descrição cancelada continua na busca até a nova ser emitida.

## Consequências
- O registro na Anvisa é digitado: não há consulta à base oficial.
- Cirurgias antigas só entram na busca se alguém fizer a descrição.
