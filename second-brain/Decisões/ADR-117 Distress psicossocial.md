---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, psicossocial, portal, prontuario]
---
# ADR-117: Distress psicossocial

## Contexto
De 35 a 45% dos pacientes com câncer têm distress significativo: ansiedade, depressão, problemas financeiros, familiares ou espirituais. Isso piora a adesão e a qualidade de vida. A NCCN recomenda rastrear todos os pacientes com o termômetro de distress (0 a 10) e a lista de problemas, e encaminhar quem pontua 4 ou mais. O sistema não tinha esse rastreio, e os encaminhamentos à psicologia e ao serviço social dependiam de alguém lembrar.

## Decisão
- **Termômetro** respondido com a equipe (enfermeiro, médico ou psicólogo) ou pelo portal, uma vez a cada 7 dias. A triagem registra:
  - a nota de 0 a 10 na última semana;
  - 22 problemas em 5 grupos (práticos, familiares, emocionais, espirituais e físicos);
  - se o paciente quer conversar com alguém;
  - se pensou em se machucar.
- **Significativo:** nota ≥ 4, pedido de ajuda ou risco de autolesão. A triagem vai para a revisão da equipe, que encaminha ou registra a conduta.
- **Serviços sugeridos** pelos problemas marcados:
  - práticos → serviço social;
  - familiares e emocionais → psicologia;
  - espirituais → capelania;
  - alimentação → nutrição;
  - os demais físicos → equipe médica;
  - sem problema marcado → psicologia.
- **Risco de autolesão:**
  - pede encaminhamento urgente à psicologia ou à psiquiatria (com a equipe, já na triagem);
  - abre a fila e aparece em vermelho no prontuário;
  - pelo portal, o paciente vê o CVV (188) e o 192.
- **Encaminhamento:** um pendente por serviço e paciente. Fecha como atendido (com data e desfecho) ou recusado.
- **Nova triagem** em 14 dias depois de um distress significativo; em 30 nos demais.
- **Indicadores de 30 dias:**
  - triagens;
  - % significativas, revisadas e encaminhadas;
  - % pelo portal;
  - dias até o atendimento.
- Aplicam, revisam e fecham: recepção, farmácia e admin (com o profissional informado); a equipe consulta.

## Consequências
- **Migration 105:** `distress_screenings` (a triagem não muda; a revisão entra uma vez) e `distress_referrals` (só fecha, uma vez; um pendente por serviço). CHECKs, gatilhos, RLS e política.
- **API:** `GET /api/v1/distress`, `GET /distress/patient`, `POST /distress/screenings`, `POST /distress/screenings/:id/review`, `POST /distress/referrals/:id/attend` e `/decline`. `GET /records` traz `distress`.
- **Portal:** cartão "Como você está se sentindo?" e o formulário `/portal/distress` (CSRF e limite semanal).
- **Teto de consultas do painel do portal:** para caber o cartão novo, a lista de remédios e o diário de sintomas passaram a usar uma consulta cada.
- **Aba "Distress psicossocial"** (prefixo `dt`); alertas no cabeçalho do prontuário; tipo `distress` na linha do tempo.
- **e2e 98zzj:**
  - permissões;
  - nota baixa e significativa;
  - sugestões;
  - regras de autolesão;
  - revisão (sem conduta, serviço repetido, já encaminhado, revisada);
  - atendimento e recusa;
  - portal (formulário, limite, CSRF, autolesão);
  - fila e indicadores;
  - prontuário e linha do tempo;
  - gatilhos;
  - auditoria e RLS.
- **Pendências:**
  - validar com a psicologia e o serviço social o corte, os prazos e o mapa de problemas para serviços;
  - convite pelo LigaZap na primeira consulta e a cada 30 dias;
  - aviso imediato à equipe quando o portal registra risco de autolesão.
