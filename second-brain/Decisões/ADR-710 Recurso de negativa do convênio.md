---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, faturamento, convenio]
---
# ADR-710: Recurso de negativa do convênio

## Contexto
- A autorização prévia registrava a negativa e parava ali. O recurso de glosa trata de cobrança já feita, é outra coisa.

## Decisão
- A negativa de agendamento ativo aparece em "Negativas sem recurso". O recurso tem motivo, instância (reanálise, ouvidoria, junta médica, ANS, judicial), prazo, dia em que o tratamento precisa da resposta, responsável, documentos, relatório médico e texto.
- **Um aberto por agendamento.** Não aceito, dá para recorrer de novo, com o anterior ligado.
- **Risco:** prazo vencido; resposta prevista depois do tratamento; tratamento em até 7 dias; no prazo.
- **Enviado, o conteúdo não muda** (gatilho no banco). O Croft não envia à operadora: a equipe envia e registra o protocolo.
- **Aceito:** a senha vai para o financeiro pelo fluxo de autorização de sempre. Só faturamento e administração registram a resposta.
- Os prazos sugeridos (7 dias para enviar, 10 para a resposta) são do Croft e ajustáveis. O sistema não afirma prazo legal.

## Consequências
- Migration 295 (`authorization_appeals`, `authorization_appeal_events`).
