---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, farmacia, seguranca-do-paciente, oncologia, portal]
---
# ADR-110: Conciliação medicamentosa

## Contexto
Nas transições do cuidado (admissão, início da quimioterapia, pronto atendimento, alta), boa parte dos erros de medicação vem de remédios de casa omitidos, duplicados ou que interagem com o tratamento. A conciliação medicamentosa é uma meta de segurança do paciente (OMS, *High 5s*) e cabe ao farmacêutico. O sistema tinha a prescrição de quimio, as alergias e o questionário pré-consulta (com os remédios relatados), mas não tinha a lista de casa conferida, com a decisão sobre cada item e a intervenção junto ao médico.

## Decisão
- **Conciliação** por paciente e transição (admissão, início da quimio, pronto atendimento, alta, consulta), com as fontes da lista (paciente, cuidador, receitas, embalagens, prontuário, outro serviço), o farmacêutico responsável (precisa ser farmacêutico ativo) e o atendimento, se houver. Uma em andamento por paciente; prazo de 24 h.
- **Itens (remédios de casa):** nome e concentração, dose, via, frequência, indicação e última dose.
  - **Decisão:** manter, suspender, suspender temporariamente, ajustar ou substituir; as três últimas pedem justificativa.
  - **Discrepância:** omissão, dose, frequência, via, duplicidade, interação, alergia ou outra, intencional (documentada) ou não. Não intencional exige a intervenção farmacêutica.
  - **Intervenção:** fica pendente até o médico (precisa ser médico ativo) aceitar ou recusar; a recusa pede nota.
  - **Alertas:** remédio que casa com alergia registrada e o mesmo remédio em dois itens. O contexto mostra se o paciente está em quimioterapia e as drogas do protocolo.
  - Item lançado por engano é removido com motivo (fica no histórico, sem contar).
- **Concluir** exige decisão em todos os itens e nenhuma intervenção pendente; sem itens, só como "não usa medicamentos". Concluída ou cancelada, não muda (gatilho no banco).
- **Indicadores de 30 dias:** concluídas, % concluídas em 24 h, % com discrepância não intencional e % de intervenções aceitas.
- **Portal:** "Seus remédios" mostra a última conciliação concluída: o que continuar usando (com a substituição, quando houver) e o que não usar até a equipe liberar.
- **Permissões:** farmácia e admin conduzem; a resposta do médico é registrada por farmácia, recepção ou admin; a equipe toda vê.

## Alternativas consideradas
- **Importar os remédios do questionário pré-consulta:** útil, mas o texto livre do paciente precisa de conferência; a farmácia transcreve e pode copiar dali. Fica para depois.
- **Base de interações medicamentosas:** as bases completas são pagas (ADR-006); a interação é registrada pelo farmacêutico como discrepância.
- **Conciliação como prescrição:** a decisão orienta o médico, que prescreve nos módulos próprios; o sistema não gera prescrição.

## Consequências
- **Migration 098:** `med_reconciliations` (uma em andamento por paciente; fechada não muda) e `med_reconciliation_items` (regras de discrepância, intervenção e resposta em CHECKs; gatilho impede incluir ou mudar itens de conciliação fechada). RLS e política nas duas.
- **API:** `GET/POST /api/v1/med-reconciliations`, `GET /med-reconciliations/:id`, `POST /med-reconciliations/:id/items`, `/conclude`, `/cancel`; `PATCH /med-reconciliation-items/:id`, `POST /med-reconciliation-items/:id/remove`, `/response`.
- **Aba "Conciliação medicamentosa"** (prefixo `mr`) com fila, indicadores e o detalhe com os itens; seção "Seus remédios" no portal.
- **e2e 98zzc:** permissões; farmacêutico e médico válidos; uma em andamento; regras de justificativa, intenção e intervenção; alertas de alergia e duplicidade; remoção; bloqueios ao concluir; resposta; "não usa medicamentos"; gatilho; indicadores; portal; auditoria e RLS.
- **Pendências:** definir com a farmácia quais transições são obrigatórias; puxar os remédios do questionário pré-consulta; avisar o paciente pelo LigaZap quando a lista mudar.
