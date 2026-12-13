---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, navegacao, prazos, prontuario]
---
# ADR-118: Navegação do paciente oncológico

## Contexto
Entre a suspeita de câncer e o início do tratamento, o paciente passa por consultas, exames, biópsia, laudo, estadiamento e autorizações. A lei fixa 30 dias para os exames diagnósticos a partir da suspeita (Lei 13.896/2019) e 60 dias do diagnóstico ao início do tratamento (Lei 12.732/2012). A navegação de pacientes, com um(a) navegador(a) que acompanha cada caso e remove barreiras, reduz atrasos e abandono. O sistema já media o prazo de 60 dias a partir do laudo de anatomia patológica (ADR de anatomia patológica), mas não tinha o acompanhamento ativo do caso.

## Decisão
- **Caso de navegação:** um ativo por paciente, aberto na suspeita ou já no diagnóstico, com a localização e o(a) navegador(a), que é um profissional ativo.
- **Marcos em ordem:** suspeita → diagnóstico → estadiamento (opcional) → plano terapêutico → início do tratamento.
  - As datas não ficam no futuro nem antes do marco anterior.
  - O marco registrado não muda.
  - O início do tratamento conclui a navegação.
- **Prazos:** o que corre é o do próximo marco (diagnóstico em 30 dias da suspeita; tratamento em 60 dias do diagnóstico). Alerta a 7 dias de vencer e depois de vencido.
- **Contatos:** telefone, WhatsApp ou presencial, com a data do próximo contato; alerta quando ela passa.
- **Barreiras:**
  - tipos: transporte, financeira, agendamento, exame ou laudo, convênio ou autorização, documentação, comunicação, emocional, familiar e outra;
  - ficam abertas até a resolução registrada.
- **Encerramento sem tratamento:** sem câncer, óbito, transferência, desistência ou outro (com nota).
- **Fila:** os ativos, com alertas e o prazo mais curto primeiro.
- **Indicadores de 12 meses:**
  - % de diagnósticos em 30 dias;
  - % de tratamentos em 60 dias;
  - mediana de dias do diagnóstico ao tratamento;
  - barreiras mais comuns.
- Abrem e registram: recepção, farmácia e admin; a equipe consulta.

## Consequências
- **Migration 106:**
  - `navigation_cases`: CHECKs da ordem e das datas, um ativo por paciente, gatilho que impede mudar marco ou caso fechado;
  - `navigation_events`: só inclusão, com contato, barreira, resolução e marco, e uma resolução por barreira;
  - RLS e política nas duas.
- **API:** `GET /api/v1/navigation`, `/navigation/patient`, `/navigation/:id`; `POST /navigation`, `/navigation/:id/milestones`, `/contacts`, `/barriers`, `/close`, `/navigation-barriers/:id/resolve`. `GET /records` traz `navegacao`.
- **Aba "Navegação"** (prefixo `na`); etapa e alerta no cabeçalho do prontuário; tipo `navegacao` na linha do tempo.
- **e2e 98zzk:**
  - permissões e validações da abertura;
  - prazos de 30 e 60 dias com alertas;
  - ordem dos marcos;
  - contatos;
  - barreiras e resolução;
  - fila;
  - prontuário e linha do tempo;
  - conclusão e encerramento;
  - indicadores;
  - gatilhos;
  - auditoria e RLS.
- **Pendências:**
  - abrir o caso a partir do encaminhamento ou do laudo maligno (anatomia patológica) e preencher o diagnóstico;
  - lembrete do próximo contato pelo LigaZap;
  - navegador(a) no portal do paciente.
