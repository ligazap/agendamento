# ADR-665 — Farmácia: devolução e reaproveitamento da bolsa de quimioterapia

**Status:** aceito · **Data:** 2026-12-27 · **Migration:** 272

## Contexto
A bolsa de QT já liberada às vezes não é administrada (atendimento cancelado, paciente faltou, dose suspensa na poltrona). Ela volta à farmácia e, se ainda estiver dentro da estabilidade, pode ser reaproveitada para o mesmo item — senão é descartada. Faltava registrar essa volta com motivo e auditoria.

## Decisão
- `chemo_compoundings` ganha o status `devolvida` (CHECK ampliado) e as colunas `returned_at/returned_by/return_reason`; o gatilho de imutabilidade passa a permitir `liberada → devolvida` e `devolvida → liberada`, e bloqueia voltar para `preparada`.
- `POST /compounding/:id/return` (farmácia/admin) `{ motivo }`: só da **liberada** (senão 409 `SITUACAO_INVALIDA`); se a bolsa já foi administrada → 409 `JA_ADMINISTRADA`. Grava `devolvida` com quem/quando/motivo.
- `POST /compounding/:id/reuse` (farmácia/admin): só da **devolvida** (senão 409); fora da estabilidade → 422 `MANIPULACAO_VENCIDA`. Volta a `liberada` e limpa a devolução.
- UI (Manipulação de QT): botões **Devolver** (na liberada) e **Reaproveitar** (na devolvida); o resumo ganha a contagem de devolvidas.

## Segurança
Sem tabela nova. Transições controladas pelo gatilho; devolução e reaproveitamento auditados (`devolucao`, `reaproveitamento`). Nada pago (ADR-006).

## Alternativas
- Descartar e refazer sempre: recusado — desperdiça medicamento de alto custo quando a bolsa ainda está válida.
- Administração da bolsa: já existe em `drug_administrations`; aqui tratamos só a volta à farmácia.
