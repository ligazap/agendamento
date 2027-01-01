---
tipo: decisao
status: aceita
data: 2027-01-01
projeto: "[[Croft]]"
tags: [adr, internacao, equipe]
---

# ADR-734: Visita diária à beira do leito

## Contexto

O que importa na visita ao internado estava espalhado: sinais vitais, balanço, sondas, antibiótico, exames, riscos e plano de alta, cada um na sua tela. As metas combinadas não ficavam registradas.

## Decisão

- Uma tela com cada internado e o que precisa de atenção, lido das telas que já existem. A pendência é resolvida na tela de origem.
- Uma visita por paciente e dia: quem participou, resumo, alta prevista e metas com o responsável. O que o sistema apontava na hora fica gravado junto.
- A meta aberta continua na visita seguinte até ser cumprida ou fechada com o motivo.
- Indicador: metas cumpridas em 30 dias.
- Os limites são os das telas de origem. O único novo é perguntar se o PICC ainda é necessário depois de 7 dias.

## Consequências

- A falta de avaliação de queda e de pele só é apontada onde o hospital usou essas escalas nos últimos 90 dias.
- Tabelas `daily_rounds` (só inclusão) e `daily_round_goals` (só completa). Indicador `visita_diaria` no Meu dia e cartão no prontuário.
