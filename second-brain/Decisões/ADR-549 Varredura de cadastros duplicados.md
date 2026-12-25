---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-549: Varredura de cadastros duplicados

## Contexto
O aviso de duplicado (ADR-526) só age no cadastro novo; a base antiga já tinha duplicados.

## Decisão
- Tela **Cadastros duplicados** (admin, `GET /patient-duplicates?busca=`): pares com o mesmo CNS, nome parecido com o mesmo nascimento ou nome parecido com o mesmo telefone; força alta, média ou baixa (baixa quando os CPFs diferem) e sugestão de qual fica (o mais antigo e com mais agendamentos).
- **Unificar** usa a unificação existente (ADR-534); **Não é duplicado** (`POST /patient-duplicates/dismiss`, com motivo, auditado) tira o par da lista para sempre (`patient_duplicate_dismissals`).

## Consequências
- A limpeza da base vira rotina do admin, sem script.
