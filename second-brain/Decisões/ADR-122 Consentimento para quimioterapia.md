---
tipo: decisao
status: aceita
data: 2026-12-13
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, quimioterapia, consentimento, assinatura]
---
# ADR-122: Consentimento para quimioterapia

## Contexto
A assinatura eletrônica (ADR-091) já tinha um modelo genérico de TCLE, preenchido com o procedimento do agendamento. Para a quimioterapia, isso não basta: o termo precisa nomear as drogas do protocolo e os riscos de cada uma (coração com antraciclina, neuropatia com taxano e platina, cistite com ciclofosfamida...), a intenção do tratamento e as alternativas. E nada impedia de prescrever o 1º ciclo sem o termo assinado.

## Decisão
- **Termo gerado do protocolo** pelo médico (nome e CRM congelados):
  - drogas ativas do protocolo, intenção (curativa, adjuvante, neoadjuvante ou paliativa) e ciclos previstos;
  - riscos gerais (imunidade e febre, anemia e sangramento, náusea, queda de cabelo, extravasamento, fertilidade e gravidez, alergia);
  - riscos das classes reconhecidas pelo nome da droga: antraciclina, alquilante, taxano, platina, fluoropirimidina, irinotecano, gencitabina, alcaloide da vinca, anti-HER2, antiangiogênico, imunoterapia, metotrexato, bleomicina e etoposídeo;
  - riscos extras do médico, alternativas, sinais de alarme e o direito de revogar.
- **Texto congelado** com hash; o banco trava o emitido.
- **Assinatura:**
  - eletrônica, pelo fluxo da ADR-091 (link pessoal pelo WhatsApp ou portal, com a data de nascimento); o termo entra como pedido de assinatura com o texto pronto (modelo do sistema, inativo, só como origem);
  - ou em papel: a equipe imprime e registra quem assinou, o vínculo e a testemunha.
- **Um consentimento ativo** (aguardando ou assinado) por paciente e protocolo. O pendente se cancela (cancela o link); o assinado só se revoga.
- **Trava na prescrição de QT:**
  - antes do 1º ciclo do protocolo (nenhuma prescrição validada), exige o consentimento assinado;
  - revogado impede qualquer ciclo até um novo termo assinado;
  - tratamentos iniciados antes deste módulo seguem sem o termo, salvo revogação.
- **Painel:** infusões de 1º ciclo nos próximos 14 dias sem consentimento assinado; aguardando assinatura, assinados, revogados e recusados.
- Emitem e registram: recepção, farmácia e admin (com o médico informado); a equipe consulta.
- Sem `/verificar`: o termo é assinado pelo paciente, como os demais documentos da ADR-091, e a prova fica no comprovante da assinatura ou no papel.

## Consequências
- **Migration 110:** `chemo_consents`.
  - CHECKs do canal, da assinatura em papel (todos os campos juntos), da revogação e do cancelamento.
  - O gatilho só deixa registrar a assinatura em papel, a revogação e o cancelamento, uma vez cada.
  - RLS e política.
- **Assinatura eletrônica:** `solicitarTexto` (pedido com texto pronto) e `situacaoDoPedido`, reaproveitando a criação do pedido.
- **API:** `GET /api/v1/chemo-consents?situacao=`, `/chemo-consents/patient`, `/chemo-consents/:id`, `/chemo-consents/:id/print`; `POST /chemo-consents`, `/:id/paper-signature`, `/:id/revoke`, `/:id/cancel`. A prescrição de QT ganhou `CONSENTIMENTO_PENDENTE` e `CONSENTIMENTO_REVOGADO`. `GET /records` traz `consentimentos_qt`.
- **Aba "Consentimento de QT"** (prefixo `cq`); tipo `consentimento_qt` na linha do tempo.
- **e2e:** as seções de prescrição e enfermagem colhem o consentimento antes (`consentirQt`). Seção 98zzo, numa função fora de `main`:
  - trava do 1º ciclo;
  - permissões e validações;
  - termo com riscos por classe e CRM;
  - assinatura pelo link;
  - prescrição liberada;
  - revogação travando o 2º ciclo;
  - termo em papel com impressão e testemunha;
  - cancelamento do pendente com o link;
  - lista, histórico, prontuário e linha do tempo;
  - gatilho, auditoria e RLS.
- **Pendências:**
  - revisar os textos de risco com a oncologia e o jurídico;
  - termo para menores com assentimento;
  - avisar o médico quando o paciente recusar pelo link.
