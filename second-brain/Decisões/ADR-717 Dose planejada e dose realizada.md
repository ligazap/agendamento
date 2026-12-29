---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, oncologia]
---

# ADR-717: Dose planejada e dose realizada

## Contexto

Atrasos e reduções somados mudam o tratamento sem que ninguém veja o conjunto. O sistema já tinha a dose calculada, a prescrita, a administrada e as datas, mas não a conta.

## Decisão

- **Dose:** administrada sobre planejada, por droga, e a média das drogas. Planejada é a calculada pelo protocolo, limitada ao teto do protocolo. Administração interrompida não conta. Sem registro da enfermagem, vale a prescrição validada, e a tela diz isso.
- **Tempo:** dias planejados para os ciclos feitos sobre os dias que passaram, contando um intervalo depois do último D1.
- **Intensidade relativa:** dose vezes tempo. Abaixo de 85% fica em destaque.
- Dia de infusão do ciclo que passou há mais de 3 dias sem acontecer conta como dose não dada. Atraso é a partir de 3 dias.
- Começa outro tratamento quando o número do ciclo volta atrás ou depois de 180 dias parado.
- Motivos: o que a equipe registrar; sem isso, a avaliação de toxicidade ou o adiamento no plano de ciclos.

## Consequências

- É indicador de acompanhamento, não regra clínica: tratamento paliativo reduz dose de propósito. A tela diz que a conduta é do médico.
- Protocolo sem intervalo definido mede só a dose. Com um ciclo só, o tempo ainda não pesa.
- Dose interrompida conta zero, porque o sistema não guarda quanto correu: a intensidade pode ficar menor que a real.
- Quem parou o tratamento antes do previsto não aparece como dose baixa: a conta vai até o último ciclo feito.
- Via oral fica fora. Tabela `chemo_dose_reasons`, só com inclusão; vale o último motivo.
