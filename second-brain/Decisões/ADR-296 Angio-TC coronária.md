---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, sadt, tomografia, preparo]
---
# ADR-296: Angio-TC coronária

## Contexto
A angio-TC coronária só tem boa imagem com a frequência cardíaca baixa (em geral até 65 bpm). Acima disso, o betabloqueador antes do exame é a conduta.

## Decisão
- **Regra (admin) por procedimento:** FC alvo de 50 a 80 bpm (padrão 65). Só desativada.
- **Aferição (equipe):** FC e betabloqueador dado (nenhum, metoprolol oral ou IV, ivabradina, esmolol) com a dose. Só inserção; vale a mais recente.
- **Marcação:** aviso.
- **Check-in:**
  - sem aferição → 422 FC_PENDENTE;
  - última FC acima do alvo sem betabloqueador no exame → 422 FC_ACIMA_DO_ALVO;
  - com betabloqueador dado, a equipe decide.
- **Painel do dia.**

## Consequências
- **Migration 219:** `coronary_cta_procedures` (trava `regra_so_desativa`), `coronary_hr_checks` (trava `so_insercao`; dose só com betabloqueador).
- **API:**
  - `GET/POST /api/v1/coronary-cta-rules` (+`/:id/deactivate`);
  - `POST /api/v1/appointments/:id/heart-rate`;
  - `GET /api/v1/coronary-cta?data=`.
- **Aba "Angio-TC coronária"** (preparo). e2e 98zzzzzzzzzzz.
