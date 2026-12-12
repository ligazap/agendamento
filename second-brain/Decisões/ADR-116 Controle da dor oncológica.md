---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, dor, opioides, prontuario]
---
# ADR-116: Controle da dor oncológica

## Contexto
A dor atinge até 70% dos pacientes com câncer avançado e continua mal controlada em boa parte deles. O manejo segue a escada analgésica da OMS:
- analgésico de horário, com resgate;
- adjuvante na dor neuropática;
- laxante sempre que houver opioide.

Trocar um opioide por outro exige conversão pela dose equivalente de morfina oral (MME), com redução pela tolerância cruzada incompleta, e é uma fonte comum de erro. O sistema tinha prescrição, mas nenhum plano analgésico, nenhuma reavaliação da dor e nenhuma ferramenta de conversão.

## Decisão
- **Plano analgésico** prescrito por médico ativo, um ativo por paciente (o novo substitui o anterior com o motivo registrado). O plano tem:
  - tipo de dor;
  - até 6 analgésicos de horário (droga, dose, intervalo);
  - resgate, adjuvante, laxante (ou o motivo de não usar), antiemético e a meta de dor (0 a 6).
- **Degrau e MME/dia** calculados (fatores do CDC 2022):
  - não opioide 0;
  - codeína 0,15;
  - tramadol 0,2;
  - morfina oral 1;
  - morfina parenteral 3;
  - oxicodona 1,5;
  - hidromorfona 5;
  - fentanil transdérmico 2,4 por mcg/h.
- **Regras que bloqueiam:**
  - opioide fraco junto com forte de horário;
  - opioide sem laxante nem motivo;
  - fentanil fora de 72 h.
- **Avisos que não bloqueiam:**
  - dose ≥ 200 mg/dia;
  - dor neuropática ou mista sem adjuvante;
  - resgate fora de 10 a 20% da dose diária;
  - opioide sem resgate.
- **Reavaliação** (enfermeiro ou médico):
  - dor de 0 a 10, resgates nas últimas 24 h, efeitos adversos e local;
  - alerta de dor acima da meta, 3 ou mais resgates e depressão respiratória;
  - próxima em 24 h (acima da meta) ou em 72 h.
- **Conversão de opioides:** dose diária e por tomada na droga nova, com redução padrão de 25% e resgate de 10 a 15%. Metadona fica de fora (conversão não linear).
- **Fila:** planos ativos, última dor, alertas, reavaliação atrasada. **Indicadores:** reavaliações em 30 dias, % com dor controlada e % dos planos com opioide que têm laxante.
- Prescrevem, encerram e reavaliam: recepção, farmácia e admin (com o profissional informado); a equipe consulta.

## Consequências
- **Migration 104:** `pain_plans` (CHECKs, um ativo por paciente, gatilho que só deixa encerrar) e `pain_assessments` (só inclusão, gatilho contra alteração). RLS e política.
- **API:** `GET /api/v1/pain`, `GET /pain/patient`, `GET /pain/convert`, `POST /pain/plans`, `POST /pain/plans/:id/close`, `POST /pain/assessments`. `GET /records` traz `dor`.
- **Aba "Controle da dor"** (prefixo `dx`); alertas no cabeçalho do prontuário; tipo `dor` na linha do tempo.
- **e2e 98zzi:**
  - permissões;
  - regras da prescrição;
  - MME;
  - substituição do plano;
  - avisos;
  - conversão (oxicodona e fentanil);
  - reavaliação e alertas;
  - fila e indicadores;
  - prontuário e linha do tempo;
  - encerramento;
  - gatilhos;
  - auditoria e RLS.
- **Pendências:**
  - validar os fatores e as regras com a equipe de dor e a farmácia;
  - ligar o plano à prescrição eletrônica e o resgate à checagem de enfermagem;
  - escala de dor pelo portal entre as consultas.
