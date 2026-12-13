---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, laboratorio, marcadores, alertas]
---
# ADR-127: Marcadores tumorais séricos

## Contexto
O laboratório já liberava CEA, CA 125, CA 15-3, CA 19-9 e PSA, mas só como valores soltos de cada pedido. O seguimento oncológico depende da tendência: a subida do marcador, ou o PSA dobrando rápido, antecipa a recidiva. Os resultados de laboratório externo também ficavam fora do sistema.

## Decisão
- **Curva por marcador:** os resultados liberados do laboratório do hospital e os de laboratório externo, registrados aqui com a data da coleta e o laboratório. AFP só entra como externo.
- **Alertas do último valor:**
  - elevação ≥ 25% sobre o anterior com o valor acima da referência;
  - duas altas seguidas de ≥ 10%, mesmo abaixo da referência;
  - PSA com tempo de duplicação < 10 meses, pela regressão do logaritmo com ≥ 3 valores em 12 meses.
- **Nadir** e a variação desde ele.
- **Ciência do médico** com a conduta (manter seguimento, repetir o exame, solicitar imagem, rever o tratamento, encaminhar). Tira o alerta até o próximo resultado; os alertas continuam visíveis.
- **Resultado externo imutável:** o errado é invalidado com motivo e sai da curva.
- Registram: recepção e admin; a equipe consulta.

## Consequências
- **Migration 115:** `serum_marker_results` (externos) e `serum_marker_reviews` (ciência). O gatilho do resultado só deixa invalidar. A ciência só tem SELECT e INSERT. RLS e política.
- **API:** `GET /api/v1/serum-markers` (alertas sem ciência e externos de 30 dias) e `/serum-markers/patient`; `POST /serum-markers`, `/serum-markers/review` e `/serum-markers/:id/invalidate`. `GET /records` traz `marcadores_sericos`, os alertas pendentes.
- **Aba "Marcadores séricos"** (prefixo `mk`), com a curva e a linha de referência; tipo `marcador` na linha do tempo; aviso no resumo do prontuário.
- **e2e 98zzt:**
  - externos com o pedido do hospital: elevação, tempo de duplicação e nadir do PSA;
  - painel e ciência;
  - duas altas seguidas e invalidação;
  - prontuário e linha do tempo;
  - gatilho, auditoria e RLS.
- **Pendências:**
  - referência por sexo e idade (o PSA por faixa etária);
  - limiares por tumor, a revisar com a oncologia;
  - avisar o médico assistente pelo sistema quando surgir o alerta.
