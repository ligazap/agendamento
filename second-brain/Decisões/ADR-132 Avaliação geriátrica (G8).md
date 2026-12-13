---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, geriatria, g8, prescricao]
---
# ADR-132: Triagem geriátrica G8 antes da quimioterapia

## Contexto
O idoso com câncer tem fragilidade que a idade e o ECOG não mostram. A ASCO (2018) e a SIOG recomendam triar com o G8 antes da quimioterapia e fazer a avaliação geriátrica ampla (AGA) quando o G8 é ≤ 14. A AGA muda a dose e o plano. O sistema não tinha nada disso.

## Decisão
- **Quando:** pacientes com 70 anos ou mais, pela data de nascimento. Abaixo disso, 422 `IDADE_INVALIDA`.
- **Itens A a G**, respondidos por médico ou enfermeiro:
  - A: ingestão, 0 a 2;
  - B: perda de peso, 0 a 3;
  - C: mobilidade, 0 a 2;
  - D: problemas neuropsicológicos, 0 a 2;
  - E: IMC, 0 a 3;
  - F: mais de 3 medicamentos, 0 ou 1;
  - G: autopercepção de saúde, 0, 0,5, 1 ou 2.
- **Item H (idade)**, pelo sistema: acima de 85 anos vale 0; de 80 a 85 vale 1; abaixo de 80 vale 2.
- **Total** de 0 a 17; G8 ≤ 14 está alterado.
- **AGA:** só para o G8 alterado. O encaminhamento (destino) e o resultado (data, conclusão e resumo) são registrados uma vez cada. A conclusão é tratamento padrão, tratamento ajustado ou cuidado paliativo exclusivo.
- **Na prescrição de QT:**
  - 70 anos ou mais sem G8 nos últimos 180 dias;
  - G8 alterado sem AGA, ou encaminhada e sem resultado;
  - a conclusão da AGA, quando registrada.
- **Triagem imutável:** invalidada com motivo.
- Registram: recepção e admin; a equipe consulta.

## Consequências
- **Migration 120:** `g8_assessments`. O gatilho só deixa registrar o encaminhamento, o resultado da AGA e a invalidação, uma vez cada. RLS e política.
- **API:** `GET /api/v1/g8`, `/g8/patient` e `/g8/:id`; `POST /g8`, `/g8/:id/refer`, `/g8/:id/cga` e `/g8/:id/invalidate`.
- `GET /records` traz `g8`.
- **Aba "Triagem G8"** (prefixo `ge`); tipo `g8` na linha do tempo; aviso no resumo do prontuário com o G8 alterado.
- **e2e 98zzy.**
