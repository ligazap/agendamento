---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, sadt, medicina-nuclear, radiofarmacia]
---
# ADR-298: Gerador de tecnécio

## Contexto
O Tc-99m vem do gerador de Mo-99. Cada eluição precisa do teste de pureza radionuclídica (molibdênio no eluato, limite de 0,15 µCi/mCi) e química (alumina) antes de liberar o eluato.

## Decisão
- **Gerador (farmácia, admin):** lote (único entre os ativos), fabricante, atividade calibrada de Mo-99 com a data, validade. Só desativado.
- **Eluição:**
  - registra Tc-99m (mCi), Mo-99 (µCi), volume e alumina;
  - exige o ativímetro com a constância aprovada no dia (ADR-299, 422 ATIVIMETRO_SEM_QC);
  - gerador vencido → 422.
- **Liberação:**
  - Mo-99 até 0,15 µCi/mCi e alumina adequada → liberado;
  - senão, bloqueado com o motivo;
  - o banco confere a regra.
- **Painel:** Mo-99 estimado (meia-vida de 66 h), última eluição e eluições do período.

## Consequências
- **Migration 219:** `tc_generators` (trava `regra_so_desativa`), `tc_elutions` (trava `so_insercao`).
- **API:**
  - `GET/POST /api/v1/tc-generators` (+`/:id/deactivate`, `/:id/elutions`).
- **Aba "Gerador de tecnécio"** (SADT). e2e 98zzzzzzzzzzzc.
