---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[Croft]]"
tags: [adr, agendamento, pacientes, interface, busca]
---
# ADR-516: Paciente por CPF ou nome em todo o sistema e filtros do Novo agendamento

## Contexto
Pedidos do Rauan, com prints:
1. tirar a tabela das agendas (Especialidade, Prestador, Serviço, Plano, Próxima vaga);
2. Encaixe e Jornada multidisciplinar com ícone;
3. paciente com resultado automático ao digitar o CPF; sem o filtro "Tipo de consulta"; médico digitado pelo nome, não escolhido numa lista;
4. "em todo o sistema, busque o paciente pelo CPF ou nome e não pelo prontuário";
5. revisar erros visuais, de texto e de estrutura.

## Decisão
- **Tabela das agendas:** sai. O resumo da busca segue, e os médicos (ou salas e equipamentos, nos exames) do dia abrem a
  agenda. O card leva a chave da agenda (`nvAgendaDoCard`), então salas e equipamentos também abrem.
- **Encaixe e Jornada:** botões em pílula com ícone (calendário com +, etapas ligadas). O texto longo vai para a dica
  (title).
- **Paciente no Novo agendamento:**
  - CPF completo: busca na hora e escolhe sozinho quando há um só paciente.
  - Nome: a partir de 3 letras, depois de 450 ms sem digitar; mostra a lista e não escolhe sozinho.
  - Respostas fora de ordem são descartadas. Enter continua funcionando.
- **Tipo de consulta:** escondido na consulta (`procVer: false`). A busca traz a consulta comum do médico, e o serviço aparece
  no card e na grade. Exame, cirurgia e medicação mantêm o campo (Exame, Cirurgia, Medicação / infusão).
- **Médico:**
  - É um campo de texto com sugestões (datalist), sem acento e sem diferença de maiúscula.
  - Nome igual: escolhe. Ao sair do campo ou com Enter, um único nome que contenha o texto também escolhe.
  - Com mais de um nome ou nenhum, há um aviso. Vazio vale todos.
  - A lista original fica escondida e guarda o id, então o resto da tela não mudou.
- **Todo o sistema (`public/pacbusca.js`):**
  - **Campos de busca:** os que pediam o prontuário (texto de ajuda "Prontuário…", name="prontuario" ou rótulo
    "Prontuário", inclusive nos diálogos) aceitam CPF ou nome e mostram a lista dos pacientes (`GET /patients`). Ao escolher,
    o campo recebe o prontuário que a tela já espera, com "✓ Nome" abaixo; onde o Enter buscava, a busca segue.
  - **Lista:** setas e Enter escolhem, Esc fecha. CPF completo com um paciente escolhe sozinho. Dentro de um diálogo, a
    lista vai para a camada de cima.
  - **Códigos:** protocolos e códigos (ONC-…, REC-…) passam direto.
  - **Filtros de lista:** só trocam o texto de ajuda.
- **Servidor:**
  - `searchPatients` não procura mais pelo prontuário: CPF completo (hash), telefone, parte do CPF (só dígitos) ou parte
    do nome.
  - Os filtros de pertences e da consulta de resultado trocam o prontuário pelo CPF.
- **Revisão:**
  - Os avisos de valor saem no formato brasileiro (R$ 30,00, não R$ 30.00).
  - O dia da semana fica "Quinta-feira", não "Quinta-Feira".
  - O texto de ajuda do paciente não aparece mais cortado.
  - A lista de pacientes ficou mais larga.

## Correção (28/12/2026)
Os diálogos que recebiam o prontuário do seletor o procuravam em `GET /patients?busca=`, que não aceita mais prontuário, e respondiam
"Paciente não encontrado". Agora usam `GET /patients?prontuario=` (exato). O teste de tela 12 cobre pela prescrição de horário.

## Consequências
- O prontuário continua sendo o identificador interno das telas: nenhuma rota mudou. O que muda é como a equipe encontra o
  paciente.
- Testes:
  - e2e: o prontuário não acha o paciente; parte do CPF, o nome e o CPF completo acham; filtros de lista por CPF.
  - Playwright:
    - Novo agendamento: CPF sem Enter, lista pelo nome, médico digitado, consulta sem "Tipo de consulta", exame com o campo;
    - ícones de Encaixe e Jornada;
    - seletor no Controle da dor (lista, setas, Enter, nome abaixo);
    - nenhum texto de ajuda com "prontuário" nas telas.
- Prints 13 a 15 em `docs/prints/agenda-unificada/`.
