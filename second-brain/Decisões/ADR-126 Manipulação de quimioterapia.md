---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, farmacia, quimioterapia, seguranca]
---
# ADR-126: Manipulação de quimioterapia na farmácia oncológica

## Contexto
A prescrição de QT era validada pela farmácia e administrada pela enfermagem, mas a manipulação da bolsa não tinha registro. O lote ficava em texto livre na administração, sem dupla checagem farmacêutica, validade da preparação ou etiqueta.

## Decisão
- **Ordem de manipulação** por droga da prescrição validada (MQT-AAAA-NNNNNN):
  - o farmacêutico que manipula;
  - a dose da bolsa, igual à prescrita com tolerância de 1%;
  - o lote e a validade do medicamento, que não pode estar vencido;
  - o diluente e os volumes, com a concentração calculada;
  - a estabilidade em horas: a validade da bolsa é o preparo mais a estabilidade;
  - o armazenamento e a fotoproteção.
- **Dupla checagem:** outro farmacêutico confere paciente, droga, dose, diluente, volume, rótulo e integridade, e libera. A bolsa fora da validade não é liberada.
- **Etiqueta** para imprimir, só da bolsa liberada. Traz o paciente, o prontuário, a dose, o diluente, a concentração, a via, a validade, a conservação, "proteger da luz" e o risco.
- **Descarte** com motivo. A droga volta para "a preparar". A bolsa já administrada não é descartada.
- **Painel do dia:** cada droga das prescrições validadas, com a situação (a preparar, aguardando checagem, liberada, vencida, administrada) e os descartes.
- **Enfermagem:** com manipulação registrada para a droga, só administra a bolsa liberada e dentro da validade. O lote da administração passa a ser o código da bolsa, e um rótulo de outra bolsa é recusado.
- Registram: farmácia e admin; a equipe consulta.

## Consequências
- **Migration 114:** `chemo_compoundings`. Tem índice único de uma bolsa ativa por droga e CHECKs de que quem confere não é quem manipulou e da coerência da liberação e do descarte. O gatilho só deixa liberar e descartar, uma vez cada. RLS e política.
- **API:** `GET /api/v1/compounding?data=`, `/compounding/:id` e `/compounding/:id/label`; `POST /compounding`, `/compounding/:id/release` e `/compounding/:id/discard`. `POST /nursing/administrations` confere a bolsa.
- **Aba "Manipulação de QT"** (prefixo `mq`).
- **e2e 98zzs:**
  - permissões e validações do preparo;
  - painel e etiqueta;
  - dupla checagem;
  - trava na administração (bolsa não liberada, rótulo divergente, lote automático);
  - descarte;
  - bolsa vencida;
  - gatilho, auditoria e RLS.
- **Pendências:**
  - tornar a manipulação obrigatória para toda administração. Hoje só vale quando há bolsa registrada, por compatibilidade com o fluxo atual;
  - baixa do estoque do medicamento pelo lote;
  - aproveitamento de sobras de frasco.
