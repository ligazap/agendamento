---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, oncologia]
---

# ADR-712: Curvas de sobrevida

## Contexto

O registro hospitalar de câncer (ADR-108) guarda o diagnóstico, o estádio e o primeiro tratamento, mas nada sobre o que aconteceu depois. Sem o seguimento, o hospital não sabe responder quantos pacientes de um tumor estão vivos em dois ou cinco anos, nem quem sumiu.

## Decisão

- Curvas de Kaplan-Meier calculadas no servidor (`src/services/sobrevida.ts`), por estádio (I a IV), por tumor (os quatro com mais casos) ou sem comparar, com filtro de tumor, estádio e ano do diagnóstico.
- O tempo vai do diagnóstico ao óbito ou ao último contato. O óbito vem só do registro de óbito do paciente (ADR-172): não há segundo lugar para digitá-lo. O último contato é o mais recente entre o atendimento realizado, o primeiro tratamento e o contato anotado na tabela nova `cancer_follow_ups`.
- Sobrevida global: qualquer causa de morte conta. Ficam fora o tumor in situ, o diagnóstico por autópsia e as datas incoerentes, com a contagem à vista.
- Intervalo de 95% pela transformação log-log. A tela mostra quantos estão em risco, marca grupos com menos de 20 casos e avisa quando menos de 80% dos vivos têm contato no último ano.
- Lista de quem está vivo e sem contato há mais de 12 meses. "Não localizado" conta como tentativa, não como contato. O contato não muda; engano é anulado, com motivo.

## Consequências

- A conta foi conferida com o exemplo publicado da 6-mercaptopurina (Freireich, 1963), dentro do e2e.
- Não há teste estatístico entre grupos nem sobrevida por causa específica: a comparação é descritiva.
- Um paciente com dois tumores entra uma vez por ficha.
- As cores das séries (`--serie-1` a `--serie-4`) ficam em `visual.css`, validadas para daltonismo nos dois temas; cada curva tem rótulo e há tabela de valores.
