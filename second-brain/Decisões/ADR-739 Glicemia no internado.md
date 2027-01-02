---
tipo: decisao
status: aceita
data: 2027-01-02
projeto: "[[Croft]]"
tags: [adr, internacao, seguranca]
---

# ADR-739: Glicemia no internado

## Contexto

A glicemia só era registrada na nutrição parenteral. No internado não havia esquema de insulina, dose conferida nem controle depois da hipoglicemia.

## Decisão

- O médico prescreve a insulina, o intervalo (4, 6, 8 ou 12 horas) e as faixas com as unidades. A primeira faixa começa em 100 mg/dL ou mais, e a dose não diminui na faixa maior. O sistema não sugere faixas.
- Na medida de horário, o sistema lê a dose da faixa. Dose diferente, fora do horário ou menos de 4 horas depois da última exige o motivo. Insulina sempre tem um segundo conferente.
- Abaixo de 70 mg/dL: não aceita insulina, pede a conduta e nova medida em 15 minutos, até passar de 70. Abaixo de 54 é grave.
- Para o médico rever: acima de 300, duas medidas acima de 180 em 24 horas sem esquema ou apesar dele, e hipoglicemia com esquema.
- Medida atrasada: 1 hora depois do intervalo do esquema.
- Indicadores de 30 dias: medidas entre 70 e 180, hipoglicemias e nova medida no prazo (até 20 minutos depois da conduta).

## Consequências

- Os limites e os prazos são fixos e precisam do aval da equipe médica antes do uso.
- O sistema não cobre bomba de insulina, insulina basal nem cetoacidose. Elas seguem na prescrição.
- A situação entra na visita diária e no cartão do prontuário. Tabelas `insulin_schemes` e `inpatient_glucose` (só completam). Indicador `glicemia` no Meu dia.
