---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, agenda, regras, clinico]
---
# ADR-347: Limites clínicos numa aba só

## Contexto
As regras da agenda das migrations 201 a 215 dependem de limites clínicos (filtração mínima, glicemia do PET-CT, plaquetas, jejum do diabético e outros). Cada regra tinha a sua aba, espalhada no menu, e todos os limites estavam vazios em produção em 22/12/2026: sem limite, a regra não vale. O Rauan pediu uma aba para a equipe mudar esses valores quando quiser.

## Decisão
- **Aba "Limites clínicos"** (Regras da agenda): os 26 limites de uma linha por hospital, agrupados em 8 áreas, com o valor em vigor, quem definiu e quando, e o link para a aba de cada regra.
- **Alterar (admin):** desativa a configuração ativa e cria a nova na mesma transação (o gatilho `regra_so_desativa` continua valendo). Valores iguais → 409 `SEM_MUDANCA`. Faixas iguais às CHECK das migrations → 422 `FORA_DA_FAIXA`; campo faltando, a mais ou do tipo errado → 422.
- **Desligar (admin):** a regra volta a não valer; o valor fica no histórico.
- **Histórico:** os 5 valores anteriores de cada limite.
- **Fora da aba:** limites por preparo, exame, equipamento ou convênio (hora-limite por preparo, suspensão de medicamentos, amamentação, chegada, ordem dos exames, janela menstrual, cafeína, angio-TC, peso do equipamento, nível de referência de dose, meta do laudo, validade do pedido) seguem nas abas próprias, com link na aba nova.
- As abas antigas de cada regra continuam funcionando com as mesmas tabelas.

## Consequências
- Sem migration: usa as tabelas que já existem.
- **API:** `GET /api/v1/clinical-limits` (STAFF), `POST /clinical-limits/{chave}` e `POST /clinical-limits/{chave}/deactivate` (admin). Auditoria `clinical_limit` (criação, alteração, desativação) com o limite, os valores antes e depois e o motivo.
- Serviço `src/services/limitesClinicos.ts` (registro dos limites, faixas e áreas).
- e2e 98zzzzzzzzzzzzx.
