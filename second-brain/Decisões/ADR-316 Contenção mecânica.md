---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, enfermagem, seguranca-do-paciente]
---
# ADR-316: Contenção mecânica

## Contexto
A contenção mecânica só é aceitável com prescrição, prazo e reavaliação frequente da pele, da perfusão e da necessidade; sem controle, causa lesões e é usada além do necessário.

## Decisão
- **Registro (equipe):** paciente, motivo, membros e o médico que prescreveu. Vale 24 horas (o banco confere). Uma ativa por paciente (409 CONTENCAO_ATIVA).
- **Reavaliação a cada 2 horas:**
  - pele, perfusão e se ainda é necessária;
  - alteração exige a observação (422);
  - avisa quando não é mais necessária ou a prescrição venceu.
- **Encerramento:** uma vez (retirada, renovação, óbito ou transferência); a renovação é uma nova prescrição.
- **Painel:** ativas com a última reavaliação, atrasadas (2 h) e vencidas (24 h).

## Consequências
- **Migration 224:** `restraints` (trava `contencao_so_encerra`), `restraint_checks` (`so_insercao`).
- **API:** `GET/POST /api/v1/restraints` (+`/:id/checks`, `/:id/end`).
- **Aba "Contenção mecânica"** (Assistencial). e2e 98zzzzzzzzzzzt.
