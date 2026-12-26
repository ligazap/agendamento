---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, agenda, interface]
---
# ADR-626: Otimização do novo agendamento

## Contexto
A tela "Novo agendamento" tinha atritos: um seletor "Dia" solto acima dos cards, a agenda do médico abrindo sozinha (ruim quando há muitos médicos na especialidade), o calendário só pintava as vagas depois de escolher um médico, e os mesmos campos e atalhos para todos os tipos (consulta, exame, cirurgia, medicação).

## Decisão (só interface, sem mudança de API)
- **Busca automática:** ao escolher a especialidade — ou digitar o médico, o exame ou o protocolo — a busca roda sozinha, em qualquer tipo. O calendário pinta **todos os dias com vaga** do resultado, não só os de uma agenda.
- **Fluxo em dois passos:** clicar num dia mostra só a lista de médicos do dia; a grade de um médico abre apenas ao clicar nele (nada abre sozinho). Mantido o bloco "Próximos horários livres" (ADR-529), único para a busca.
- **Removido** o seletor "Dia" acima dos cards e o texto "Médicos que atendem no dia".
- **Por tipo:** rótulos e obrigatoriedade adaptados (`NV_TIPO`); "Chegou sem agendamento" e "Jornada multidisciplinar" só aparecem na consulta; Encaixe e "Aceita particular" seguem em todos.
- **Ações do paciente** (ficha, histórico, trocar) viraram botões de ícone, agrupados à direita do bloco do paciente, com `aria-label`.

## Consequências
- Menos cliques no caso comum (especialidade → já vê os dias e a lista).
- SW: cache `croft-interface-v42`. Novidade para a equipe.
