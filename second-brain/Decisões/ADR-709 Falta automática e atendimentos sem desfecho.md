---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, agenda, faltas]
---
# ADR-709: Falta automática e atendimentos sem desfecho

## Contexto
- Consulta de dia passado ficava "agendada" ou "em atendimento" até alguém lembrar, e estragava a taxa de faltas, a produção e o faturamento.

## Decisão
- **Falta automática:** depois que o dia do hospital acaba, o agendado ou confirmado sem sinal de presença vira falta, com a regra de sempre (vaga, estoque, mensagem, taxa). O autor na auditoria é "Falta automática".
- **Sinal de presença:** atendimento iniciado, senha, evolução, sinais vitais, teleconsulta, medicação, sala cirúrgica, leito, radioterapia, exame, documento médico, saída ou registro em papel. Quem tem sinal nunca é marcado: vai para a lista.
- **O que é antigo:** falta de antes de a regra valer, ou de mais de 3 dias, não gera mensagem nem taxa. A mensagem só sai das 8h às 20h.
- **Quando roda:** na primeira requisição do hospital a cada 10 minutos, em segundo plano. Não depende de agendador externo nem do plano do servidor.
- **Lista:** realizado ou falta em lote (até 50), com motivo. O Meu dia mostra quantos há.
- **Correção:** a falta do sistema vira realizado em até 60 dias (consulta e exame), com a taxa pendente isenta. Cirurgia e infusão já liberaram estoque e leito: marcam de novo.
- **Configuração:** o administrador liga, desliga e escolhe se avisa. Religar vale de hoje em diante.

## Consequências
- Migration 294 (`auto_no_show_settings`, `auto_no_shows`).
- As faltas automáticas contam na política de faltas (ADR-160), como as marcadas à mão.
- `FALTA_AUTOMATICA=desligada` no ambiente para a rotina (usado nos testes).
- Correção junto: o nome do paciente ao lado do campo (ADR-708) aparecia no meio do clique e o botão "Abrir" se perdia.
