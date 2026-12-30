---
tipo: decisao
status: aceita
data: 2026-12-30
projeto: "[[Croft]]"
tags: [adr, enfermagem, internacao]
---

# ADR-726: Dimensionamento da enfermagem

## Contexto

O hospital tem a escala de plantão (ADR-088) e o mapa de leitos, mas nada dizia se a equipe escalada basta para os pacientes internados.

## Decisão

- O enfermeiro classifica cada internado uma vez por dia pela escala de Fugulin: nove áreas, de 1 a 4 pontos. Até 14, mínimo; até 20, intermediário; até 26, alta dependência; até 31, semi-intensivo; acima, intensivo.
- Horas por paciente em 24 h (4, 6, 10, 10 e 18) e parte de enfermeiros (33, 33, 36, 42 e 52%) seguem o Parecer Normativo Cofen 1/2024, que substituiu a Resolução 543/2017. O administrador pode ajustar.
- Com cuidados diferentes na unidade, vale a parte de enfermeiros da categoria com mais horas. Há sempre ao menos 1 enfermeiro. Menor de 6 anos conta, no mínimo, como intermediário.
- Cada unidade de leito é ligada a um setor da escala. O sistema compara a necessidade com as próximas 24 horas, turno a turno. Enfermeiro a mais cobre técnico; o contrário não.
- A classificação de ontem ainda vale hoje, com aviso. A mais antiga não conta.
- O histórico estima o quadro: média de horas × 7 ÷ jornada semanal, mais a cobertura de férias e faltas (15% de partida).

## Consequências

- As horas são divididas por igual entre os turnos; o hospital que concentra o cuidado de dia precisa considerar isso.
- Não vale para pronto-socorro, ambulatório e centro cirúrgico. A unidade com mãe e bebê precisa ser classificada, no mínimo, como intermediária pelo enfermeiro.
- É apoio: a responsável técnica define a equipe.
- Fontes: Parecer Normativo Cofen 1/2024 (cofen.gov.br) e escala de Fugulin, na publicação do HCRP-USP.
