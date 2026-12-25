---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-534: Unificar cadastros duplicados

## Contexto
Cadastros duplicados espalhavam o histórico do paciente.

## Decisão
- `POST /patients/:id/unificar` (admin), com o duplicado e o motivo (10 a 500 caracteres).
- A função `patient_merge` (SECURITY INVOKER, sob RLS) move `patient_id` em toda tabela base que tem a coluna; o que não pode mudar (documentos assinados, congelados por gatilho) **fica no antigo** e aparece na ficha do novo (`idsUnificados`).
- O duplicado ganha `merged_into`/`merged_at`, sai das buscas e do aviso de duplicidade; não é apagado. Campos vazios do cadastro certo são completados com os do duplicado.
- Registro em `patient_merges` (movidos e mantidos por tabela) e auditoria.

## Consequências
- Não há desfazer pelo sistema: o diálogo avisa.
