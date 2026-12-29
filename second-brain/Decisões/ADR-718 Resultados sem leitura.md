---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, seguranca-do-paciente]
---

# ADR-718: Resultados sem leitura

## Contexto

O valor crítico do laboratório já abria pendência. Os outros resultados ficavam prontos sem que o sistema soubesse se algum médico tinha visto.

## Decisão

- Entra na lista todo laudo de imagem liberado, exame de laboratório liberado e biópsia laudada, até um médico registrar que leu e a conduta.
- É do médico que pediu. No laudo, vale o pedido de exames mais recente com aquele exame; sem ele, o médico do agendamento, desde que não seja quem laudou. Sem nenhum dos dois, aparece como "sem médico". Pode ser passado a outro, com o motivo.
- Prazo de 24 horas para o urgente (achado crítico, valor crítico, malignidade ou retificação que muda a conduta) e de 7 dias para os outros. O administrador ajusta.
- Resultado liberado de novo ou laudo retificado depois da leitura volta para a lista.
- Com o login ligado a um médico (ADR-692), a leitura sai no nome dele. Sem a ligação, a equipe informa o médico.
- A chefia vê os atrasos por médico na tela e no Meu dia. Não há mensagem de WhatsApp.

## Consequências

- Os prazos são uma escolha do hospital, não uma norma.
- Resultado anterior à instalação não entra, para a lista não nascer com anos de passado.
- A leitura registra o que o médico declarou. O sistema não verifica se o laudo foi aberto.
- A comunicação do valor crítico (ADR-216) continua obrigatória e separada.
- Tabelas `result_reads` e `result_read_settings`. Indicador `resultados_ler` no Meu dia.
