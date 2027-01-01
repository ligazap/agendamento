---
tipo: decisao
status: aceita
data: 2027-01-01
projeto: "[[Croft]]"
tags: [adr, internacao, seguranca]
---

# ADR-736: Sepse no internado

## Contexto

O alerta de sepse existia só no pronto-atendimento. No internado, a piora dos sinais vitais (NEWS2) não levava a um protocolo nem media o tempo até o antibiótico.

## Decisão

- Alerta: último NEWS2 das 24 horas com risco médio ou alto, ou febre (38 °C) com neutrófilos abaixo de 1.000. Prazo para avaliar: 15 minutos no risco alto e 60 nos demais.
- A equipe abre o protocolo ou afasta a suspeita com o motivo. Afastada, volta depois de 12 horas ou antes, se o NEWS2 subir.
- A hora zero é a dos sinais. Em 1 hora: lactato, hemocultura e antibiótico. Volume de 30 mL/kg em 3 horas com hipotensão ou lactato de 4 ou mais. Novo lactato em 4 horas quando o primeiro passa de 2.
- A hemocultura registrada aqui entra na lista de hemoculturas. Coleta feita até 6 horas antes da hora zero é aproveitada.
- Encerrar exige um médico, que confirma ou descarta a sepse. Na confirmada, cada etapa foi feita ou tem o motivo, exceto no óbito.
- Indicadores de 90 dias, só nas confirmadas: primeira hora completa, mediana até o antibiótico e óbito.

## Consequências

- O alerta depende de a enfermagem registrar os sinais vitais. Ele pede avaliação e não faz diagnóstico.
- Critérios e prazos precisam do aval da equipe médica do hospital.
- Tabelas `sepsis_cases` (só completa) e `sepsis_steps` (só inclusão; vale o último registro). Indicador `sepse` no Meu dia.
