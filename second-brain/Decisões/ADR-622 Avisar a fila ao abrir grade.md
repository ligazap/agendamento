---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, agenda]
---
# ADR-622: Avisar a fila de espera ao abrir grade

## Contexto
Ao abrir uma grade (ou dia extra), quem já estava na fila de espera por aquele médico, especialidade ou exame não era avisado: a recepção precisava cruzar a fila na mão.

## Decisão
- Ao criar a grade, `avisarFila` encontra quem aguarda (`status='aguardando'`) o procedimento (ou a especialidade, quando a fila não fixa procedimento) e o médico/equipamento, até 20 por abertura, respeitando a prioridade.
- Enfileira `waitlist.grade_opened` por paciente (LigaZap avisa) e audita `aviso_fila_grade` com o papel de quem abriu. **Não consome a fila**: o paciente segue `aguardando`, só com `notified_at`, e há guarda de 3 dias para não repetir o aviso.
- Caixa "Avisar a fila" na abertura (liga por padrão; `avisar_fila: false` pula). A resposta traz `avisados` e a tela mostra no aviso.

## Consequências
- A oferta formal de vaga (hold, posição) continua no fluxo de cancelamento (`notifyWaitlist`); aqui é só um aviso de que abriram horários.
