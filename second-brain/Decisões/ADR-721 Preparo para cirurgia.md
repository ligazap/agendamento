---
tipo: decisao
status: aceita
data: 2026-12-30
projeto: "[[Croft]]"
tags: [adr, atendimento]
---

# ADR-721: Preparo para cirurgia

## Contexto

A fila cirúrgica cobra quatro pendências só antes de marcar. A anestesia e a cirurgia segura olham o dia. Entre a marcação e a véspera, ninguém via o que faltava.

## Decisão

- Um painel por cirurgia marcada, com dez itens: exames, risco cirúrgico, avaliação do anestesista, autorização, consentimento, remédios, orientação, sangue, leito e prótese (só quando a cirurgia usa).
- O que o sistema já sabe entra sozinho: a avaliação da ADR-677, a situação da conta, o pedido de sangue, o leito reservado e as pendências da fila (ADR-145). O resto a equipe marca, com data e autor. Vale a última marcação.
- Exames, risco e avaliação vencem: 90 dias até o dia da cirurgia. A senha do convênio também precisa valer nesse dia.
- Remédios: suspender, com quantos dias antes, manter ou ajustar, sempre com o médico que decidiu. O sistema calcula a última dose e pede a confirmação do paciente nessa data.
- Na remarcação, o preparo acompanha a cirurgia nova. A orientação e a confirmação dos remédios precisam ser refeitas, porque dependem da data.
- Folha para o paciente com a chegada, o jejum (8 h de comida e 2 h de água, como na ADR-677) e os remédios.

## Consequências

- O painel não bloqueia a cirurgia. O bloqueio continua na ficha anestésica e na cirurgia segura.
- O sistema não sugere qual remédio suspender: a decisão é do médico.
- Os prazos (5 dias, 90 dias, 2 horas) são padrões que o administrador ajusta, não norma.
- Tabelas `surgery_prep_settings`, `surgery_prep_checks` (só inserção) e `surgery_prep_meds` (a orientação não muda: retira e inclui de novo). Indicador `preparo_cirurgia` no Meu dia.
