---
tipo: decisao
status: aceita
data: 2026-12-22
projeto: "[[LigaSystem]]"
tags: [adr, sadt, infeccao, ultrassom]
---
# ADR-292: Desinfecção do transdutor

## Contexto
O transdutor endocavitário (transvaginal, transretal) exige desinfecção de alto nível entre pacientes. Num surto, é preciso saber qual desinfecção precedeu cada exame.

## Decisão
- **Cadastro (admin):** transdutores com série (única entre os ativos) e tipo (endocavitário ou superfície); procedimentos que usam o endocavitário. Só desativados.
- **Desinfecção (equipe):** método (peróxido de hidrogênio, OPA, UV-C, ácido peracético) e lote da solução. Só inserção.
- **Uso no exame:** um transdutor por exame. Consome a última desinfecção, que vale para um só exame.
  - Sem desinfecção depois do último uso → 422 TRANSDUTOR_NAO_DESINFETADO.
  - Transdutor de superfície → 422.
- **Marcação:** aviso.
- **Check-in:** sem o transdutor registrado → 422 TRANSDUTOR_PENDENTE.
- **Painel do dia:** situação de cada transdutor e o rastreio exame → desinfecção.

## Consequências
- **Migration 218:** `ultrasound_probes` e `endocavitary_procedures` (trava `regra_so_desativa`); `probe_disinfections` e `exam_probe_uses` (trava `so_insercao`; desinfecção única por uso).
- **API:**
  - `GET/POST /api/v1/ultrasound-probes` (+`/:id/deactivate`, `/:id/disinfections`);
  - `POST /api/v1/endocavitary-procedures` (+`/:id/deactivate`);
  - `POST /api/v1/appointments/:id/probe`.
- **Aba "Desinfecção do transdutor"** (SADT). e2e 98zzzzzzzzzzv.
