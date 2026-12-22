---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, emergencia, protocolos, indicadores]
---
# ADR-331: Protocolo de AVC e infarto porta-agulha

## Contexto
No AVC isquêmico e no infarto com supra de ST, tempo é músculo e cérebro: as linhas de cuidado medem os tempos porta-exame e porta-tratamento contra metas.

## Decisão
- **Abertura (equipe):** tipo (AVC ou IAM com supra), chegada (não futura) e o início dos sintomas, se conhecido.
- **Exame uma vez:** tomografia (AVC) ou ECG (IAM).
- **Tratamento uma vez:** trombólise, angioplastia (só IAM) ou nenhum (com o motivo). A trombólise no AVC exige a tomografia; trombólise exige o início conhecido e a janela (AVC 4,5 h; IAM 12 h).
- **Metas:** AVC porta-TC 25 e porta-agulha 60 min; IAM porta-ECG 10, porta-agulha 30 e porta-balão 90 min.
- **Painel de 30 dias:** os tempos, a meta de cada caso e o percentual por indicador.

## Consequências
- **Migration 226:** `time_critical_cases` (`so_completa`).
- **API:** `GET/POST /api/v1/time-critical`, `POST /:id/exam`, `POST /:id/treatment`.
- **Aba "AVC e infarto"** (Assistencial). e2e 98zzzzzzzzzzzzi.
