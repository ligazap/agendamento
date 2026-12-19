---
tipo: decisao
status: aceita
data: 2026-12-19
projeto: "[[LigaSystem]]"
tags: [adr, agenda, seguranca, prontuario]
---
# ADR-228: Alergia a contraste

## Contexto
O prontuário registra a alergia a contraste (categoria `contraste`), mas a agenda marcava o exame com contraste sem nenhum cuidado. O paciente alérgico precisa de pré-medicação ou de uma decisão médica antes do exame.

## Decisão
- **Escopo:** exame cujo preparo usa contraste (`preparos.requires_contrast`) para paciente com alergia a contraste ativa.
- **Bot e portal:** não marcam (`ALERGIA_CONTRASTE`); o paciente fala com a recepção.
- **Recepção:** marca com uma pendência (`contrast_allergy_premeds`) e um aviso.
- **Check-in:** bloqueado enquanto pendente (`ALERGIA_CONTRASTE_PENDENTE`).
- **Resolução, uma vez:** pré-medicação (recepção registra médico e esquema) ou dispensa (admin: médico e motivo). O gatilho do banco não deixa mudar depois.
- **Painel:** pendentes por padrão, com os de 48 h em destaque.

## Consequências
- **Migration 202:** `contrast_allergy_premeds` (RLS, sem DELETE, gatilho de guarda) e índice das alergias a contraste ativas.
- **API:** `GET /api/v1/contrast-allergy-premeds`, `POST /:id/premedicate`, `POST /:id/waive`.
- **Aba "Alergia a contraste"**.
- e2e 98zzzzzzzzj.
