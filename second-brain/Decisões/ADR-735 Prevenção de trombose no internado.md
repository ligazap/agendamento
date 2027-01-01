---
tipo: decisao
status: aceita
data: 2027-01-01
projeto: "[[Croft]]"
tags: [adr, internacao, seguranca]
---

# ADR-735: Prevenção de trombose no internado

## Contexto

O sistema só avaliava o risco de trombose do paciente ambulatorial em quimioterapia (Khorana). O internado ficava sem avaliação e sem conferência da prescrição.

## Decisão

- Avaliação em até 24 horas da entrada, pela escala de Padua (clínico: alto com 4 ou mais) ou de Caprini (cirúrgico: moderado com 3 ou 4, alto com 5 ou mais). A idade é somada pelo sistema.
- O risco de sangramento entra na mesma avaliação. Plaquetas abaixo de 50 mil e INR acima de 1,5 dos últimos 7 dias entram sozinhos.
- A decisão é de um médico. O motivo é obrigatório quando há risco sem prevenção, só compressor no alto risco sem risco de sangramento, ou remédio com risco de sangramento.
- O sistema confere se há anticoagulante prescrito, em até 4 horas.
- Nova avaliação a cada 3 dias, depois de cirurgia, ou quando as plaquetas caem com o remédio decidido ou em uso.

## Consequências

- O anticoagulante é reconhecido pelo nome do remédio na prescrição. Nome comercial não é reconhecido.
- O sistema não sugere dose. Pontos e cortes precisam do aval da equipe médica do hospital.
- Tabela `vte_assessments`, só com inclusão. Indicador `trombose` no Meu dia.
