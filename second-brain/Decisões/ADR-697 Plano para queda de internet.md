---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, agenda, contingencia]
---
# ADR-697: Plano para queda de internet

## Contexto
Sem internet, a recepção ficava sem a agenda, os telefones e as alergias, e depois lançava paciente por paciente.

## Decisão
- Pacote do dia (hoje até 7 dias à frente): uma página que abre sem internet e imprime. Traz a agenda por profissional com contato, alergias e alertas, os internados com leito, os ramais, fichas em branco e a lista de atendidos sem agendamento. Fica registrado quem gerou.
- Lançar depois (até 15 dias): atendido ou faltou, com hora e observação, em lote. Cada item passa pela mesma regra da ação individual (`changeStatus`) e uma falha não derruba os outros.
- Atendido sem agendamento vira anotação pendente até alguém dizer onde registrou.
- Meu dia cobra o pacote de hoje só do hospital que já usou o pacote nos últimos 15 dias.

## Alternativas descartadas
- **Sistema funcionando sem internet, com sincronização**: conflito de horários e dados de pacientes gravados no navegador de computadores compartilhados.
- **Digitar a evolução por outra pessoa**: quem atendeu escreve e assina a sua; a folha de papel vai para os documentos digitalizados.

## Consequências
- Migration 286. O pacote tem dados de pacientes: a capa pede para guardar em lugar fechado e destruir depois.
