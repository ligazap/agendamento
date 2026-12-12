---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, pesquisa-clinica, oncologia, cep, prontuario]
---
# ADR-114: Pesquisa clínica

## Contexto
Centros de oncologia participam de estudos clínicos de patrocinadores e de grupos cooperativos. A Resolução CNS 466/2012 e as Boas Práticas Clínicas (ICH E6) pedem o seguinte:
- aprovação do CEP (CAAE);
- critérios de elegibilidade conferidos e documentados;
- consentimento (TCLE) na versão aprovada antes de qualquer procedimento do estudo;
- visitas dentro da janela do protocolo;
- comunicação dos eventos adversos graves ao patrocinador em 24 h.

A equipe assistencial também precisa saber que o paciente está em estudo antes de mudar o tratamento. O sistema só tinha o consentimento LGPD para "pesquisa clínica", sem os estudos.

## Decisão
- **Estudo** (só admin cadastra):
  - sigla, título, patrocinador, número do protocolo, fase, CAAE e data da aprovação do CEP;
  - investigador principal (médico ativo), meta de inclusão e versão vigente do TCLE;
  - critérios de inclusão e de exclusão;
  - calendário de visitas: nome, dia a partir da inclusão e janela.
  - Situação: recrutando, suspenso ou encerrado. Só encerra sem participante em acompanhamento.
- **Triagem e inclusão:**
  - Cada critério é conferido. Elegível exige todos os de inclusão e nenhum de exclusão; fora disso, a triagem fica registrada como inelegível com os motivos.
  - A inclusão exige o TCLE na versão vigente, assinado (não antes do CEP) com um médico, e respeita a meta e a situação do estudo.
  - Um estudo ativo por paciente. A inclusão gera o número do sujeito e as visitas. A triagem, o consentimento e a inclusão não mudam.
- **Visitas:** realizada, perdida ou cancelada (estas duas com motivo). Realizada fora da janela é desvio de protocolo e pede justificativa. Visita registrada não muda.
- **Eventos adversos:** termo CTCAE, grau, gravidade (grau 4 ou 5 é sempre grave) e relação com o produto.
  - O grave fica "a comunicar" até registrar a referência da comunicação ao patrocinador.
  - Passadas 24 h sem comunicação, aparece atrasado.
- **Encerramento do participante:**
  - "concluído" exige todas as visitas registradas;
  - "retirado" cancela as visitas previstas, com o motivo.
- **Prontuário:** o cabeçalho avisa o estudo, o número do sujeito e o investigador ("fale com ... antes de mudar o tratamento"), e a linha do tempo traz a inclusão.

## Alternativas consideradas
- **Formulário eletrônico do estudo (eCRF):** cada patrocinador tem o seu sistema validado; aqui fica a gestão local (elegibilidade, TCLE, visitas e segurança).
- **Agendar as visitas automaticamente:** as datas previstas aparecem no estudo; o agendamento continua na agenda, para respeitar a disponibilidade.
- **Permitir participar de mais de um estudo:** a coinclusão é exceção, autorizada pelos dois patrocinadores; fica bloqueada.

## Consequências
- **Migration 102:**
  - `clinical_trials`;
  - `trial_participants`: triagem, consentimento e inclusão imutáveis; encerrado não muda;
  - `trial_visits`: registrada não muda;
  - `trial_adverse_events`: só a comunicação, uma vez.
  - RLS e política em todas.
- **API:**
  - `GET/POST /api/v1/clinical-trials`, `GET /clinical-trials/:id`;
  - `POST /clinical-trials/:id/status` e `/screenings`;
  - `POST /trial-visits/:id`, `/trial-participants/:id/adverse-events`, `/trial-participants/:id/end`, `/trial-adverse-events/:id/report`.
  - `GET /records` traz `pesquisa_clinica`.
- **Aba "Pesquisa clínica"** (prefixo `pq`); aviso no cabeçalho do prontuário; tipo `pesquisa_clinica` na linha do tempo.
- **e2e 98zzg:**
  - permissões e validação;
  - inelegível;
  - TCLE (falta, versão, médico);
  - inclusão e visitas;
  - um estudo por paciente;
  - meta;
  - aviso no prontuário;
  - janela da visita;
  - evento grave e comunicação;
  - conclusão e retirada;
  - encerramento do estudo;
  - gatilho;
  - linha do tempo;
  - auditoria e RLS.
- **Pendências:** definir com a coordenação de pesquisa quem faz a triagem e o registro; ligar as visitas à agenda; relatório para o CEP (desvios e eventos graves).
