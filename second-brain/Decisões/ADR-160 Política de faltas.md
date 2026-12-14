---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, agenda, faltas, bot, portal]
---
# ADR-160: Política de faltas

## Contexto
Quem falta muito continuava marcando sozinho pelo WhatsApp e pelo portal, e a vaga ficava ociosa de novo. A recepção não tinha como barrar o autoagendamento sem bloquear o cadastro inteiro.

## Decisão
- **Política:** uma ativa por hospital, com N faltas (1 a 20) em X dias (30 a 730).
  - Definida e desativada pelo administrador. A nova substitui a anterior, que fica no histórico.
  - Não é alterada: o banco trava a linha.
- **Canal automático (bot e portal):** com o paciente no limite, a busca de horários volta com o bloqueio `BLOQUEIO_POR_FALTAS` e sem horários, e a marcação dá 403.
  - A remarcação pelo bot continua livre: remarcar evita uma nova falta.
- **Recepção:** marca normalmente e vê a situação do paciente na busca de horários.
- **Liberação:** a recepção libera o paciente com um motivo (5 a 300 caracteres).
  - As faltas anteriores à liberação deixam de contar.
  - Só libera quem está bloqueado (409 `NAO_BLOQUEADO`). A liberação não muda.
- **Painel:** a política, os pacientes bloqueados e as liberações dos últimos 90 dias.

## Consequências
- **Migration 146:** `no_show_policies` e `no_show_releases`, com RLS, política e gatilhos.
- **API:**
  - `GET /api/v1/no-show-policy` e `/no-show-policy/patient?prontuario=`;
  - `POST /no-show-policy` e `/no-show-policy/deactivate` (administrador);
  - `POST /no-show-policy/release` (recepção e administrador);
  - o campo `resultados[].politica_faltas` na busca da equipe.
- **Aba "Política de faltas"** (prefixo `xf`) e aviso na busca de horários.
- **e2e 98zzzza.**
