---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, qualidade, comissoes, prontuario]
---
# ADR-335: Revisão de prontuários

## Contexto
A comissão de revisão de prontuários (CFM 1.638/2002) audita a qualidade do registro por amostragem.

## Decisão
- **Revisão (admin):** paciente, profissional (opcional), data e os 8 itens como conforme, não conforme ou não se aplica.
- **Conformidade** sobre os itens aplicáveis; abaixo de 100% exige a observação com as falhas (422 com a lista).
- **Painel do período** (30, 90 dias ou 12 meses): média, por item (os piores primeiro) e por profissional.

## Consequências
- **Migration 227:** `record_reviews` (`so_insercao`).
- **API:** `GET/POST /api/v1/record-reviews`.
- **Aba "Revisão de prontuários"** (Gerencial). e2e 98zzzzzzzzzzzzm.
