---
tipo: decisao
status: aceita
data: 2026-12-12
projeto: "[[LigaSystem]]"
tags: [adr, oncologia, rhc, inca, indicadores, habilitacao]
---
# ADR-108: Estadiamento e Registro Hospitalar de Câncer

## Contexto
O hospital habilitado em oncologia (UNACON/CACON) mantém o Registro Hospitalar de Câncer (RHC): uma ficha por tumor, com topografia e morfologia (CID-O-3), base do diagnóstico, estadiamento, primeiro tratamento e o estado da doença ao fim dele, enviada ao INCA. O sistema já tem o laudo de patologia com a morfologia e o prazo de 60 dias (ADR de anatomia patológica), a APAC com um estadiamento em texto livre e a reunião multidisciplinar (ADR-107), mas nenhum registro estruturado do tumor: o TNM, o ECOG e o primeiro tratamento ficam espalhados ou em planilha.

## Decisão
- **Ficha por tumor primário** (código RHC-AAAA-NNNNN), uma por topografia de 3 caracteres e paciente.
  - Topografia e morfologia CID-O-3 (C50.4, 8500/3), lateralidade, data e base do diagnóstico (clínica, imagem, marcador, citologia, histologia da metástase ou do primário, autópsia).
  - Partindo do laudo de patologia (maligno, do mesmo paciente), a ficha herda a data do laudo, a base "histologia do primário" e a morfologia.
- **Chegada e estadiamento:** situação na chegada (sem diagnóstico; com diagnóstico sem tratamento; com diagnóstico e tratamento), primeira consulta, TNM clínico e patológico (edição 8 por padrão, normalizado: "t2" vira "T2") com o grupo (0 a IVC, não se aplica, desconhecido) e o ECOG (0 a 4).
- **Primeiro tratamento:** data e tipos (cirurgia, quimioterapia, radioterapia, hormonioterapia, imunoterapia, transplante, nenhum, outro) ou o motivo de não tratar. A agenda sugere o primeiro tratamento (quimio, cirurgia ou radioterapia realizada desde o diagnóstico), como no prazo de 60 dias da patologia. Estado da doença ao fim do primeiro tratamento.
- **Fechar** exige a situação na chegada, o grupo, o tratamento (ou o motivo), o estado final e, com diagnóstico microscópico, a morfologia; mostra também o que convém (ECOG, primeira consulta, TNM). A ficha fechada não muda (gatilho); só o admin reabre, com motivo.
- **Indicadores do ano de diagnóstico:** fichas e fechadas, completude, distribuição por estádio e o percentual inicial (0–II), mediana de dias do diagnóstico ao tratamento e o percentual em até 60 dias, ECOG registrado, chegada sem diagnóstico e as topografias mais frequentes.
- **Exportação CSV** das fichas fechadas do ano, para conferir e transcrever no sistema do RHC do INCA.
- **Prontuário:** o diagnóstico com a topografia, a morfologia e o estádio entra na linha do tempo.
- **Permissões:** recepção (registrador do RHC) e admin registram e exportam; a equipe toda vê; só o admin reabre.

## Alternativas consideradas
- **Gerar o arquivo de importação do SisRHC:** o leiaute oficial muda entre versões e não está documentado aqui; o CSV com colunas nomeadas é conferível e serve à transcrição. Fica para quando o leiaute for confirmado com o INCA.
- **Calcular o grupo do estadiamento a partir do TNM:** as tabelas do AJCC/UICC variam por topografia e edição; o registrador informa o grupo.
- **Tabela CID-O-3 completa no sistema:** grande; o formato é validado e a descrição fica com o laudo.

## Consequências
- **Migration 096:** `cancer_cases` (RLS; o app lê, insere e atualiza, sem apagar; gatilho da ficha fechada; um primário por topografia e paciente; formatos de CID-O-3 e TNM no banco).
- **API:** `GET/POST /api/v1/cancer-cases`, `GET /cancer-cases/indicators?ano=`, `GET /cancer-cases/export?ano=` (CSV), `GET/PATCH /cancer-cases/:id`, `POST /cancer-cases/:id/close`, `POST /cancer-cases/:id/reopen`.
- **Aba "Estadiamento e RHC"** (prefixo `rh`) e o tipo `diagnostico_cancer` na linha do tempo.
- **e2e 98zza:** permissões e validação (topografia, TNM, morfologia); laudo de outro paciente ou benigno; ficha a partir do laudo; sugestão do tratamento; um primário por topografia; coerência do tratamento; fechar, gatilho, reabrir; sem tratamento; indicadores; exportação; prontuário; auditoria e RLS.
- **Pendências:** confirmar com o INCA o leiaute de importação do SisRHC; definir quem registra e o prazo de fechamento da ficha (ex.: 6 meses após o diagnóstico).
