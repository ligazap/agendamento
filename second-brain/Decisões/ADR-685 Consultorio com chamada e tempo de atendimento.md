---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, consultorio, fila, interface]
---
# ADR-685: Consultório com chamada e tempo de atendimento

## Contexto
No Croft, chamar o paciente exigia sair do Consultório Médico e ir à Fila de Espera. O Conceive reúne na mesma área a fila, os contadores, a chamada, o tempo de atendimento e os finalizados.

## Decisão
- A fila do consultório inclui quem espera a sala, com os minutos de espera e o botão Chamar. Quem ainda está no guichê não aparece.
- Filtro por sala, contadores (em espera, chamados, em atendimento, atendidos hoje) e a lista dos finalizados do dia.
- Tempo de atendimento na ficha, contado do início gravado no servidor: recarregar a tela não zera.

## Consequências
- Sem migration nem rota nova: usa as rotas da fila (ADR-660).
