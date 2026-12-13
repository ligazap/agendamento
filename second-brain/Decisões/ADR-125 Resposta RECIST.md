---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, recist, resposta, prontuario]
---
# ADR-125: Resposta ao tratamento pelo RECIST 1.1

## Contexto
O sistema já guardava os laudos de imagem em texto, mas não tinha como medir a resposta ao tratamento oncológico. A soma das lesões-alvo era feita à mão, e a melhor resposta e a data da progressão (que definem a troca de linha e alimentam os indicadores) não ficavam registradas.

## Decisão
- **Série por linha de tratamento**, aberta no exame de base com o médico, o tratamento, a data e a modalidade:
  - até 5 lesões-alvo, no máximo 2 por órgão;
  - lesão não linfonodal com ≥ 10 mm no maior eixo; linfonodo com ≥ 15 mm no menor eixo (menor que isso vira não-alvo);
  - lesões não-alvo só descritas.
- **Reavaliação:** a medida de cada lesão-alvo (lesão que sumiu = 0; vazia = não medida), o estado das não-alvo e a lesão nova.
- **Cálculo:**
  - soma e variação desde a base e desde o nadir (a menor soma até ali);
  - DP com lesão nova, progressão inequívoca das não-alvo, ou soma ≥ 20% acima do nadir com aumento ≥ 5 mm;
  - NA com lesão-alvo não medida;
  - RC com as não linfonodais em 0, linfonodos < 10 mm e não-alvo ausentes;
  - RP com queda ≥ 30% (ou RC nas alvo com não-alvo presentes);
  - DE no resto.
- **Melhor resposta e progressão** (dias da base à primeira DP); curva da soma na tela.
- **Ordem:** reavaliações em ordem de data; só a última válida pode ser invalidada (o nadir das seguintes depende dela).
- **Encerramento** com motivo (progressão, fim do tratamento, troca de linha, óbito, perda de seguimento).
- Registram: recepção e admin; a equipe consulta.

## Consequências
- **Migration 113:** `recist_series` e `recist_assessments`, com gatilhos que só deixam encerrar a série e invalidar a reavaliação, uma vez. RLS e política.
- **API:** `GET /api/v1/recist`, `/recist/patient`, `/recist/:id`; `POST /recist`, `/recist/:id/assessments`, `/recist/assessments/:id/invalidate`, `/recist/:id/close`. `GET /records` traz `resposta_recist`.
- **Aba "Resposta RECIST"** (prefixo `rs`, porque `rc` já era do retorno de convênio); tipo `recist` na linha do tempo; aviso de progressão no resumo do prontuário.
- **e2e 98zzr:** validações das lesões, RP, NA, DP pelo nadir, invalidação, RC, DP por lesão nova, painel, prontuário, linha do tempo, encerramento, gatilhos, auditoria e RLS.
- **Pendências:** confirmação da resposta (RC e RP confirmadas em 4 semanas); iRECIST para imunoterapia; ligar a série ao laudo de imagem.
