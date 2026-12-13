---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, fertilidade, prontuario]
---
# ADR-119: Oncofertilidade

## Contexto
Quimioterapia com alquilantes, radioterapia pélvica ou testicular e algumas cirurgias podem causar infertilidade. A ASCO recomenda discutir o risco e as opções de preservação com todo paciente em idade reprodutiva, antes do tratamento, e encaminhar quem deseja preservar. Depois que o tratamento começa, várias opções deixam de existir. O sistema não registrava esse aconselhamento.

## Decisão
- **Abertura:**
  - sexo, tratamento previsto, risco gonadotóxico (alto, intermediário, baixo, desconhecido) e início previsto;
  - idade reprodutiva calculada do cadastro: mulheres de 12 a 45 anos, homens de 12 a 55;
  - um aconselhamento em andamento por paciente.
- **Fluxo:**
  - aconselhamento (médico, enfermeiro ou psicólogo) com a decisão;
  - "não deseja" encerra;
  - quem deseja é encaminhado ao serviço de reprodução;
  - a preservação é registrada com método e data, ou como não realizada (com o motivo).
- **Métodos conforme o sexo:**
  - mulheres: óvulos, embriões, tecido ovariano, supressão com GnRH, transposição ovariana;
  - homens: sêmen, tecido testicular.
- **Alertas:**
  - aconselhamento pendente com o tratamento a 14 dias ou já iniciado;
  - "deseja preservar" ainda sem encaminhamento;
  - encaminhado sem preservação com o tratamento a 7 dias.
- **Avisos:** aconselhamento ou preservação depois do início do tratamento.
- **Indicadores de 12 meses:** % aconselhados antes do tratamento, % que desejam preservar e % que preservaram.
- Registram: recepção, farmácia e admin (com o profissional informado); a equipe consulta.

## Consequências
- **Migration 107:** `fertility_counselings`.
  - CHECKs de cada etapa e do método por sexo; um em andamento por paciente.
  - O gatilho impede mudar o encerrado e o já registrado.
  - RLS e política.
- **API:** `GET /api/v1/fertility`, `/fertility/patient`; `POST /fertility`, `/fertility/:id/counseling`, `/refer`, `/preservation`, `/not-done`. `GET /records` traz `oncofertilidade`.
- **Aba "Oncofertilidade"** (prefixo `fe`); alerta ou preservação no cabeçalho do prontuário; tipo `oncofertilidade` na linha do tempo.
- **e2e 98zzl:**
  - permissões e faixa etária;
  - alertas pelo início do tratamento;
  - ordem do fluxo;
  - profissional e datas;
  - método por sexo;
  - encerramento;
  - "não deseja" com aviso tardio;
  - "não realizada";
  - fila e indicadores;
  - prontuário e linha do tempo;
  - gatilho;
  - auditoria e RLS.
- **Correção junto:** a data mínima do aconselhamento e do atendimento do distress (ADR-117) passou a usar o fuso do hospital, não o UTC.
- **Pendências:**
  - validar a faixa etária e a lista de riscos com a oncologia;
  - abrir o aconselhamento a partir da prescrição de quimioterapia ou do plano de radioterapia;
  - convênio e custo da preservação.
