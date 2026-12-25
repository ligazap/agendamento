---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, recepcao]
---
# ADR-566: Pesquisa na saída pelo totem

## Contexto
A recepção não tinha medida simples de satisfação.

## Decisão
- Pesquisa por totem (`POST /kiosks/:id/survey`, admin): a tela inicial mostra "Avalie a recepção"; `/totem/<token>/avaliar` tem 5 carinhas (formulário, sem script).
- Anônima (`kiosk_feedback`: totem e nota); um toque a cada 3 s por totem; resultado na tela de totens (`GET /kiosk-feedback?de=&ate=`, até 92 dias): total, média, % satisfeitos, por dia e por totem.

## Consequências
- Sem dado do paciente.
