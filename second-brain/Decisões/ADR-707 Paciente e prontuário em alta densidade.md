---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, interface, agenda, prontuario]
---
# ADR-707: Paciente e prontuário em alta densidade

## Contexto
O prontuário era uma rolagem só, sem o paciente à vista, com alergias repetidas em três lugares. A lista de pacientes não ajudava com homônimos, a ficha cortava textos e, na agenda, conferir o paciente exigia sair da grade.

## Decisão
- **Prontuário em abas** (`public/pep.js`): faixa fixa com foto, nome social, idade completa, CPF mascarado, alergias, precauções e riscos; abas Resumo, Evoluções, Tratamento, Exames, Estadiamento, Navegação, Cuidados, Linha do tempo, Anexos e Acessos (só administrador). O que não vem no resumo é buscado quando a aba abre. Os ids `pp*` foram mantidos.
- **Resumo do paciente ao lado**: a ficha rápida (ADR-369) virou o resumo 360, aberto pela agenda, pela lista e pela busca geral. Usa a ficha, então o acesso fica registrado (ADR-692).
- **Agenda**: a legenda conta e filtra; o cartão do médico traz os próximos livres e os encaixes, retornos e prioridades; a continuação ocupa uma linha baixa; com os filtros presos, paciente, médico e dia continuam à vista.
- **Pacientes**: `GET /patients` aceita `nascimento`, sozinho ou com `busca`. A busca por prontuário continua fora desse campo (ADR-516).
- Campos novos só de leitura, sem migration: `chegadas` e `responsaveis` na ficha, `destaques` no `/schedule-day` e a identificação em `/records`.
- Registro que só tem o dia aparece sem hora: vinha da meia-noite UTC e voltava um dia.

## Consequências
- O CPF mascarado é proteção de tela. A ficha e a busca ainda entregam o número completo à equipe pela API; só `/records` passou a mandar mascarado.
- A linha do tempo traz os 300 registros mais recentes; o filtro por tipo alcança os mais antigos.
- Rota que ler prontuário em aba nova precisa entrar em `leitura()` para o acesso ser registrado.
