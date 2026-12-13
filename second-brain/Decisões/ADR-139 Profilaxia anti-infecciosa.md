---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, infeccao, pneumocistose, herpes]
---
# ADR-139: Profilaxia anti-infecciosa (pneumocistose e herpes)

## Contexto
Corticoide prolongado, análogos de purina, bendamustina, alemtuzumabe, temozolomida com radioterapia, idelalisibe, LLA, TMO e CAR-T pedem profilaxia de pneumocistose (PJP). Inibidores de proteassoma, análogos de purina, alemtuzumabe, TMO e CAR-T pedem profilaxia de herpes. As referências são a NCCN e a ESMO. O sistema não registrava essa indicação.

## Decisão
- **Avaliação com os fatores de risco marcados:** o sistema indica a PJP e a de herpes.
- **Agentes:**
  - PJP: SMX-TMP, dapsona, atovaquona ou pentamidina;
  - herpes: aciclovir ou valaciclovir.
- **Fim previsto:** opcional.
- **Sem o agente indicado:** exige justificativa. A avaliação é imutável e pode ser invalidada.
- **Prescrição de QT com droga de risco** (fludarabina, cladribina, bendamustina, bortezomibe, carfilzomibe, ixazomibe, alemtuzumabe, temozolomida, idelalisibe):
  - sem avaliação nos últimos 180 dias (ou vencida): avisa;
  - com a profilaxia indicada não prescrita: avisa com a justificativa;
  - prescrita: mostra.
  - A prescrição não bloqueia.

## Consequências
- **Migration 127:** `infection_prophylaxis_plans`. O gatilho só deixa invalidar. RLS e política.
- **API:**
  - `GET /api/v1/infection-prophylaxis`, `/infection-prophylaxis/patient` e `/infection-prophylaxis/:id`;
  - `POST /infection-prophylaxis` e `/infection-prophylaxis/:id/invalidate`.
- `GET /records` traz `profilaxia_infecciosa`.
- **Aba "Profilaxia infecciosa"** (prefixo `pi`); tipo `profilaxia_infecciosa` na linha do tempo; aviso no prontuário.
- **e2e 98zzzf.**
