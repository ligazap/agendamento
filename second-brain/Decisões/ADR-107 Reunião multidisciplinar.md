---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, prontuario, qualidade, habilitacao]
---
# ADR-107: Reunião multidisciplinar

## Contexto
Na oncologia, a conduta dos casos novos e dos complexos é decidida em reunião multidisciplinar (tumor board): oncologia clínica, cirurgia, radioterapia, patologia e radiologia discutem o caso e definem o tratamento. É prática exigida na habilitação em alta complexidade (UNACON/CACON) e recomendada pelas diretrizes. Hoje a reunião acontece fora do sistema: a pauta corre por mensagem, a decisão fica numa ata de papel e ninguém acompanha se a conduta foi executada. A agenda multidisciplinar (ADR-060) junta etapas de atendimento do paciente, não a discussão do caso pela equipe.

## Decisão
- **Reunião:** título (ex.: "Tumores de mama"), data e hora, código RMD-AAAA-NNNN. Situações: agendada, em andamento, realizada, cancelada.
- **Pauta:** cada caso tem o paciente (pelo prontuário), quem apresenta, a pergunta à reunião, o resumo (história, exames, estadiamento) e o CID opcional. Um caso em pauta por paciente, em qualquer reunião.
- **Abrir a reunião** congela os participantes: ao menos 3 profissionais ativos, com 2 médicos de especialidades diferentes (quórum mínimo; o hospital pode chamar mais).
- **Conduta**, com a reunião aberta: cirurgia, quimioterapia, radioterapia, quimiorradioterapia, hormonioterapia, terapia-alvo ou imunoterapia, seguimento, cuidados paliativos, mais exames ou outra, com o detalhe; consenso ou, sem consenso, a divergência registrada. Ou o caso é adiado com motivo (ex.: aguardando o anatomopatológico).
- **Encerrar** adia os casos não discutidos; **cancelar** (só a agendada) adia a pauta com o motivo. O caso adiado pode entrar em outra reunião.
- **Execução:** a conduta decidida fica "a executar" até alguém da equipe registrar o que foi feito (ex.: cirurgia agendada); depois de 14 dias, aparece atrasada.
- **Ata** para imprimir (participantes com especialidade e conselho, casos, condutas, divergências e adiados), documento interno.
- **Prontuário:** a conduta entra na linha do tempo, com a situação da execução.
- **Imutável:** reunião encerrada ou cancelada não muda; caso decidido ou adiado não muda, só recebe a execução uma vez; os participantes não mudam depois de abrir (gatilhos).
- **Permissões:** recepção (secretaria da reunião) e admin organizam e registram; a equipe toda vê e registra a execução.

## Alternativas consideradas
- **Médico registrar a conduta com login próprio:** o sistema ainda não tem papel de médico; a secretaria transcreve a decisão na reunião, como já acontece no relatório médico.
- **Ata com assinatura eletrônica dos participantes:** fica para depois; a ata congelada com os participantes e a auditoria já servem de registro.
- **Mostrar a conduta no portal:** a decisão é conversada pelo médico com o paciente; o portal não mostra.

## Consequências
- **Migration 095:** `tumor_boards` e `tumor_board_cases` (RLS; o app lê, insere e atualiza, sem apagar; gatilhos; um caso em pauta por paciente; índice das condutas a executar).
- **API:** `GET/POST /api/v1/tumor-boards`, `GET /tumor-boards/pending`, `GET /tumor-boards/:id`, `GET /tumor-boards/:id/minutes` (ata), `POST /tumor-boards/:id/cases|start|close|cancel`, `POST /tumor-board-cases/:id/decision|postpone|implementation`.
- **Aba "Reunião multidisciplinar"** (prefixo `rd`) e o tipo `reuniao_multidisciplinar` na linha do tempo do prontuário.
- **e2e 98zz:** permissões e validação; pauta (um caso por paciente); quórum; participantes congelados; conduta com e sem consenso; encerrar e cancelar; gatilhos; execução e atraso; ata; prontuário; auditoria e RLS.
- **Pendências:** definir as reuniões fixas (por tipo de tumor) e quem secretaria; avaliar o tempo do diagnóstico ao tratamento (Lei dos 60 dias) a partir destas decisões.
