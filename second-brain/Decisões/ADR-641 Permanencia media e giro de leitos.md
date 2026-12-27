# ADR-641 — Permanência média (TMP) e giro de leitos nos Indicadores Hospitalares

## Contexto
Os Indicadores Hospitalares já tinham a **taxa de ocupação** de leitos, mas faltavam dois indicadores clássicos de
internação (padrão no Tasy/Amigo): a **média de permanência (TMP)** e o **giro/rotatividade** (altas por leito). Item 3
— caça a lacunas pontuais nos módulos de gestão.

## Decisão (só leitura; nenhuma tabela ou migração)
- `gestao.indicadores` passa a calcular, pelas transições **auditadas** do leito (`audit_logs`, ações `internacao` e
  `liberacao`, que têm os tempos reais), para o período escolhido:
  - **entradas** (internações cujo `internacao` caiu no período);
  - **altas** (liberações de leitos que tinham internação, no período);
  - **permanência média (dias)** = média de `liberacao − internacao` das altas do período;
  - **giro** = altas ÷ leitos ativos.
- Os três campos entram no objeto `leitos` do `GET /api/v1/indicators` e viram três cartões na tela de Indicadores
  Hospitalares (ocupação, permanência média e giro). Sem rota nova, sem tabela, sem migração.

## Consequências
- `npm run -s check`: typecheck ok; e2e **4130 OK / 0 falhas** (nova verificação: os leitos trazem entradas, TMP e giro,
  com o leito internado no fluxo do teste). Contrato LigaZap 34 ok.
- Interface só acrescenta cartões (service worker segue `croft-interface-v47`).
