---
tipo: decisao
status: aceita
data: 2026-12-30
projeto: "[[Croft]]"
tags: [adr, assistencial, oncologia]
---

# ADR-725: Reabilitação

## Contexto

O linfedema já podia ser encaminhado à fisioterapia (ADR-128), mas o encaminhamento parava ali. Fisioterapia, fonoaudiologia e terapia ocupacional não tinham plano, sessão nem medida de resultado.

## Decisão

- O plano começa com a avaliação e de 1 a 5 atividades que o paciente quer recuperar, com nota de 0 a 10 hoje e a meta. É a escala funcional específica do paciente; ganho médio de 2 pontos ou mais conta como melhora importante.
- Sessão com a dor antes e depois; falta também se registra. A sessão não muda: a errada é anulada com o motivo.
- Avisos: duas faltas seguidas, 14 dias sem sessão, reavaliação vencida e sessões previstas cumpridas.
- O caso de linfedema encaminhado entra na fila e sai quando o plano de fisioterapia é aberto.
- Um plano ativo por área e paciente. O resumo e os cuidados aparecem no prontuário eletrônico, em Cuidados.

## Consequências

- O horário das sessões continua na Agenda; as sessões autorizadas pelo convênio, no saldo de sessões.
- O faturamento não vê a tela.
