# Croft — Agendamento Hospitalar Oncológico Integrado

Base de um sistema de agendamento oncológico multi-tenant, inspirado nas agendas do Philips Tasy:

- **Agendas:** Consultas (primeira, retorno, parecer, encaixe), Exames (PET-CT, TC, RM, US, mamografia, biópsia, laboratório), **Mapa Cirúrgico** (sala, RPA, equipe, OPME e leito/UTI pós-op) e **Central de Infusão** (poltrona ou leito, duração dinâmica por protocolo, validação farmacêutica).
- **Telas próprias (worklists):** Central de Infusão (mapa das poltronas em uso no dia), Exames (worklist do dia por situação, com sala e equipamento) e Farmácia (fila das infusões a validar, com alertas de estoque) — cada submódulo abre a sua tela, não a Agenda genérica. Ver ADR-647.
- **Prontuário (PEP):** alergias, problemas por CID-10, evoluções SOAP assinadas (com modelos de texto padrão configuráveis pelo hospital, ADR-648), gráfico de sinais vitais (ADR-649), sumário de alta verificável (ADR-650) e linha do tempo unificada (agenda, quimioterapia, laboratório, vacinas, nutrição, CCIH, PA, patologia, transfusão e mais).
- **Estoque integrado:** reserva de radiofármacos, contrastes, quimioterápicos, kits e OPME no agendamento. Baixa na realização e estorno no cancelamento ou na falta. Ledger imutável.
  Saldo por lote e validade com baixa FEFO; lote que vence antes do dia do atendimento não conta para aquele dia; cota diária por item
  (ex.: doses de FDG-18F do cíclotron), descarte com motivo e quadro de lotes a vencer. Ver ADR-059.
- **Financeiro integrado:** cobertura por convênio, plano e procedimento; guia e autorização; coparticipação; carteirinha vencida; pendência financeira; status do agendamento até o faturamento.
- **API para agente de IA no WhatsApp:** slots assinados, idempotência, controle de concorrência, mensagens prontas e webhooks assinados (outbox).
- **Multi-tenant** com Row-Level Security no PostgreSQL, licenças por módulo (`agendamento` e `whatsapp`) e auditoria append-only.

📐 Arquitetura, modelo de dados e fluxo transacional: [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md)
🔌 Contrato das tools do agente: [`docs/openapi.yaml`](docs/openapi.yaml)
🧪 Payloads e roteiro de testes: [`docs/PAYLOADS.md`](docs/PAYLOADS.md)

## Ambientes publicados
| Plataforma | Alvo |
|---|---|
| GitHub | [`ligazap/agendamento`](https://github.com/ligazap/agendamento) |
| Supabase | projeto **Croft** · ref `kurxfcibitxlwierplta` · sa-east-1 |

O mapeamento fica registrado no **second brain** (vault do Obsidian em [`second-brain/`](second-brain/), nota `Projetos/Croft.md`).
Antes de qualquer push ou migration, rode `npm run verify:targets`: o script confere o remoto git e o ref do Supabase contra essa nota.
Setup do Supabase (papéis, senhas, pooler): `second-brain/Infra/Supabase - Croft.md`.

## Stack
Node.js 22 + TypeScript + Express + `pg`, validação com Zod. PostgreSQL 16 com `btree_gist`, RLS, `EXCLUDE` constraints e funções SQL. A Web UI é em JavaScript puro, sem build.

## Como rodar

```bash
npm install
cp .env.example .env
```

```bash
sudo -u postgres psql -f db/roles.sql
```

```bash
npm run db:reset
```

```bash
npm start
```

Em outros terminais:

```bash
npm run worker
```

```bash
npm run mock:whatsapp
```

Abra http://localhost:3000 e entre com `ls_recesp01_demoRecepcao2026` (Recepção). As outras chaves estão em `docs/PAYLOADS.md`.

### Teste ponta a ponta

```bash
npm run e2e
```
O teste recria o banco e executa 123 verificações: o fluxo completo do bot, 6 conversas disputando o mesmo horário (exatamente 1 vence), esgotamento de radiofármaco, regras financeiras, infusão com validação farmacêutica, mapa cirúrgico com leito, encaixe, reagendamento, isolamento entre tenants, auditoria, entrega dos webhooks e as telas de gestão (centro cirúrgico, leitos, indicadores e relatórios CSV).

## Estrutura
```
db/roles.sql                      papéis do Postgres: ligasystem_owner, ligasystem_app (sem BYPASSRLS), ligasystem_worker
db/migrations/001_schema.sql      tabelas, enums, FKs compostas por tenant, EXCLUDE anti-overbooking
db/migrations/002_security.sql    RLS em todas as tabelas, grants, auth de API key, protocolo sequencial
db/migrations/003_scheduling_functions.sql  slot_conflicts() e free_bed()
db/migrations/011_radioterapia.sql   planos de radioterapia (frações ligadas aos agendamentos)
db/migrations/012_apac.sql        SUS APAC de oncologia e CNS de pacientes e profissionais
db/migrations/013_manutencao.sql  manutenção de equipamentos: planos de preventiva e ordens de serviço
db/migrations/014_laudos.sql      gestão de laudos: fila, prazo, achado crítico e entrega
db/migrations/015_glosas.sql      glosas de convênio e recursos
db/migrations/016_compras.sql     compras: fornecedores e pedidos com entrada no estoque
db/migrations/017_contas_pagar.sql contas a pagar: títulos do pedido recebido e avulsos
db/migrations/018_bpa.sql          SUS BPA: SIGTAP/instrumento, CBO e fechamento da competência
db/migrations/019_retorno_convenio.sql retorno de convênio: demonstrativos de pagamento por atendimento
db/migrations/020_cobertura_delete.sql cadastro de convênios: plano pode voltar a seguir a regra geral
db/seeds/001_demo.sql             2 tenants, agendas, procedimentos TUSS, protocolos QT, estoque, convênios
src/middleware/                   auth + RBAC, idempotência, mapeamento de erros
src/services/                     availability, appointments, inventory, financial, patients, waitlist, audit, outbox, gestao, radioterapia, bloqueios, apac, manutencao, laudos, glosas, compras
src/routes/api.ts                 /api/v1 (bot + backoffice)
src/worker.ts                     webhooks (retry/backoff, HMAC) + lembretes D-2/D-1
public/                           Web UI (index.html, app.js, style.css)
public/modules.js, hub.js, hub.css  mapa de módulos Croft (tela inicial)
public/tema.css, menu.js            visual do sistema todo e menu lateral por área (ADR-219)
public/icones.js                    ícones das áreas no menu e no mapa (ADR-220)
public/agendamento.css              tela Novo agendamento no formato ambulatorial (ADR-221)
web/                                app novo em React (Vite + TypeScript), migração gradual do public/ (ADR-224)
scripts/                          db-reset, mock do WhatsApp, e2e
```

## Próximos passos sugeridos para produção
- **TISS por webservice** com as operadoras que oferecem (hoje a guia e a resposta vão pelo portal, em XML) e o **lote de faturamento** (`ENVIO_LOTE_GUIAS`).
- **FHIR de escrita** com o prontuário: prescrição oncológica eletrônica e resultados de exames. A leitura da agenda em FHIR R4 já existe.
- **Particionamento** de `audit_logs` e `webhook_outbox` por mês.

## Painel (Web UI)

Abra a URL da API no navegador e entre com uma chave de `recepcao`, `farmacia`, `faturamento` ou `admin`.

- **Croft (tela inicial):** mapa com o logo no centro e os 10 macro-módulos de gestão hospitalar em círculos ao redor
  (SADT, Hotelaria, Apoio, Suprimentos, Faturamento, Financeiro, Controladoria, Gerencial, Atendimento e Assistencial),
  cada um com a lista dos seus submódulos à vista. Um clique num submódulo **integrado** abre a tela certa, já filtrada
  (ex.: Quimioterapia → Agenda da central de infusão; UTI → Leitos de UTI; OPME → Estoque de OPME); **em breve** e restritos
  abrem um painel com o motivo. A busca (sem acento) acende o que foi encontrado, e os botões de perfil (Recepção, Médico,
  Farmácia, Faturamento, Gestor, Administrador) destacam as áreas que cada um mais usa. Fundo claro, na cor padrão do sistema. No celular, os círculos viram cartões. Para incluir ou ligar um submódulo, edite só `public/modules.js`. Ver ADR-218.
- **Menu lateral:** as telas ficam num menu à esquerda, agrupadas por área (Atendimento, Regras da agenda, Assistencial,
  Oncologia, SADT, Hotelaria, Apoio, Suprimentos, Faturamento, Financeiro, Controladoria, Gerencial e Administração), com busca
  de telas. Cada papel só vê os grupos que pode usar. No celular, o menu abre pelo botão **Menu**. Ver ADR-219. Cada grupo e cada círculo do mapa têm um ícone da área
  (`public/icones.js`); as telas dentro dos grupos ficam só com texto. Ver ADR-220.
- **Pacientes:** busca por nome, CPF, telefone ou prontuário; cadastro completo (convênio, plano, carteirinha) e edição, ambos auditados.
  **Histórico de agendamentos** do paciente (`GET /patients/:id/appointments`, botão ao lado do paciente no Novo agendamento):
  todos os agendamentos, cancelados inclusive, com tipo, status, sala, especialidade, prestador, serviço, plano e quem atualizou
  por último (auditoria), com filtro TODOS por coluna e ordenação. Ver ADR-223.
- **Novo agendamento (agendamento ambulatorial):** filtros no topo (paciente, convênio, tipo, especialidade, procedimento,
  prestador, período), **Buscar** lista as agendas com vaga no mês (especialidade, prestador, serviço, plano, com filtro TODOS
  por coluna); a agenda escolhida acende no calendário os dias com vaga, e o dia escolhido mostra os horários. Cobertura,
  carteirinha, estoque e preparo continuam checados, agora na aba Avisos ao lado do calendário. Ver ADR-221. Encaixe usa o fuso do hospital.
  **Agendas do dia por prestador** (`GET /schedule-day`): cards com CRM, local, especialidade, vagas, livres, bloqueadas e os
  próximos horários livres (o clique agenda), e a **agenda completa do dia** do prestador, horário a horário, com a situação em
  cores (livre, agendado, confirmado, presente, em atendimento, atendido, faltou, reservado, bloqueado). Ver ADR-222.
  Jornada multidisciplinar: várias etapas (ex.: mastologia → nutrição → psico-oncologia) em sequência no mesmo dia ou em consulta
  conjunta, agendadas, reagendadas e canceladas juntas, tudo ou nada. Ver ADR-060. Espera mínima entre as etapas (ex.: exame → consulta 2 h depois): ADR-190.
- **Agenda do dia**, estoque, financeiro, fila de espera, auditoria e webhooks (admin).
- **Centro cirúrgico:** mapa do dia por sala, com equipe (cirurgião primeiro), anestesia, lateralidade, OPME, RPA e leito
  pós-operatório. A recepção faz check-in (paciente em sala), envia à RPA e marca como realizado.
- **Radioterapia:** plano de tratamento (CID, região alvo, técnica, dose total e frações). As frações entram na agenda
  do acelerador linear em dias úteis, no horário preferido ou no livre mais próximo; dia bloqueado passa para o próximo.
  Só a 1ª fração gera mensagem e lembretes no WhatsApp; o cronograma sai impresso para o paciente. Falta ou cancelamento
  avulso se repõe no fim do plano ("Repor frações"); suspender cancela as futuras. Ver ADR-010.
- **Bloqueios:** feriados nacionais do ano (com Paixão de Cristo e os pontos facultativos de Carnaval e Corpus Christi
  calculados pela Páscoa) e bloqueios de sala, equipamento ou profissional, por dias inteiros ou faixa de horário.
  Valem para a busca de horários, o WhatsApp (bot e LigaZap), o encaixe e a radioterapia. Agendamentos já marcados no
  período não são cancelados: a tela lista quem precisa ser remarcado. Remover não apaga: o bloqueio deixa de valer
  e o histórico fica na auditoria.
- **Laudos:** fila dos exames realizados com prazo em dias úteis por modalidade (atrasados em destaque), início do laudo
  com o médico laudador, liberação e entrega ao paciente (retirada, WhatsApp, e-mail…). Achado crítico exige registrar
  a quem foi comunicado e não gera aviso automático ao paciente; sem ele, a liberação gera `report.ready` com a mensagem
  para o WhatsApp. O texto do laudo fica no RIS/PACS. Ver ADR-013.
- **Manutenção:** situação de cada equipamento (operando, parado, parada programada), ordens de serviço e planos de
  preventiva/calibração com vencimento. OS com parada tira o equipamento da agenda; prorrogar estende, concluir devolve
  o restante e cancelar devolve tudo. Concluir a OS de um plano renova a preventiva. Ver ADR-012.
- **Compras:** sugestão pelo estoque mínimo (repor até 2× o mínimo, descontando o já pedido), pedido da farmácia,
  aprovação do admin com fornecedor e preços, envio com previsão e recebimento parcial ou total com nota fiscal, lote e
  validade, que dá entrada no estoque pelo ledger. Cadastro de fornecedores com CNPJ validado. Ver ADR-015.
- **Contas a pagar:** o financeiro (papel faturamento) lança o título do pedido de compra recebido, pelo valor
  efetivamente recebido, à vista ou parcelado, e também contas avulsas (luz, serviços, impostos). Pagamento com data,
  valor pago (juros/desconto), forma e comprovante; cancelamento só pelo admin. Painel com vencido, a vencer em 7 dias e
  pago no mês. Ver ADR-016.
- **Honorários médicos:** regra por profissional, com procedimento e convênio opcionais e vigência.
  - Tipos de regra: % do valor previsto (produção), valor fixo por atendimento ou % do que o hospital recebeu, já sem a glosa.
  - A apuração do mês lança um título por profissional em contas a pagar, com o extrato por atendimento e a planilha.
  - O que é pago pelo recebido entra só pela diferença, e o estorno vira desconto. Cancelamento só pelo admin. Ver ADR-080.
- **Comissões:** para funcionários (recepção, comercial) e parceiros não médicos (empresas, corretoras), sobre atendimentos particulares pagos. Médico não recebe por encaminhar paciente (Código de Ética Médica).
  - Regra por comissionado, com procedimento opcional e vigência: % do recebido (até 50%) ou valor fixo por venda paga.
  - A recepção atribui o atendimento a quem vendeu ou indicou. O bot do WhatsApp atribui pelo código de indicação do parceiro.
  - A apuração do mês paga a diferença do recebido (o estorno vira desconto). O parceiro recebe por um título em contas a pagar; a comissão do funcionário sai num extrato para a folha (encargos da CLT). Ver ADR-093.
- **Retenções na fonte:** a nota de serviço PJ entra pelo bruto, com IRRF, PIS/COFINS/CSLL, INSS e ISS retidos, e o título sai pelo líquido.
  - IRRF e CSRF de até R$ 10 são dispensados.
  - "Gerar guias" lança um título de impostos por tributo e competência: IRRF e CSRF pelo mês do pagamento, INSS e ISS pelo mês da emissão.
  - Relatório e planilha com o CNPJ do fornecedor, e a contabilidade com o "retido a recolher". Ver ADR-081.
- **Recebíveis de cartão:** a maquininha tem taxa e prazo do débito, do crédito à vista e do parcelado.
  - A venda no cartão (caixa ou Financeiro) gera um recebível por parcela, pelo líquido e com a data prevista.
  - O crédito da adquirente no extrato concilia os recebíveis, e o estorno da venda cancela os que estão previstos.
  - O fluxo de caixa usa o líquido na data do crédito. A contabilidade usa "Cartões a receber" e "Taxas de cartão". Ver ADR-082.
- **Antecipação de cartão:** o financeiro antecipa os recebíveis previstos de uma maquininha até uma data, ou escolhe quais.
  - O desconto vem em reais ou pela taxa ao mês (pro rata dia), com simulação antes de confirmar.
  - O crédito único concilia no extrato e liquida todos os recebíveis da antecipação. Antes do crédito, dá para cancelar.
  - O desconto vai para "Antecipação de recebíveis de cartão" (despesa financeira). Ver ADR-083.
- **Vendas da adquirente:** o financeiro importa o relatório de vendas da maquininha (CSV de qualquer adquirente; colunas reconhecidas pelo título).
  - Cada venda é conferida com as do sistema (NSU/autorização, ou data, valor e parcelas): conferida, taxa divergente, divergente (valor, modalidade, parcelas) ou só na maquininha; e as vendas só no sistema.
  - Mostra a taxa cobrada a mais. A divergência pode ser resolvida com observação; a importação pode ser desfeita. Reimportar não duplica. Ver ADR-092.
- **DMED:** o arquivo da Declaração de Serviços Médicos e de Saúde para importar no PGD Dmed da Receita.
  - Entra o que cada pessoa física pagou de atendimento particular no ano, pela data do pagamento. Estornos saem; convênio e SUS não entram.
  - Quem paga é o responsável financeiro do paciente (pais de menor, cônjuge) ou, sem ele, o próprio paciente. O CPF do responsável fica cifrado como o do paciente.
  - A prévia aponta as pendências (sem CPF do pagador; beneficiário sem CPF e sem nascimento) e o arquivo só sai sem elas. Ver ADR-084.
- **Cobrança de particulares:** carteira de quem deve atendimento particular já realizado, por idade da dívida (até 30, 31–60, 61–90, mais de 90 dias).
  - Contatos de cobrança com resultado e promessa de pagamento (em dia ou quebrada); recepção e faturamento registram.
  - Lembrete pelo WhatsApp (evento `billing.reminder` para o LigaZap), só com valor e datas, no máximo um a cada 3 dias; a régua envia de uma vez, com simulação.
  - Desconto negociado no atendimento pendente (faturamento até 30%; acima, o admin), com motivo. Ver ADR-085.
  - **PIX de cobrança:** o hospital cadastra a chave PIX e o lembrete do WhatsApp passa a trazer o copia-e-cola (BR Code) com o valor da dívida — gratuito, sem gateway. Ver ADR-656.
  - **Acordo de parcelamento:** negocia a dívida particular em parcelas com vencimento; em dia, fica fora da régua; baixa de parcela, quebra e quitação. Ver ADR-657.
- **Pagamento misto no caixa:** um atendimento particular quitado com mais de uma forma numa só transação (ex.: parte no Pix, parte em dinheiro, parte no cartão), somando o valor. Ver ADR-655.
- **Reembolso ao paciente:** devolução pelo caixa (dinheiro ou Pix) do saldo que o paciente tem a receber (sobra de adiantamento ou pagamento a maior), com motivo e autorização do admin. Ver ADR-658.
- **Reapresentação de conta de convênio:** glosa mantida ou parcial pode ser reapresentada num novo lote TISS, com prazo, histórico e vínculo ao número do lote. Ver ADR-659.
- **Consultório Médico ágil:** no painel de chamada, "Iniciar atendimento" (ou "Abrir ficha") abre a ficha completa do paciente num passo, sem digitar o prontuário; inicia o atendimento e é auditado. Ver ADR-660.
- **Laboratório, da coleta à liberação com segurança:** rejeição de amostra e recoleta com histórico (ADR-661); tubo por exame, etiqueta de tubo imprimível (código da amostra em barras) e mapa de coleta do posto (ADR-662); delta check, que acusa variação grande vs. o resultado anterior do paciente e só libera após conferir (ADR-663); soroteca, guarda da amostra com local e prazo, vencidas e descarte com motivo (ADR-664).
- **Devolução da bolsa de quimioterapia:** a bolsa liberada não administrada (atendimento cancelado, dose suspensa) volta à farmácia com motivo; reaproveita-se se ainda estiver na estabilidade, ou descarta-se. Ver ADR-665.
- **Nota técnica do exame para o laudo:** o técnico anexa ao exame realizado uma ocorrência da aquisição (limitação técnica, incidência extra, contraste e volume, intercorrência) que o radiologista vê no laudo; imutável e auditada. Ver ADR-666.
- **Acesso venoso periférico:** punção (sítio, calibre, tentativas), troca programada de 96 h, avaliação por turno pela escala de flebite (VIP) e retirada com motivo. Ver ADR-667.
- **Resultados de laboratório no portal:** o paciente vê os resultados liberados (valor, referência e o que está alterado), só os seus e sem achado crítico. Ver ADR-668.
- **Contagem de estoque (inventário cíclico):** conferência periódica por lote — abre por categoria ou geral, conta a quantidade física e fecha para acertar o saldo (um ajuste por lote divergente), com a acurácia registrada. Ver ADR-669.
- **Time-out de posicionamento na radioterapia:** checagem por fração (paciente, região/lateralidade, plano, imobilização, imagem IGRT e dose no console); a sessão só é concluída com o time-out conforme. Ver ADR-670.
- **Consultório Médico (área própria) e duas linhas do tempo no PEP:** o Consultório vira tela separada do prontuário — fila do consultório que abre a ficha num clique, resumo clínico, evolução SOAP, documentos e conclusão do atendimento; o PEP mostra "Atendimentos agendados" e "Atendimentos anteriores" em listas distintas. Ver ADR-671.
- **Otimizações de ditado, evolução, portal e calendário:** ditado por voz com retorno ao vivo e avisos de erro; campo de evolução que cresce com o texto; portal do paciente que não vence para quem usa (renovação deslizante de 1 ano) e já sai no comprovante no ato do agendamento; visual clínico do portal/comprovante/evolução; calendário do novo agendamento navega meses anteriores (só visualização). Ver ADR-672.
- **Alergia e interação na prescrição:** a receita e a prescrição de horário conferem as alergias do prontuário, o que o paciente já usa e as interações validadas pela farmácia; alerta grave só passa com justificativa registrada. Ver ADR-675.
- **Quimioterapia oral:** tratamento em casa com entrega por ciclo (lote e baixa no estoque), contagem dos comprimidos devolvidos, adesão, ligações de acompanhamento e avaliação médica do sintoma grave antes da próxima entrega. Ver ADR-676.
- **Registro anestésico e recuperação:** avaliação pré-anestésica (ASA, via aérea, jejum), ficha da anestesia com sinais, drogas, fluidos e eventos, escala de Aldrete e alta da recuperação pelo anestesista. Ver ADR-677.
- **Interface no padrão Tasy e Amigo:** barra superior com contexto, busca, alertas e sessão, menu lateral que recolhe, filtros fixos na agenda, tabelas com cabeçalho fixo e cores de estado iguais em todas as telas, nos temas claro e escuro. Ver ADR-678.
- **Portal do paciente em cada agendamento:** o link aparece no detalhe do agendamento e vai na mensagem do WhatsApp, que ganhou saudação, hora de chegada, documentos e como remarcar. Ver ADR-679.
- **Portal nos lembretes e prontuário em nova guia:** os lembretes automáticos do WhatsApp levam o link do portal, e o prontuário, o consultório e os documentos do paciente abrem em outra guia do navegador. Ver ADR-680.
- **"Sem lembretes" respeitado:** quem pediu para não receber lembretes deixa de recebê-los de fato; o lembrete do dia mostra quem não foi avisado e não libera a vaga dele por falta de resposta. Ver ADR-681.
- **Agenda da semana:** vários profissionais lado a lado, com livres, agendados e dias bloqueados; o horário livre já abre o agendamento. Ver ADR-682.
- **Filtros e legendas da agenda:** filtro por paciente, situação, turno e legenda, ordem de chegada com tempo de espera e marcas do hospital em cores. Ver ADR-683.
- **Caixa por período:** recebimentos por forma, profissional e operador, sangrias, suprimentos e turnos entre duas datas. Ver ADR-684.
- **Consultório com chamada:** o médico chama pela própria tela, vê quem espera, o tempo de atendimento e os finalizados do dia. Ver ADR-685.
- **Ações em lote na agenda:** confirmar, registrar falta ou cancelar vários agendamentos de uma vez, com as regras e mensagens de cada um. Ver ADR-686.
- **Repetir em outros dias:** copia o agendamento por semana, quinzena, mês ou datas escolhidas, mostrando antes os horários livres. Ver ADR-687.
- **Transferência entre caixas:** o dinheiro só muda de gaveta quando o outro operador confirma, e nenhum dos turnos fecha com envio pendente. Ver ADR-688.
- **Central de ajuda:** ajuda da tela, novidades, atalhos, relatos (com a resposta) e chamados num lugar só. Ver ADR-689.
- **Reabrir turno de caixa:** só o admin, com motivo; o operador corrige, conta e fecha de novo, e a contagem anterior fica guardada. Ver ADR-690.
- **Baixa retroativa:** só o admin registra, com a data certa, um pagamento particular recebido em outro dia fora do caixa, e pode desfazer. Ver ADR-691.
- **Quem acessou o prontuário:** cada leitura fica registrada, quem não tem vínculo com o paciente informa o motivo antes de abrir, e a administração recebe avisos do que foge do padrão. Ver ADR-692.
- **Importar por planilha:** pacientes e agenda de outro sistema, em Excel ou CSV, conferidos antes de gravar. Ver ADR-693.
- **Médicos encaminhadores:** quem encaminha, quantos pacientes vieram por cada um e a carta de retorno com código de conferência. Ver ADR-694.
- **Login em duas etapas:** depois da senha, o código do aplicativo autenticador do celular; o hospital pode exigir da administração ou de todos. Ver ADR-695.
- **Cópia de segurança:** arquivo cifrado com todos os dados do hospital, para guardar fora do sistema, com teste e restauração (`scripts/copia.mjs`). Ver ADR-696.
- **Plano para queda de internet:** pacote do dia para imprimir ou guardar e lançamento em lote do que foi feito no papel. Ver ADR-697.
- **Fichas por especialidade:** o administrador monta os campos; o médico preenche e assina, e os números viram gráfico entre as consultas. Ver ADR-698.
- **Livro de medicamentos controlados (Portaria 344):** escrito pelo próprio estoque, com saldo por lote, perdas, conferência por outra pessoa e impressão. Ver ADR-699.
- **Previsão de compra:** o que comprar, quanto e até quando, pelo consumo, pela agenda, pelo prazo do fornecedor e pela validade. Ver ADR-700.
- **Checagem pela pulseira:** a enfermagem lê a pulseira e a etiqueta da dose ou da bolsa de quimioterapia (celular ou leitor); paciente, item ou horário errado não passa, e a tentativa fica registrada. O hospital pode exigir a leitura. Ver ADR-701.
- **Feridas e estomias:** medidas, foto, curativo, material do estoque, próxima troca, avisos de piora e gráfico da cicatrização. Ver ADR-702.
- **Produção por profissional:** atendimentos, faltas, tempo, receita e repasse do mês, comparados com o anterior. Ver ADR-703.
- **Mensagens pelo portal:** o paciente tira dúvidas no portal; a equipe responde numa fila com responsável, prazo e respostas prontas. Não serve para urgência. Ver ADR-704.
- **Simulador de agenda:** efeito de abrir turno, dar férias ou mudar a duração, com vagas e pacientes afetados, antes de aplicar. Ver ADR-705.
- **Descrição cirúrgica e implantes:** relato do cirurgião com texto congelado, lote e série dos implantes e busca de recolhimento. Ver ADR-706.
- **Paciente e prontuário em alta densidade:** prontuário em abas com a faixa do paciente fixa, resumo ao lado da agenda, legenda que filtra e busca por nascimento. Ver ADR-707.
- **Paciente pelo CPF ou nome:** os campos de paciente mostram o nome, com o CPF e o prontuário ao lado; a busca ignora acentos, aceita só algumas palavras e tem o prontuário como terceira opção. Atualizar a página não abre mais o aviso do navegador, o prontuário e o consultório abrem na mesma guia pelo menu, e consulta esquecida "em atendimento" aparece em "Falta concluir". Ver ADR-708.
- **Falta automática e atendimentos sem desfecho:** passou o dia e o paciente não veio, o agendamento vira falta sozinho. Quem tem sinal de que veio (senha, evolução, exame) fica numa lista para a equipe marcar realizado ou falta em lote, e a falta errada pode ser corrigida. O administrador liga, desliga e escolhe se o paciente é avisado. Ver ADR-709.
- **Recurso de negativa:** autorização negada pelo convênio vira recurso com prazo, responsável, documentos, texto para imprimir e resultado; avisa quando o prazo ameaça o tratamento. Ver ADR-710.
- **Qualidade de vida:** questionário curto e próprio pelo portal ou no consultório, curva no prontuário e fila de quem piorou. Ver ADR-711.
- **Sobrevida:** curvas de Kaplan-Meier por estádio e tumor a partir das fichas do RHC, com o último contato e a lista de quem está sem acompanhamento. Ver ADR-712.
- **Regulação SUS (SISREG):** solicitações com prazo, agendamento, baixa e devolução, vagas do mês e importação de planilha; sem integração direta. Ver ADR-713.
- **Cuidador e luto:** sobrecarga de quem cuida, com perguntas próprias e fila de revisão, e contatos programados com a família depois do óbito. Ver ADR-714.
- **Ligação após a quimio:** quem ligar entre 24 e 72 horas depois da infusão, com roteiro de sintomas; o alarme entra na fila que já existe. Ver ADR-715.
- **Medicamento de alto custo:** pedidos ao Estado, ações judiciais, doações e programas de laboratório, com documentos, prazos, saldo do paciente e aviso antes de faltar. Ver ADR-716.
- **Dose planejada e realizada:** intensidade de dose relativa por paciente e protocolo, com o motivo dos atrasos e das reduções. Ver ADR-717.
- **Resultados sem leitura:** laudos, exames de laboratório e biópsias prontos ficam na lista do médico até ele registrar a leitura e a conduta, com prazo e visão da chefia. Ver ADR-718.
- **Aproveitamento de frascos:** frascos de quimioterapia a abrir no dia, sobra até vencer, economia e descarte. Ver ADR-719.
- **Transferência entre hospitais:** pedidos de entrada e de saída, contatos, aceite, resumo clínico, transporte e tempo de espera. Ver ADR-720.
- **Preparo para cirurgia:** o que falta para cada cirurgia marcada, remédios a suspender com a data da última dose e folha de orientação do paciente. Ver ADR-721.
- **Custo por paciente:** custo, receita e resultado de cada paciente e tratamento, com planilha. Ver ADR-722.
- **Serviço social:** atendimentos da assistente social, encaminhamentos, retornos e pedidos de benefícios com documentos e prazos. Ver ADR-723.
- **Recolhimento de lote:** acha o lote de medicamento ou vacina em todo o hospital, separa o saldo, barra o uso e controla o aviso a cada paciente. Ver ADR-724.
- **Reabilitação:** fisioterapia, fonoaudiologia e terapia ocupacional com metas, sessões, reavaliação e aviso de faltas. Ver ADR-725.
- **Dimensionamento da enfermagem:** classificação diária dos internados e a equipe necessária comparada com a escala. Ver ADR-726.
- **Unidades:** várias unidades na mesma conta, com paciente e prontuário únicos e salas, leitos, agenda e acesso de cada uma. Ver ADR-727.
- **Tabela de Valores:** todos os preços numa tela, em várias tabelas, por unidade e com vigência, com reajuste simulado, planilha, porte cirúrgico, horário especial e desconto máximo por perfil. Ver ADR-728.
- **Estoque, caixa e faturamento por unidade:** saldo, mínimo, contagem, compras e livro de controlados de cada unidade, transferência de material com conferência na chegada, caixa por unidade e lote TISS com o CNES e o CNPJ dela. Ver ADR-729.
- **Comparar unidades:** atendimentos, faltas, ocupação, satisfação, receita, caixa, glosa e estoque de cada unidade lado a lado, contra o mês anterior, com aviso do que está fora do padrão e planilha. Ver ADR-730.
- **Pós-operatório:** contato da enfermagem nos primeiros dias em casa, com 10, 30 e 90 dias (implante), com sinais de alarme, conduta com prazo e notificação da infecção da ferida à CCIH. Ver ADR-731.
- **Aproveitamento do centro cirúrgico:** ocupação das salas, atraso da primeira cirurgia, troca entre pacientes, suspensões com motivo e tempo previsto x real. Ver ADR-732.
- **Reinternação em 30 dias:** taxa pelo mês da alta, análise de cada volta (planejada, ligada à anterior, evitável) e aviso na internação. Ver ADR-733.
- **Visita diária à beira do leito:** o que precisa de atenção em cada internado, a visita do dia e as metas, que continuam abertas até serem cumpridas. Ver ADR-734.
- **Prevenção de trombose no internado:** risco pelas escalas de Padua e de Caprini, risco de sangramento, decisão do médico e conferência da prescrição. Ver ADR-735.
- **Sepse no internado:** alerta pela piora dos sinais vitais, relógio da primeira hora e indicadores. Ver ADR-736.
- **Material por cirurgia:** lista padrão por procedimento e cirurgião, separação, conferência com acerto do estoque e o que sempre sobra. Ver ADR-737.
- **Preparo antes da cirurgia:** plano de exercício, nutrição, respiração e cigarro para a cirurgia grande, com conversa semanal. Ver ADR-738.
- **Glicemia no internado:** esquema de insulina prescrito, dose da faixa e hipoglicemia com conduta e nova medida no prazo. Ver ADR-739.
- **LGPD:** pedidos do titular (confirmação, acesso, correção, eliminação, portabilidade, revogação, oposição…) com protocolo e prazo de 15 dias.
  - A recepção registra e confere a identidade (titular, responsável legal ou procurador); o encarregado (admin) responde, e negar exige o fundamento.
  - Eliminação mostra a guarda obrigatória do prontuário (20 anos desde o último registro, Lei 13.787/2018); o sistema não apaga dados clínicos.
  - Consentimentos por finalidade não essencial; a oposição ao WhatsApp não essencial tira o paciente dos lembretes de cobrança.
  - Relatório do titular (JSON) com cadastro, atendimentos, compartilhamentos e histórico de acesso e alteração. Ver ADR-086.
- **NFS-e:** controle das notas fiscais de serviço emitidas no Emissor Nacional (gratuito, sem certificado digital aqui).
  - DPS com série e número próprios: particular (uma por conta paga, em nome do responsável financeiro ou do paciente) e convênio (uma por operadora no período, com as guias).
  - ISS pela alíquota configurada, ISS retido, IRRF e CSRF do convênio; a tela "Emitir" mostra os campos prontos para copiar, e o faturamento registra o número e a chave da nota.
  - Cancelamento (nota emitida só pelo admin), estorno de recebimento bloqueado com nota emitida, painel do mês e livro em CSV para o contador. Ver ADR-087.
- **Escala de plantão:** setores, turnos (início, duração e valor) e cobertura mínima por categoria profissional; o admin escala vários dias de uma vez, com prévia.
  - Recusa plantão sobreposto (em qualquer setor), repetido ou que faça mais de 24 h contínuas; descanso menor que 11 h só avisa.
  - Troca e permuta com quem pediu e o motivo; confirmação depois do início (realizado ou falta); painel de quem está de plantão agora, furos de cobertura e horas por profissional.
  - Fechamento do mês pelo faturamento: os plantões realizados com valor viram título em contas a pagar, como os honorários. Ver ADR-088.
- **Teleconsulta:** a recepção transforma uma consulta agendada em teleconsulta pelo protocolo (Jitsi gratuito; o hospital pode usar o próprio servidor).
  - O paciente recebe pelo WhatsApp um link pessoal (só o hash fica no banco), lê e aceita o termo da Resolução CFM 2.314/2022 (versão, hash do texto, nome, IP e navegador) e entra na sala, que abre 30 min antes.
  - O médico entra pela aba (a consulta passa a em atendimento) e encerra: realizada (exige o aceite e dá baixa na consulta) ou não realizada. Avisa quando não há consulta presencial com o profissional em 180 dias. Ver ADR-089.
- **Portal do paciente:** sem senha, por link pessoal (7 dias, só o hash no banco) gerado pela recepção ou pelo agente do WhatsApp; abre depois de conferir a data de nascimento (5 erros bloqueiam) e mantém uma sessão de 30 min em cookie HttpOnly.
  - O paciente vê os próximos agendamentos com o preparo, confirma presença ou cancela (mesmo prazo do WhatsApp), acompanha laudos e atendimentos de 12 meses e o que está em aberto (particular).
  - Privacidade: registra as preferências de consentimento e abre pedidos LGPD (o encarregado confere a identidade). Páginas sem script, ações com token anti-CSRF; a recepção acompanha acessos e revoga. Ver ADR-090.
  - Dados de contato: o paciente propõe atualizar WhatsApp, e-mail, 2º telefone, endereço e contato de emergência (`/portal/meus-dados`); vira uma solicitação que a recepção confere e aplica ou recusa (tela Atualizações do portal), auditada. Ver ADR-651.
  - Laudo de exame em PDF: a equipe anexa o arquivo a um exame já liberado e sem achado crítico (tela Laudo no portal); o paciente baixa pelo portal. Achado crítico não vai ao portal. Ver ADR-652.
  - Autoagendamento: o paciente marca consulta ou exame liberado ao bot num horário livre, com as mesmas regras do WhatsApp (antecedência, cobertura do convênio, carteirinha, pendência, estoque). Até 3 marcações futuras pelo portal (`portal_max_agendamentos`), sem repetir procedimento já marcado; sem vaga, entra na fila de espera. Ver ADR-095.
- **Assinatura eletrônica:** modelos de documento por hospital (TCLE e contrato particular prontos para adaptar; campos como `{{paciente.nome}}` e `{{procedimento}}`; editar o texto sobe a versão).
  - A recepção gera o documento para um paciente (e um agendamento, quando o modelo pede): o texto é preenchido e congelado com SHA-256, e o link pessoal vai pelo WhatsApp ou abre num tablet.
  - O paciente confere a data de nascimento, lê, digita o nome, diz se é o titular ou o responsável legal e assina (ou recusa com motivo); também pelo portal. Ficam data, IP, navegador e o hash da assinatura (assinatura eletrônica simples, Lei 14.063/2020); documento fechado não muda (gatilho). Comprovante em HTML. Ver ADR-091.
- **Orçamento particular:** a recepção monta a proposta (`ORC-AAAA-NNNNNN`) com procedimentos (preço particular do cadastro ou outro), itens livres (material, diária), desconto com motivo (acima de 20% só o admin), validade e condições.
  - O paciente recebe o link pelo WhatsApp, confere a data de nascimento e aceita (nome, data, IP, navegador e hash) ou recusa. O orçamento não muda depois de criado (gatilho).
  - Aceito, cada procedimento é vinculado ao agendamento e a conta particular passa a ser a parte do orçamento (desconto e itens livres rateados). Resumo com a conversão do mês. Ver ADR-094.
- **Atestado e declaração de comparecimento:** a recepção emite a partir do atendimento em andamento ou realizado. O atestado (`ATE-AAAA-NNNNNN`) sai com o médico e o CRM do atendimento, que assina e carimba, com os dias por extenso e o CID só com a autorização do paciente, até 7 dias depois. A declaração (`DEC-AAAA-NNNNNN`) traz o período da chegada ao término, para o paciente ou o acompanhante, sem citar o procedimento.
  - O texto é congelado (hash e gatilho); cancelar exige motivo. Cada documento tem um código de verificação: a empresa confere em `/verificar` (nome abreviado, sem CID). O paciente vê os seus no portal. Ver ADR-096.
- **Receituário ambulatorial:** a recepção emite a receita (`REC-AAAA-NNNNNN`) do atendimento, no dia ou no seguinte, em nome do médico do atendimento (nome e CRM), que assina à mão.
  - Tipos: simples (1 via); controle especial, listas C1/C5 da Portaria 344/98 (2 vias, 30 dias, até 60 dias de tratamento, endereços do hospital e do paciente, comprador e fornecedor); antimicrobiano, RDC 471/2021 (2 vias, 10 dias, campo da dispensação). Notificação A e B ficam no talão da Vigilância Sanitária.
  - Texto congelado (hash e gatilho), cancelamento com motivo, código de verificação em `/verificar` (a farmácia vê os itens e as quantidades) e as receitas no portal. Ver ADR-097.
- **Retorno programado:** a recepção registra, no atendimento, o retorno combinado: dias ou data, tolerância, a consulta de retorno da especialidade e o mesmo profissional por padrão.
  - A situação vem da agenda: o agendamento do mesmo procedimento cumpre o retorno, e se for cancelado ou o paciente faltar, o retorno volta para a lista. Situações: pendente, atrasado, agendado e realizado.
  - O paciente recebe pelo WhatsApp um aviso antes da data e outro (busca ativa) quando atrasa, só das 8h às 20h (`follow_up.due`, pelo pg_cron). No portal, ele marca o retorno pelo link. Ver ADR-098.
- **Painel de chamada:** senha do dia na chegada (`N012`; `P013` para o atendimento prioritário: Lei 10.048/2000 e Estatuto da Pessoa Idosa, com os 80+ antes dos demais idosos).
  - A sala chama o próximo pela prioridade e depois pelo horário marcado; dá para rechamar, marcar quem não apareceu e iniciar o atendimento junto com o agendamento.
  - A TV da recepção abre `/painel/<token>` sem login e sem script: mostra a senha e a sala, com o nome abreviado opcional, e se atualiza sozinha.
  - A tela mede a espera, e no portal o paciente vê a senha. Ver ADR-099.
- **Chegada por QR code:** a TV do painel (se o admin ligar) mostra um QR e um código de 6 letras que mudam a cada 5 minutos; o paciente lê com o celular e pega a senha pelo portal.
  - Vale para os agendamentos de hoje, de 2 h antes do horário até o fim; sem sessão, o código fica guardado e volta depois do link do WhatsApp.
  - Prioridade pelo portal só pela idade; os outros motivos a recepção marca na senha. Ver ADR-104.
- **Diário de sintomas:** depois da quimio, o paciente registra pelo portal (ou a equipe, por telefone) sintomas em 4 graus e a temperatura.
  - Regras fixas marcam o alarme: urgente (ex.: febre ≥ 37,8 °C até 21 dias após a quimio, suspeita de neutropenia febril), ligar em até 1 h; moderado, em até 24 h.
  - A aba Sintomas mostra a fila com prazo; a equipe registra a conduta. O portal avisa o paciente e mostra se a equipe já ligou. Ver ADR-105.
- **Busca ativa de faltosos:** a aba Faltosos lista as faltas dos últimos 60 dias, com quimio, radioterapia e primeira consulta em prioridade (contato em até 1 dia; as demais, em 3).
  - A recepção registra as tentativas e o desfecho ("sem contato" só depois de 3 tentativas); a falta sai da fila sozinha quando o paciente remarca o mesmo procedimento.
  - No portal, a falta recente aparece com o link de remarcar. Ver ADR-106.
- **Reunião multidisciplinar (tumor board):** pauta dos casos, participantes congelados ao abrir (ao menos 3, com 2 médicos de especialidades diferentes), conduta com consenso ou divergência registrada.
  - Casos não discutidos ficam adiados; a ata sai para imprimir e a conduta entra na linha do tempo do prontuário.
  - A conduta fica "a executar" até alguém registrar a execução; depois de 14 dias, aparece atrasada. Ver ADR-107.
- **Estadiamento e Registro Hospitalar de Câncer:** uma ficha por tumor primário, com topografia e morfologia CID-O-3, base do diagnóstico, situação na chegada, TNM e grupo, ECOG, primeiro tratamento (sugerido pela agenda) e o estado da doença ao fim dele.
  - Partindo do laudo de patologia, a ficha herda a data, a base e a morfologia; fechada, não muda (só o admin reabre).
  - Indicadores do ano (estádio, dias até o tratamento, completude) e CSV das fichas fechadas. Ver ADR-108.
- **Cuidados paliativos:** acompanhamento com objetivos do cuidado e intervalo de revisão; avaliação de sintomas pela ESAS-r e a PPS, com alerta de sintoma intenso (≥ 7) e de piora (3 pontos).
  - Diretiva antecipada de vontade registrada pelo médico (Res. CFM 1.995/2012): uma vigente, revogável com motivo, com alerta no cabeçalho do prontuário. Ver ADR-109.
- **Conciliação medicamentosa:** o farmacêutico confere os remédios de casa nas transições do cuidado (admissão, início da quimio, pronto atendimento, alta), com decisão por item, discrepância intencional ou não e a intervenção aceita ou recusada pelo médico.
  - Alertas de alergia registrada e de duplicidade; indicadores de 30 dias; no portal, "Seus remédios" mostra o que continuar e o que suspender. Ver ADR-110.
- **Farmacovigilância:** notificação de suspeita de reação adversa a medicamento (quimioterápico inclusive), com grau CTCAE, critérios de gravidade, conduta e desfecho.
  - A farmácia avalia a causalidade pelo algoritmo de Naranjo, pode registrar a alergia no prontuário e anota o protocolo do envio ao VigiMed; indicadores do ano e CSV com os campos do VigiMed. Ver ADR-111.
- **Escalas de risco:** risco de queda (Morse) e de lesão por pressão (Braden) avaliado pelo enfermeiro, com plano de prevenção obrigatório quando o risco passa de baixo.
  - Na internação, acompanhamento até a alta com reavaliação em 24 h (risco alto) ou 48 h; alerta no cabeçalho do prontuário e indicadores cruzados com as quedas e lesões notificadas. Ver ADR-112.
- **Cateter de longa permanência:** port-a-cath, PICC e tunelizado, com implante, uso e manutenção (refluxo e flush), curativo, complicações e retirada.
  - Prazo de manutenção pelo tipo (28 ou 7 dias), alertas de vencimento e de obstrução, indicadores e "Seu cateter" no portal. Ver ADR-113.
- **Pesquisa clínica:** estudos com CAAE, critérios e calendário de visitas; triagem documentada, inclusão com o TCLE na versão vigente, visitas na janela (desvio com justificativa) e eventos adversos com a comunicação do grave ao patrocinador em 24 h.
  - O prontuário avisa que o paciente está em estudo. Ver ADR-114.
- **Oncogenética:** triagem de risco hereditário com os critérios calculados (mama, ovário, pâncreas, próstata e Lynch), encaminhamento, aconselhamento pré-teste e resultado com gene, variante e parentes para testar em cascata.
  - Variante patogênica aparece no cabeçalho do prontuário; indicadores de 12 meses. Ver ADR-115.
- **Controle da dor oncológica:** plano analgésico pela escada da OMS (horário, resgate, adjuvante e laxante obrigatório com opioide) com a dose diária em equivalente de morfina oral, conversão entre opioides e reavaliação da dor com alertas (acima da meta, 3 ou mais resgates, depressão respiratória).
  - Fila de reavaliação, alertas no cabeçalho do prontuário e indicadores. Ver ADR-116.
- **Distress psicossocial:** termômetro de distress (NCCN) com a lista de problemas, com a equipe ou pelo portal; o distress significativo passa pela revisão, com os serviços sugeridos (psicologia, serviço social, nutrição, capelania, psiquiatria) e o encaminhamento até o atendimento.
  - Risco de autolesão pede encaminhamento urgente e aparece no prontuário; indicadores de 30 dias. Ver ADR-117.
- **Navegação do paciente:** caso por paciente da suspeita ao início do tratamento, com navegador(a), marcos em ordem, prazos de 30 dias (Lei 13.896/2019) e 60 dias (Lei 12.732/2012), contatos e barreiras até a resolução.
  - Alertas de prazo, barreira e contato atrasado; etapa no prontuário; indicadores de 12 meses. Ver ADR-118.
- **Oncofertilidade:** aconselhamento sobre fertilidade antes de tratamento gonadotóxico em idade reprodutiva, com o risco, a decisão, o encaminhamento ao serviço de reprodução e a preservação (método conforme o sexo).
  - Alerta com o tratamento a 14 dias sem aconselhamento; indicadores de 12 meses. Ver ADR-119.
- **Plano de sobrevivência:** ao fim do tratamento, o médico emite o plano de cuidados com os tratamentos feitos, os efeitos tardios a vigiar (sugeridos pelos agentes usados), o seguimento programado e as recomendações.
  - O paciente vê e imprime pelo portal; o emitido não muda e um novo substitui o anterior. Ver ADR-120.
- **Toxicidade por ciclo:** antes de cada ciclo de QT, o médico gradua os eventos adversos (CTCAE) e o ECOG, com o hemograma graduado sozinho, e decide liberar, reduzir, adiar ou suspender.
  - A partir do 2º ciclo, a prescrição de QT só sai com a avaliação liberando ou reduzindo (com a redução aplicada). Ver ADR-121.
- **Consentimento para quimioterapia:** termo gerado do protocolo, com as drogas, a intenção, os riscos de cada classe de droga e as alternativas, assinado pelo link eletrônico ou em papel com testemunha.
  - Antes do 1º ciclo, a prescrição de QT exige o termo assinado; revogado, impede qualquer ciclo. Ver ADR-122.
- **Rastreamento oncológico:** programas de mama, colo do útero e colorretal, com inscrição pela faixa etária, a próxima data pela classificação do exame e o alterado com encaminhamento e resultado da investigação.
  - Convocação de atrasados pelo WhatsApp, sem resultado de exame e respeitando a oposição a mensagens. Ver ADR-123.
- **Biomarcadores tumorais:** resultado estruturado de RE, RP, HER2, Ki-67, PD-L1, TMB, mutações e fusões, MSI e MMR, com a origem (laudo AP ou laboratório externo) e a interpretação automática.
  - Mostra as terapias-alvo elegíveis e as contraindicações; a prescrição de QT avisa anti-HER2 sem HER2 positivo e anti-EGFR com RAS mutado. Ver ADR-124.
- **Resposta RECIST 1.1:** lesões-alvo no exame de base e medidas a cada reavaliação; soma, variação desde a base e o nadir, resposta (RC, RP, DE, DP, NA), melhor resposta e data da progressão, com a curva. Ver ADR-125.
- **Manipulação de QT:** ordem de manipulação por droga da prescrição validada (lote e validade, diluente, volumes, estabilidade), dupla checagem por outro farmacêutico, etiqueta e descarte.
  - A enfermagem só administra a bolsa liberada e dentro da validade. Ver ADR-126.
- **Marcadores séricos:** curva de CEA, CA 125, CA 15-3, CA 19-9, PSA e AFP com o laboratório do hospital e o externo.
  - Alertas de elevação, duas altas seguidas e PSA dobrando em menos de 10 meses; ciência do médico com a conduta. Ver ADR-127.
- **Linfedema:** perimetria dos dois braços depois da cirurgia da mama, com volume, diferença e RVC, classificação (subclínico, linfedema) e estágio ISL.
  - Alertas de linfedema sem fisioterapia e de perimetria atrasada. Ver ADR-128.
- **Cardio-oncologia:** FEVE de base e ecocardiogramas seriados com antraciclina e anti-HER2, com a queda em pontos e a classificação (alerta, disfunção).
  - Com anti-HER2, a queda suspende o anti-HER2 e bloqueia a prescrição de QT até a liberação médica. Ver ADR-129.
- **Risco de trombose (Khorana):** escore antes da QT com os exames do laboratório ou informados; escore ≥ 2 pede a decisão sobre a profilaxia.
  - A prescrição de QT avisa. Ver ADR-130.
- **Profilaxia com G-CSF:** risco de neutropenia febril de cada protocolo e fatores do paciente indicam filgrastim ou pegfilgrastim, com a decisão registrada.
  - A prescrição de QT avisa. Ver ADR-131.
- **Triagem geriátrica G8:** para 70 anos ou mais antes da QT; G8 ≤ 14 indica a avaliação geriátrica ampla, com o encaminhamento e a conclusão.
  - A prescrição de QT avisa. Ver ADR-132.
- **Hepatite B antes da QT:** HBsAg, anti-HBc e anti-HBs com o risco da terapia indicam a profilaxia antiviral, o monitoramento ou a vacinação.
  - Anti-CD20 sem triagem bloqueia a prescrição de QT. Ver ADR-133.
- **Síndrome de lise tumoral:** risco pela doença e pela carga tumoral, critérios de Cairo-Bishop e profilaxia recomendada (alopurinol, rasburicase), com o plano registrado.
  - A prescrição de QT avisa. Ver ADR-134.
- **Antiemético:** risco emetogênico de cada protocolo e esquema do paciente comparado com a MASCC/ESMO, com justificativa fora da diretriz.
  - A prescrição de QT avisa. Ver ADR-135.
- **Proteção óssea:** ácido zoledrônico, pamidronato e denosumabe com avaliação odontológica, dose pelo clearance e bloqueio na hipocalcemia.
  - Suspensão por suspeita de osteonecrose. Ver ADR-136.
- **Imunoterapia (irAE):** eventos imunomediados de inibidores de checkpoint por órgão e grau, com a conduta da ASCO (manter, suspender com corticoide, descontinuar, reposição hormonal) e a resolução.
  - Evento suspenso sem resolução ou imunoterapia descontinuada bloqueia a prescrição de QT. Ver ADR-137.
- **QTc:** ECG com QTc de Fridericia, variação sobre a base, potássio e magnésio, antes de ribociclibe, trióxido de arsênio e outras drogas que prolongam o QT.
  - QTc crítico bloqueia a droga na prescrição de QT até a liberação médica. Ver ADR-138.
- **Profilaxia anti-infecciosa:** pneumocistose (SMX-TMP) e herpes (aciclovir) indicadas pelos fatores de risco, com justificativa sem o agente indicado.
  - A prescrição de QT avisa. Ver ADR-139.
- **Dessensibilização:** após reação de hipersensibilidade, protocolo de 12 passos em 3 bolsas com a dose de cada passo e o registro das sessões.
  - Reação cutânea grave contraindica a reexposição e bloqueia a prescrição de QT. Ver ADR-140.
- **Plano de ciclos de QT:** a farmácia define o intervalo e os dias de aplicação do protocolo; a recepção agenda todos os ciclos de uma vez, no horário preferido.
  - Adiar um ciclo leva os seguintes junto; encerrar cancela as aplicações futuras. Ver ADR-141.
- **Remarcação em lote:** a partir de bloqueios, da ausência de um profissional ou de uma lista, o sistema propõe novos horários sem conflito entre eles.
  - A recepção revisa, ignora o que não quiser e confirma; cada paciente é avisado. Ver ADR-142.
- **Risco de falta e confirmação ativa:** os agendamentos dos próximos dias em ordem de risco (faltas anteriores, primeira consulta, antecedência, não confirmado), com o registro das ligações.
  - A ligação confirma ou cancela o agendamento; consulta de risco alto sugere encaixe. Ver ADR-143.
- **Transporte do paciente:** TFD, ambulância ou van ligados ao agendamento, com embarque, volta, acompanhante e mobilidade.
  - Agendamento cancelado, remarcado ou com falta põe o transporte em revisão. Ver ADR-144.
- **Fila cirúrgica:** indicação com prioridade clínica e prazo-alvo, pendências pré-operatórias (exames, risco cirúrgico, autorização, consentimento) e agendamento no mapa cirúrgico pela fila.
  - Cancelamento ou falta devolve o item para "a reagendar". Ver ADR-145.
- **Cotas de vagas por convênio:** parte da agenda de consultas reservada para um convênio, o SUS, o particular ou a primeira consulta.
  - A busca de horários e o agendamento respeitam a reserva; a sobra é liberada dias antes. Ver ADR-146.
- **Sessões recorrentes:** séries de consultas ou exames em dias fixos da semana, com alteração de dias e horário e encerramento. Ver ADR-147.
- **Overbooking pelo risco de falta:** encaixe extra controlado sobre consultas não confirmadas de alto risco, só para profissionais com muitas faltas e até o limite por turno.
  - O histórico mostra se a vaga foi aproveitada ou se houve sobrecarga. Ver ADR-148.
- **Atendimento em grupo:** sessões coletivas (educação pré-quimioterapia, grupo de apoio, reabilitação) que reservam o profissional e a sala na agenda.
  - Inscrições até a capacidade, lista de espera promovida, presença e avisos pelo WhatsApp. Ver ADR-149.
- **Atraso do profissional:** a recepção registra o atraso do dia, e os pacientes ainda não atendidos recebem a nova previsão pelo WhatsApp.
  - O painel mostra a espera de cada um na recepção. Ver ADR-150.
- **Indicadores de acesso:** dias até a terceira vaga livre por profissional, ocupação da grade, faltas, cancelamentos tardios, antecedência e espera na recepção, por semana. Ver ADR-151.
- **Preferências do paciente:** dias, turno e profissional preferidos, postos primeiro na busca de horários e na remarcação em lote. Ver ADR-152.
- **Pedido de encaixe:** a recepção ou o bot pede, o médico responsável aprova com o horário ou recusa, e o paciente é avisado pelo WhatsApp. Ver ADR-153.
- **Substituição de profissional:** os agendamentos do período passam, no mesmo horário, para outro profissional da especialidade com grade livre. Ver ADR-154.
- **Reserva temporária de vaga:** o horário fica guardado por até 15 minutos enquanto o paciente confirma. Ver ADR-155.
- **Calendário do profissional:** link iCal privado, sem nome de paciente, para o Google Agenda ou o celular. Ver ADR-156.
- **Interconsulta:** pedido de parecer a outra especialidade, com prazo pela prioridade, consulta de parecer na agenda e resposta registrada. Ver ADR-157.
- **Mapa de ocupação:** mapa de calor da agenda por dia da semana e hora, com as horas mais cheias e ociosas. Ver ADR-158.
- **Regra de retorno:** retorno sem cobrança dentro do prazo do convênio ou da tabela particular, ligado à consulta de origem. Ver ADR-159.
- **Política de faltas:** com N faltas em X dias, o bot e o portal não marcam sozinhos; a recepção marca e pode liberar com um motivo. Ver ADR-160.
- **Pré-requisitos de agendamento:** o procedimento exige outro nos N dias anteriores, com aviso ou bloqueio e dispensa justificada. Ver ADR-161.
- **Necessidades de acessibilidade:** Libras, cadeira de rodas, maca e outras no cadastro, na busca, no agendamento e na lista do dia. Ver ADR-162.
- **Janela de agendamento:** antecedência mínima e máxima por procedimento ou tipo, para todos os canais ou só para o bot e o portal. Ver ADR-163.
- **Motivos de cancelamento:** lista padronizada por categoria e relatório por motivo, canal e antecedência. Ver ADR-164.
- **Limite de remarcações:** quantas vezes o bot e o portal remarcam o mesmo atendimento; depois, só a recepção. Ver ADR-165.
- **Responsável pelo paciente:** o bot reconhece o telefone do responsável, com o CPF do paciente, e as mensagens vão para ele. Ver ADR-166.
- **Consulta de resultado:** o laudo liberado abre a pendência da consulta, com prazo, até ela ser agendada. Ver ADR-167.
- **Pré-check-in:** nas 72 h antes, o paciente confirma dados, convênio e documentos pelo WhatsApp ou pelo portal; a recepção revisa as pendências. Ver ADR-168.
- **Intervalo mínimo entre exames:** regra entre procedimentos (ex.: contrastes a 48 h), que avisa ou bloqueia na busca e na marcação. Ver ADR-169.
- **Saldo de sessões autorizadas:** a guia do convênio libera N sessões; cada agendamento consome uma, e sem saldo o bot não marca. Ver ADR-170.
- **Documentos exigidos:** lista por procedimento na mensagem do agendamento e conferência na chegada. Ver ADR-171.
- **Registro de óbito:** cancela a agenda, a fila, os retornos e o portal, para as mensagens do LigaZap e bloqueia novos agendamentos. Ver ADR-172.
- **Vagas protegidas:** horários do profissional que o bot e o portal não oferecem, liberados N horas antes. Ver ADR-173.
- **Atendimento sem hora marcada:** reserva do dia com limite de vagas, senha na chegada e falta no fechamento. Ver ADR-174.
- **Taxa de falta e cancelamento tardio:** só no particular, entra na pendência financeira; recebida ou isenta pela recepção. Ver ADR-175.
- **Orientações pós-procedimento:** cuidados, sinais de alerta e contato pelo WhatsApp na baixa do atendimento; reenvio pela recepção. Ver ADR-176.
- **Limite diário por profissional:** teto por dia ou turno além da grade; o bot não oferece o turno cheio, a equipe marca com justificativa. Ver ADR-177.
- **Reativação de pacientes sem retorno:** convite pelo WhatsApp a quem não vem há N meses, com as exclusões de LGPD e óbito, e o resultado. Ver ADR-178.
- **Pontualidade e duração real:** atraso no início por profissional e duração real x prevista por procedimento, com a sugestão de ajuste. Ver ADR-179.
- **Duplicidade por especialidade:** o paciente com consulta futura na mesma especialidade não ganha outra pelo bot; a equipe marca com justificativa. Ver ADR-180.
- **Restrição de idade e sexo:** faixa etária e sexo aceitos por procedimento ou profissional; o bot pede o dado que falta. Ver ADR-181.
- **Mutirão de atendimento:** grade de um dia e convocação em lote da lista de espera pelo WhatsApp, com a adesão. Ver ADR-182.
- **Comprovante de agendamento:** código de verificação, conferência pública sem dado clínico, impressão e portal. Ver ADR-183.
- **Check-out da consulta:** retorno, exames e encaminhamentos ainda sem horário antes de o paciente sair, com o indicador. Ver ADR-184.
- **Janela de envio do WhatsApp:** lembretes e convites fora do horário esperam; o urgente sai na hora. Ver ADR-185.
- **Autorização prévia com prazo:** pedido à operadora, aviso ao paciente, resposta no financeiro e painel de risco. Ver ADR-186.
- **Avisos da agenda:** recado do profissional, da sala ou geral na busca e no agendamento (público ou interno). Ver ADR-187.
- **Destinos dos webhooks:** o administrador cadastra na aba Webhooks a URL e o segredo de quem recebe os eventos (ex.: LigaZap), sem SQL, e testa a entrega. Ver ADR-188.
- **Distribuição equilibrada:** sem profissional escolhido, a busca mostra primeiro quem tem menos agendamentos na especialidade. Ver ADR-189.
- **Limite de marcações futuras:** máximo de agendamentos futuros por paciente (total, tipo ou especialidade); o bot e o portal param no limite. Ver ADR-191.
- **Lembrete do dia:** aviso horas antes só para quem não confirmou; a recepção libera a vaga de quem não respondeu. Ver ADR-192.
- **Lembrete escalonado:** o hospital escolhe as horas de antecedência de cada lembrete de consulta/exame pelo WhatsApp (ex.: 72 e 24), em tela, em vez do padrão. Ver ADR-654.
- **Prazo para cancelar:** antecedência mínima para o paciente cancelar ou remarcar pelo WhatsApp e pelo portal, por especialidade, tipo ou geral. Ver ADR-193.
- **Liberação automática:** a vaga não confirmada até N horas antes é cancelada sozinha (com aviso antes) e volta para a agenda e a lista de espera. Ver ADR-194.
- **Fila virtual do dia:** o paciente com senha vê no portal a posição na fila da sala e a previsão de espera. Ver ADR-195.
- **Previsão de demanda:** procura semanal por especialidade projetada pela tendência, comparada às vagas livres da grade. Ver ADR-196.
- **Oferta em cascata:** a vaga liberada fica reservada para um paciente da lista de espera por vez, com prazo para responder 1 ou 2, e passa ao próximo sozinha. Ver ADR-197.
- **Agendamento em família:** horários seguidos com o mesmo profissional para 2 a 6 pessoas, marcados juntos e com um só aviso ao responsável. Ver ADR-198.
- **Convite para marcar:** a equipe libera um procedimento e o paciente escolhe o horário pelo portal até a validade. Ver ADR-199.
- **Bloqueio por débito:** débito particular acima de um valor e de um prazo barra a marcação pelo bot e pelo portal; a equipe marca com aviso; a promessa de pagamento suspende. Ver ADR-200.
- **Antecipação de consulta:** quem já está marcado pede para ser avisado de vaga mais cedo; a vaga liberada fica reservada para o pedido mais antigo e o paciente responde 1 (remarca) ou 2 (mantém). Ver ADR-201.
- **Ceder a vaga:** o paciente passa o horário para um familiar ou dependente, numa transação, sem a vaga ir para a fila. Ver ADR-202.
- **Sobreaviso do dia:** quem aceita vir com pouco aviso recebe na hora a vaga que abre no próprio dia; o primeiro a responder leva. Ver ADR-203.
- **Agenda do dia do profissional:** na véspera, o profissional recebe pelo WhatsApp a lista do dia seguinte. Ver ADR-204.
- **Troca de horário entre pacientes:** dois pacientes do mesmo procedimento trocam de horário numa só operação, com o consentimento registrado. Ver ADR-205.
- **Segunda opinião:** pedido com exames trazidos, triagem com prioridade e prazo para marcar, e aviso ao paciente. Ver ADR-206.
- **Prazo clínico na lista de espera:** data limite por paciente; quem está perto do prazo passa à frente e a equipe é avisada. Ver ADR-207.
- **Respostas às ofertas pelo WhatsApp:** o "1"/"2" do paciente às ofertas da fila, da antecipação e do sobreaviso volta ao Croft pelo LigaZap. Ver ADR-208.
- **Retorno pós-alta:** na alta do leito, a regra da especialidade abre o retorno com prazo e avisa o paciente; marcação, dispensa e reconhecimento de consulta marcada por fora. Ver ADR-209.
- **Agenda durante a internação:** na internação, as consultas futuras do paciente aparecem para decidir: manter (com transporte interno) ou liberar a vaga para a fila. Ver ADR-210.
- **Pedido de retorno de ligação:** "me liguem" pelo WhatsApp, portal ou recepção, com prazo de 24 h, até 3 tentativas e aviso quando ninguém atende. Ver ADR-211.
- **Acompanhante obrigatório:** regra por procedimento, acompanhante informado pelo bot, conferido na chegada, check-in bloqueado sem ele e lembrete na véspera. Ver ADR-212.
- **Aviso de atraso:** o paciente avisa pelo bot, portal ou recepção; dentro da tolerância o horário fica, fora dela recebe até 3 horários a partir da chegada para remarcar. Ver ADR-213.
- **Preparo confirmado:** regra por preparo, pergunta na véspera pelo WhatsApp, resposta pelo bot, portal ou recepção e check-in bloqueado sem o preparo confirmado. Ver ADR-214.
- **Precaução de contato na agenda:** o paciente em precaução da CCIH é o último da sala no dia, e a sala só recebe outro depois da limpeza terminal; salas de isolamento ficam fora. Ver ADR-215.
- **Consulta por valor crítico:** a comunicação do valor crítico do laboratório abre a consulta no prazo, com aviso neutro ao paciente, marcação no painel ou dispensa. Ver ADR-216.
- **Busca sem conflito de precaução:** a busca de horários só oferece o que a regra da precaução aceita na marcação (último horário da sala, sala reservada até a limpeza). Ver ADR-217.
- **Hora-limite do jejum:** o exame com preparo de jejum só é oferecido e marcado até a hora-limite do preparo (ou a geral). Ver ADR-225.
- **Função renal antes do contraste:** o exame com contraste checa a filtração (CKD-EPI 2021) com a creatinina do laboratório; sem ela, marca com pendência e bloqueia o check-in até a creatinina ou a liberação médica. Ver ADR-226.
- **Alergia a látex na agenda:** o alérgico é o primeiro da sala no dia e a sala fica reservada antes dele; com precaução de contato, só em sala de isolamento. Ver ADR-227.
- **Alergia a contraste:** exame com contraste para alérgico: o bot não marca, a recepção marca com pendência e o check-in espera a pré-medicação ou a dispensa médica. Ver ADR-228.
- **Segurança na ressonância:** questionário de segurança na marcação (bot, portal ou recepção); item de risco vai ao radiologista; check-in só liberado ou aprovado. Ver ADR-229.
- **Gestação e radiação:** exame com radiação ou contraste para paciente de 12 a 50 anos pede a confirmação de gestação no check-in; gestante só com liberação médica. Ver ADR-230.
- **Peso máximo do equipamento:** limite de peso por equipamento; a busca não o oferece a quem pesa mais e a marcação recusa. Ver ADR-231.
- **Diabético no jejum:** paciente com diabetes na lista de problemas, em exame com jejum, só começa até a hora-limite; a busca e a marcação respeitam. Ver ADR-232.
- **Anticoagulante no procedimento invasivo:** procedimento com risco de sangramento pede o registro do anticoagulante e, na varfarina, o INR antes do check-in. Ver ADR-233.
- **Dose de radiação acumulada:** tomografias e PET-CT acima do limite no período pedem a justificativa médica antes do check-in; o bot não marca. Ver ADR-234.
- **Lotação da sala de espera:** lugares por faixa de horário; a busca e a marcação não passam da capacidade. Ver ADR-235.
- **Suspensão de medicamentos:** remédios a suspender por preparo, aviso na marcação e conferência antes do check-in, com liberação médica. Ver ADR-236.
- **Glicemia antes do PET-CT:** medição na chegada; acima do limite, o check-in espera a liberação médica. Ver ADR-237.
- **Sedação no exame:** exame sedado só nos períodos com anestesista escalado e vaga, na busca e na marcação. Ver ADR-238.
- **Sintomas respiratórios:** triagem pelo bot ou na recepção e conduta antes do check-in. Ver ADR-239.
- **Amamentação no exame:** pergunta na marcação, orientação e hora de retomada; o check-in pede a resposta. Ver ADR-240.
- **Recuperação pós-sedação:** leitos de recuperação depois do exame sedado, na busca e na marcação. Ver ADR-241.
- **Ordem dos exames no dia:** qual exame vem antes no mesmo dia, avisando ou bloqueando. Ver ADR-242.
- **Acesso venoso difícil:** paciente marcado, chegada antecipada e registro do acesso que deu certo. Ver ADR-243.
- **Horário de chegada:** minutos antes por procedimento, no aviso da marcação e no preparo do WhatsApp; painel das chegadas. Ver ADR-244.
- **Vacina antes do PET-CT:** vacina recente avisada na marcação e ciência com o braço da injeção no check-in. Ver ADR-245.
- **Plaquetas antes da biópsia:** hemograma na validade e acima do mínimo no check-in, ou a liberação médica. Ver ADR-246.
- **Entrega do radiofármaco:** PET-CT só na janela de uma entrega com dose livre; a busca respeita. Ver ADR-247.
- **Claustrofobia na RM:** conduta combinada exigida no check-in e aviso na próxima RM. Ver ADR-248.
- **Neutropenia no exame:** neutrófilos baixos no hemograma geram aviso e as medidas de precaução no check-in. Ver ADR-249.
- **Peso no dia do PET-CT:** peso e altura medidos no check-in, com IMC e alerta de variação. Ver ADR-250.
- **Quimioterapia antes do PET-CT:** intervalo mínimo desde a última sessão na busca e na marcação. Ver ADR-251.
- **Oxigênio no exame:** paciente em oxigenoterapia só em sala com ponto de oxigênio, aviso do cilindro e painel. Ver ADR-252.
- **Paciente em diálise:** horário da sessão fora da busca e da marcação; aviso do contraste com a próxima sessão. Ver ADR-253.
- **Termo do contraste:** termo com validade, aviso na marcação e check-in bloqueado sem ele. Ver ADR-254.
- **Sala de captação do PET:** poltronas e repouso do FDG na busca e na marcação. Ver ADR-255.
- **Dose do contraste:** dose recomendada pelo peso e teto, registro no exame e justificativa acima dela. Ver ADR-256.
- **Extravasamento do contraste:** registro, retorno da enfermagem em 24 h e aviso no próximo exame. Ver ADR-257.
- **Prótese mamária na mamografia:** minutos extras no mamógrafo na busca e na marcação. Ver ADR-258.
- **Sensor de glicose:** aviso para retirar antes de RM, TC e PET-CT e conferência no check-in. Ver ADR-259.
- **Controle de qualidade do equipamento:** teste diário no check-in; reprovado sai da busca e da marcação no dia. Ver ADR-260.
- **Achado incidental:** seguimento recomendado com prazo, fechamento automático na marcação e lista de vencidos. Ver ADR-261.
- **Dupla leitura:** duas leituras concordantes ou o consenso antes da liberação do laudo. Ver ADR-262.
- **Marcapasso na RM:** dispositivo RM-condicional só em período com a cardiologia, na busca e na marcação. Ver ADR-263.
- **Bário antes da TC:** dias de espera entre o exame com bário e a tomografia (ou outra modalidade configurada), nos dois sentidos, na busca e na marcação. Ver ADR-264.
- **Isolamento pós-iodoterapia:** nenhuma marcação nos dias de isolamento depois da dose de iodo-131; lista os agendamentos para remarcar. Ver ADR-265.
- **Data da menstruação:** janela do ciclo por procedimento e a DUM da paciente, na busca e na marcação. Ver ADR-266.
- **Tatuagem recente na RM:** ressonância só depois dos dias mínimos da tatuagem; aviso nas antigas. Ver ADR-267.
- **Cafeína antes do estresse:** horas sem cafeína por procedimento, aviso na marcação e conferência obrigatória no check-in. Ver ADR-268.
- **Radiologista no contraste:** exame com contraste só dentro de um plantão de radiologista, na busca e na marcação. Ver ADR-269.
- **Exame interrompido:** cancela sem faturamento e deixa a remarcação pendente, fechada na nova marcação. Ver ADR-270.
- **Repetição de imagem:** imagens repetidas por exame e a taxa por equipamento, técnico e motivo, com meta. Ver ADR-271.
- **Laudo urgente:** prazo do laudo em horas pelo motivo (internado, pronto atendimento, pré-operatório), primeiro na fila, com painel. Ver ADR-272.
- **Distribuição de laudos:** competência por modalidade, distribuição pela menor carga, reatribuição com motivo e início pelo atribuído. Ver ADR-273.
- **Jejum da criança:** exame em jejum da criança só até a hora-limite, na busca e na marcação. Ver ADR-274.
- **Validade do pedido médico:** validade geral ou por convênio, registro do pedido e trava no check-in. Ver ADR-275.
- **Retificação de laudo:** adendo ao laudo liberado, com a comunicação da correção significativa e a taxa por radiologista. Ver ADR-276.
- **Exame anterior:** o laudo aguarda o exame trazido para comparação até o recebimento ou a dispensa. Ver ADR-277.
- **Cópia de imagens:** pedido de CD, pendrive ou link, com prazo, taxa e entrega registrada. Ver ADR-278.
- **Revisão por pares:** amostra dos laudos liberados revisada por outro radiologista, com a taxa de discordância contra a meta. Ver ADR-279.
- **Dose do exame:** dose por exame comparada ao nível de referência (DRL) do procedimento, com justificativa acima dele e o painel de medianas. Ver ADR-280.
- **Dosímetro da equipe:** leituras mensais por trabalhador, soma do ano, nível de investigação e limite anual. Ver ADR-281.
- **Hidratação no contraste:** filtração abaixo do corte exige o protocolo de hidratação antes do check-in. Ver ADR-282.
- **Tempo de laudo:** meta por modalidade, mediana e P90 por modalidade e radiologista, laudos abertos fora da meta. Ver ADR-283.
- **Protocolo do exame:** o radiologista define contraste e fases antes do dia; fila a protocolar e check-in bloqueado sem o protocolo. Ver ADR-284.
- **Correlação radiopatológica:** BI-RADS 4/5 acompanhados até a biópsia, concordância e VPP por radiologista. Ver ADR-285.
- **Lateralidade do exame:** lado informado e conferido com o paciente antes do check-in, com registro de divergência. Ver ADR-286.
- **Lote do contraste:** pacientes que receberam cada lote, recolhimento com descarte do saldo e contato dos expostos. Ver ADR-287.
- **Reação ao contraste:** reação registrada no exame vira alergia no prontuário; painel com a taxa por mil exames. Ver ADR-288.
- **Densidade mamária:** densidade da mamografia e o aviso ao paciente com mama densa. Ver ADR-289.
- **Habilitação do técnico:** habilitação por modalidade com validade e o técnico de cada exame, exigido no realizado. Ver ADR-290.
- **Preparo intestinal:** prescrição, conferência na chegada e check-in bloqueado no preparo inadequado. Ver ADR-291.
- **Desinfecção do transdutor:** desinfecção de alto nível por exame, rastreio e check-in bloqueado sem ela. Ver ADR-292.
- **Hélio da ressonância:** leituras do nível e da pressão do magneto com alertas por limite. Ver ADR-293.
- **Aventais de chumbo:** inventário dos EPIs plumbíferos, inspeção anual e retirada do reprovado. Ver ADR-294.
- **Rejeito radioativo:** decaimento por 10 meias-vidas e liberação com a medida abaixo do fundo. Ver ADR-295.
- **Angio-TC coronária:** FC alvo, betabloqueador e check-in bloqueado acima do alvo. Ver ADR-296.
- **Acompanhante na RM:** triagem de segurança de quem entra na sala do magneto. Ver ADR-297.
- **Gerador de tecnécio:** eluições com o teste de molibdênio e alumina; eluato fora do limite bloqueado. Ver ADR-298.
- **QC do ativímetro:** constância, linearidade, exatidão e geometria com periodicidade e aptidão. Ver ADR-299.
- **Contaminação radioativa:** área interditada até o esfregaço em até 3 Bq/cm². Ver ADR-300.
- **Levantamento radiométrico:** pontos por classe de área com limite, periodicidade e conduta. Ver ADR-301.
- **Fontes seladas:** inventário com a atividade pelo decaimento e teste de fuga semestral. Ver ADR-302.
- **Trabalhadora gestante:** dosímetro abdominal e limite de 1 mSv ao feto (só admin). Ver ADR-303.
- **Pureza radioquímica:** cromatografia por lote com o mínimo do kit; reprovado não é usado. Ver ADR-304.
- **Temperatura da geladeira:** leituras a cada 12 horas, excursão com conduta. Ver ADR-305.
- **Monitor de mãos e pés:** contaminação acima de 2 vezes o fundo exige descontaminação. Ver ADR-306.
- **Aquecedor de contraste:** estufa de 35 a 40 °C e prazo do frasco aquecido. Ver ADR-307.
- **Preparo da iodoterapia:** dieta, TSH e beta-hCG conferidos; a dose de iodo-131 pode exigi-lo. Ver ADR-308.
- **Dose administrada:** seringa menos resíduo, desvio da prescrita e o QC do ativímetro. Ver ADR-309.
- **Dose pediátrica:** cálculo pelo cartão da EANM com a atividade mínima. Ver ADR-310.
- **Treinamento em radioproteção:** equipe exposta com treinamento anual e vencimentos. Ver ADR-311.
- **Terapia com Lu-177:** ciclos de PSMA e DOTATATE com exames pré-ciclo, intervalo e máximo. Ver ADR-312.
- **Alta radiológica:** taxa a 1 m abaixo do limite do serviço e orientações entregues. Ver ADR-313.
- **Simulado de emergência:** simulado anual do plano de emergência e as ações corretivas. Ver ADR-314.
- **Autorizações CNEN:** autorização, supervisor e licenças com validade e renovação. Ver ADR-315.
- **Contenção mecânica:** prescrição de 24 horas, reavaliação a cada 2 horas e o encerramento. Ver ADR-316.
- **Resíduos de saúde:** pesagem por grupo e setor (PGRSS) e as coletas com o MTR. Ver ADR-317.
- **Água da hemodiálise:** bactérias, endotoxina e cloro com nível de ação e limite. Ver ADR-318.
- **Gases medicinais:** inspeção diária da central de oxigênio e o abastecimento. Ver ADR-319.
- **Grupo gerador:** testes semanais sem carga e mensais com carga. Ver ADR-320.
- **Potabilidade da água:** limpeza semestral e análise mensal dos reservatórios. Ver ADR-321.
- **Cirurgia segura:** checklist da OMS em três fases, na ordem e completo. Ver ADR-322.
- **Balanço hídrico:** entradas e saídas, saldo do período e alertas. Ver ADR-323.
- **Escala de Glasgow:** avaliação neurológica seriada com alerta de queda e pupilas. Ver ADR-324.
- **NEWS2:** escore de alerta precoce com o risco, a conduta e a próxima aferição. Ver ADR-325.
- **Cateter vesical:** bundle diário de prevenção de infecção urinária e a retirada. Ver ADR-326.
- **Aprazamento da medicação:** horários, checagem, atraso e dupla checagem da alta vigilância. Ver ADR-327.
- **Hemoculturas:** coleta com 2 pares antes do antibiótico, resultado e taxa de contaminação. Ver ADR-328.
- **Ventilação mecânica:** bundle diário de pneumonia, dias de ventilação e conformidade. Ver ADR-329.
- **Nutrição parenteral:** calorias, TIG, osmolaridade, validação farmacêutica e glicemia. Ver ADR-330.
- **AVC e infarto:** tempos porta-exame e porta-agulha, janela da trombólise e metas. Ver ADR-331.
- **Morte encefálica e doação:** pré-requisitos, exames com intervalo, conclusão e notificação à central. Ver ADR-332.
- **Notificação compulsória:** prazo imediato ou semanal e o número do SINAN. Ver ADR-333.
- **Comissão de óbitos:** revisão em 30 dias com classificação, fatores e recomendações. Ver ADR-334.
- **Revisão de prontuários:** conformidade por item e por profissional. Ver ADR-335.
- **Credenciamento do corpo clínico:** documentos, privilégios, validade de 2 anos e suspensão. Ver ADR-336.
- **Educação continuada:** colaboradores, treinamentos, presença e horas em 12 meses. Ver ADR-337.
- **Saúde ocupacional:** ASO anual e as vacinas da equipe. Ver ADR-338.
- **Acidente com material biológico:** risco, PEP em até 72 h e acompanhamento sorológico. Ver ADR-339.
- **PMOC (climatização):** filtros, preventiva e análise do ar com os limites da Anvisa. Ver ADR-340.
- **Controle de pragas:** certificado da empresa e avistamentos até a resolução. Ver ADR-341.
- **Extintores e brigada:** inspeção, recarga, teste hidrostático, treinamento e simulado. Ver ADR-342.
- **Plano de alta hospitalar:** necessidades desde a internação e alta com pendência justificada. Ver ADR-343.
- **Transporte interno:** risco e acompanhante, saída, chegada e meta de espera. Ver ADR-344.
- **Pedidos da conversa do WhatsApp:** link do portal, código de indicação e resposta à falta pelo LigaZap. Ver ADR-345.
- **Integração com o LigaZap sem passos manuais:** o LigaZap lê a configuração do conector sozinho. Ver ADR-346.
- **Limites clínicos numa aba só:** os limites das regras da agenda com o valor em vigor, alteração com histórico e auditoria. Ver ADR-347.
- **Navegação por módulos e licenciamento (ADR-480):**
  - Menu por seções (Início, Atendimento, Clínico, Apoio e logística, Gestão financeira, Configurações) a partir de uma fonte única (`public/navegacao.js`).
  - Roda com 11 módulos e página de cada módulo (`#/modulo/<id>`); Meu dia em `#/meu-dia`; caminho e Relacionados em cada tela.
  - Planos Clínicas, Hospitais, Hospitais com Centro Cirúrgico e Hospitais Oncológicos; módulo fora do plano com cadeado e página "Módulo não contratado".
- **Plano do hospital na API (ADR-502):** `tenants.licenses.plano` (Clínicas, Hospitais, Hospitais com Centro Cirúrgico, Hospitais Oncológicos); módulos fora do plano respondem 402 `PLANO_NAO_CONTRATADO`; só a plataforma muda o plano.
- **Menu enxuto com Início único (ADR-501):**
  - Início junta o Meu dia e a roda de módulos; `#/meu-dia` leva a `#/inicio#meu-dia`.
  - Busca única "Buscar tela ou paciente" (Ctrl K); vazia, mostra as últimas 5 telas e os favoritos.
  - Rodapé numa linha com menu do usuário para cima (conta, novidades, preferências, tema, senha e sair).
- **Celular, diálogos e teclado (ADR-521):** as ~330 telas no celular (sem rolagem lateral, toque de 24 px), o primeiro diálogo de cada tela pelo teclado e o tempo de abertura, no CI.
- **CI mais rápido (ADR-522):** o teste de tela em 4 jobs paralelos e execuções antigas do PR canceladas.
- **Início com os módulos (ADR-523):** a roda de módulos é a página inicial, com os alertas do dia numa faixa; o Meu dia virou tela própria.
- **Painel de atalhos (ADR-524):** coluna recolhível à direita com as telas da área e as usadas junto, com ícone e pendências.
- **Cadastro completo do paciente (ADR-525):** nome da mãe, sexo, raça/cor, endereço com busca pelo CEP, segundo telefone e contato de emergência; o sistema aponta o que falta.
- **Aviso de duplicidade (ADR-526):** nome parecido com o mesmo nascimento, ou o mesmo telefone, antes de cadastrar.
- **Cadastro rápido no Novo agendamento (ADR-527):** cadastra sem sair da tela, e o paciente já fica escolhido.
- **Ficha do paciente (ADR-528):** cabeçalho fixo com alergias e pendências, e abas Dados, Agendamentos, Documentos e Financeiro.
- **Próximos horários livres (ADR-529):** os 5 primeiros horários da busca, para agendar em um clique.
- **Resumo antes de confirmar (ADR-530):** paciente, quando, quem, onde, pagamento e preparo; depois, a mensagem pronta para o WhatsApp.
- **Histórico com filtros (ADR-531):** período, linha do tempo e impressão em PDF.
- **Indicadores do paciente (ADR-532):** realizados, faltas, taxa de faltas, último e próximo atendimento; aviso de quem falta muito.
- **Encaixe na grade do médico (ADR-533):** No Novo agendamento, o botão Encaixe só fica ativo com o médico escolhido e um dia (hoje ou futuro) marcado no calendário.
- **Unificar cadastros duplicados (ADR-534):** `POST /patients/:id/unificar` (admin), com o duplicado e o motivo (10 a 500 caracteres).
- **Foto do paciente (ADR-535):** Foto pela câmera do computador (`getUserMedia`; `Permissions-Policy: camera=(self)`) ou por arquivo, reduzida no navegador para JPEG de até 480 px.
- **Documentos digitalizados (ADR-536):** Aba Documentos da ficha com anexos (PDF ou imagem até 2 MB; assinatura do arquivo conferida no servidor; imagens grandes reduzidas no navegador).
- **Pré-cadastro por link (ADR-537):** A recepção gera um link (`/portal/cadastro/<token>`, 7 dias); só o hash do token é guardado.
- **Alertas do paciente (ADR-538):** `patient_flags` com tipos fixos (intérprete, libras, cadeira de rodas, maca, risco de queda, prioridade legal, acompanhante obrigatório, comportamento, outro com nota); um ativo por tipo.
- **Pulseira e etiquetas (ADR-539):** Na ficha, Mais › Pulseira e etiquetas abre uma página para imprimir: pulseira (25 mm) e 6 etiquetas 90 × 30 mm com nome, nascimento, prontuário, convênio, faixa de ALERGIA e código de barras Código 39 do prontuário, desenhado em SVG no próprio navegador (sem biblioteca).
- **Elegibilidade do convênio (ADR-540):** `GET /patients/:id/elegibilidade` confere convênio inativo, plano e carteirinha, validade vencida ou a vencer em 30 dias, carteirinha digitalizada e a cobertura do procedimento (`evaluateCoverage`); resultado elegível, atenção ou inelegível.
- **Atalhos de teclado da recepção (ADR-541):** Alt+N novo agendamento, Alt+P pacientes, Alt+F ficha e Alt+H histórico do paciente escolhido, Alt+A agenda, Alt+E encaixe, Alt+I pré-cadastro e ? para a lista. Funcionam fora dos campos de texto e não usam Ctrl (atalhos do navegador).
- **Linha do tempo na ficha (ADR-542):** Aba Linha do tempo: agendamentos, documentos emitidos, anexos, alertas, conferências de elegibilidade e alterações do cadastro (auditoria), do mais novo ao mais antigo (`GET /patients/:id/linha-do-tempo`), incluindo os cadastros unificados.
- **Responsáveis na ficha (ADR-543):** Aba Responsáveis da ficha usa a API existente (`/guardians/patient`, `POST /guardians`, `/guardians/:id/revoke`): lista, novo responsável e revogação com motivo.
- **Produtividade da recepção (ADR-544):** Tela de admin Produtividade da recepção (`GET /reception/productivity`, até 92 dias), calculada pela auditoria: agendamentos, remarcações, confirmações, check-ins, cancelamentos, cadastros e atualizações por atendente, e a média entre o horário marcado e o check-in.
- **Cadastros incompletos (ADR-545):** Tela Cadastros incompletos (`GET /patients-incomplete?dias=`): pacientes com agendamento nos próximos 3 a 30 dias e o que falta (nome da mãe, sexo, raça/cor, endereço, CPF, carteirinha de convênio), com atalho para a ficha.
- **Totem de autoatendimento (ADR-546):** Tela **Totens de autoatendimento** (admin): `POST /kiosks` cria o link `/totem/<token>` mostrado uma vez (o banco guarda só o hash, como no painel da TV); `POST /kiosks/:id/revoke` desliga. Página pública sem script e sem login: CPF (ou o prontuário lido do QR do cartão por um leitor USB) e data de nascimento; acha o agendamento de hoje e gera a senha (`gerarSenha`, canal `totem`), a partir de 2 h antes do horário; se já tinha senha, mostra a mesma. Mostra só o primeiro nome, a senha, a sala e o horário; nascimento errado responde como "não encontrado". 8 erros em 10 minutos travam o totem (429). A tela volta ao início sozinha.
- **Ficha de atendimento impressa (ADR-547):** `GET /appointments/:id/faa` (equipe): página A4 com paciente, alergias, alertas, convênio/guia, protocolo em código de barras e campos em branco (queixa, exame, conduta, CID) e assinaturas. Botão **Ficha de atendimento** nas ações do agendamento e no detalhe; a impressão é auditada (`faa_impressa`).
- **Cartão do paciente (ADR-548):** `GET /patients/:id/cartao` (recepção e admin): cartão 85,6 × 54 mm, frente e verso, com nome, prontuário, nascimento, convênio e um QR com o prontuário. Item **Cartão do paciente** no menu Mais da ficha; o portal do paciente mostra o mesmo QR ("Meu cartão"). O QR é lido no totem (ADR-546). Impressão auditada (`cartao_impresso`).
- **Varredura de cadastros duplicados (ADR-549):** Tela **Cadastros duplicados** (admin, `GET /patient-duplicates?busca=`): pares com o mesmo CNS, nome parecido com o mesmo nascimento ou nome parecido com o mesmo telefone; força alta, média ou baixa (baixa quando os CPFs diferem) e sugestão de qual fica (o mais antigo e com mais agendamentos). **Unificar** usa a unificação existente (ADR-534); **Não é duplicado** (`POST /patient-duplicates/dismiss`, com motivo, auditado) tira o par da lista para sempre (`patient_duplicate_dismissals`).
- **Agenda do médico impressa (ADR-550):** Botão **Imprimir** na grade do dia do prestador (Novo agendamento): abre a grade como está na tela (hora, situação, paciente, prontuário, idade, serviço, convênio) com uma coluna para anotações; gerada no navegador, sem rota nova.
- **Carteirinhas a vencer (ADR-551):** Tela **Carteirinhas a vencer** (`GET /insurance-cards/expiring?dias=`): pacientes agendados nos próximos 7 a 90 dias com carteirinha vencida, sem validade, vencendo antes do atendimento ou até 30 dias depois; número mascarado. Botão **WhatsApp** com a mensagem pronta (link wa.me, envio manual, sem evento novo no LigaZap) que registra o aviso na ficha (`POST /patients/:id/mensagens`); quem recusou mensagens não essenciais (LGPD) não tem o botão.
- **Preferências de contato (ADR-552):** Aba **Contato** na ficha (`GET/PUT /patients/:id/contato`): canal preferido, melhor horário, observação e "não quero lembretes", junto com os consentimentos da LGPD (registráveis ali mesmo). O filtro está no banco: um gatilho em `webhook_outbox` descarta os lembretes automáticos (véspera, do dia, do acompanhante, retorno e pós-atendimento) de quem pediu, inclusive os do pg_cron, e registra cada um em `patient_message_suppressions`; confirmações e avisos de mudança seguem.
- **Comunicações na ficha (ADR-553):** Aba **Comunicações** na ficha (`GET /patients/:id/comunicacoes`): mensagens automáticas (com a situação na fila: na fila, enviada, falhou), as não enviadas por preferência, as manuais (carteirinha, aniversário) e as respostas do paciente, incluindo cadastros unificados. `webhook_outbox` ganha `patient_id`, preenchido pelo gatilho a partir do payload.
- **Termos assinados na ficha (ADR-554):** Aba **Termos** na ficha (`GET /patients/:id/termos`): consentimentos da LGPD, documentos para assinatura, termos de quimioterapia e de contraste, com situação, canal, código e validade.
- **Aniversariantes (ADR-555):** Tela **Aniversariantes** (`GET /birthdays?periodo=hoje|semana`): pacientes atendidos nos últimos 2 anos (sem óbito ou unificados), com a idade e uma mensagem pronta; 29/02 cai em 28/02 nos anos comuns. Quem recusou campanhas (LGPD) não aparece; quem recusou mensagens não essenciais não tem o botão WhatsApp. O envio é manual e fica registrado na ficha.
- **Qualidade do cadastro (ADR-556):** Tela **Qualidade do cadastro** (admin, `GET /reception/registration-quality?de=&ate=`, até 92 dias): por atendente, cadastros novos, quantos estão completos hoje, sem CPF, que viraram duplicados e que outra pessoa corrigiu em até 30 dias.
- **Chamada por voz no painel (ADR-557):** Painel com **voz** (`voz` na criação, `POST /queue/panels/:id/voice` pelo admin): a TV carrega `/painel-voz.js`, script do próprio sistema (a CSP não aceita inline), no lugar do meta refresh.
- **Chegada espontânea (ADR-558):** Em Novo agendamento, **Chegou sem agendamento** (recepção; médico e dia de hoje escolhidos): `POST /queue/walk-in` cria o encaixe no próximo múltiplo de 5 minutos, com o motivo "Chegada sem agendamento", e já gera a senha (`queue_tickets.walk_in`).
- **Alerta de espera longa (ADR-559):** `queue_wait_limits`: padrão do hospital (sem configuração, 30 min) e, se quiser, por sala (5 a 240 min); `GET/PUT /queue/wait-limits` (admin altera).
- **Senha impressa (ADR-560):** `GET /queue/tickets/:id/impressao`: ticket de 80 mm (senha, prioridade, sala, horário, chegada). Cada impressão soma em `printed_count` e é auditada (`senha_impressa`, com a via); da segunda em diante sai "2ª via".
- **Paciente estrangeiro (ADR-561):** Campos `documento_tipo` (passaporte, RNE/CRNM, outro), `documento_numero` (maiúsculas, 3 a 30 caracteres) e `nacionalidade`; o CPF passa a ser opcional só com o documento.
- **Origem do paciente (ADR-562):** Campos `origem` (indicação médica, convênio, paciente ou familiar, site, redes sociais, busca, WhatsApp, outro hospital, evento, outro) e `origem_detalhe` (quem indicou).
- **Carências do convênio (ADR-563):** `insurer_waiting_periods`: convênio, plano (opcional), tipo (todos, consulta, exame, cirurgia, infusão) e dias (1 a 730); tela **Carências do convênio** (admin cadastra e desativa; não apaga).
- **Atraso do médico (ADR-564):** `professional_delays`: o atraso de hoje por profissional (5 a 300 min, um em aberto por dia; informar de novo atualiza); tela **Atraso do médico** (recepção e admin).
- **Kit da primeira consulta (ADR-565):** `first_visit_kits`: texto geral e, se quiser, por especialidade (o da especialidade substitui); tela **Kit da primeira consulta** (admin escreve).
- **Pesquisa na saída pelo totem (ADR-566):** Pesquisa por totem (`POST /kiosks/:id/survey`, admin): a tela inicial mostra "Avalie a recepção"; `/totem/<token>/avaliar` tem 5 carinhas (formulário, sem script).
- **Ligações recebidas (ADR-567):** `reception_calls`: motivo (agendar, remarcar, cancelar, confirmar, dúvida, resultado, financeiro, reclamação, outro), desfecho (resolvido, agendou, remarcou, cancelou, retornar, transferido, sem solução), paciente e agendamento opcionais (pelo protocolo), nome, duração e observação.
- **Modelos de mensagem (ADR-568):** `message_templates` (admin): nome único, categoria e texto com {nome}, {data}, {hora}, {medico}, {servico}, {sala}, {protocolo} e {hospital}; variável desconhecida → 400.
- **Mapa de salas do dia (ADR-569):** `GET /room-map?dia=`: as grades (schedule_templates) do dia por sala, com profissional, especialidade, tipo, agendados e bloqueios; o turno de agora em destaque.
- **Pacientes que não chegaram (ADR-570):** `GET /appointments-not-arrived?minutos=15` (5 a 180): agendamentos de hoje, agendado ou confirmado, cujo horário passou da tolerância sem senha ativa; teleconsulta fica de fora.
- **Histórico do cadastro (ADR-571):** `GET /patients/:id/registration-history`: cadastro, alterações (campo a campo, de e para), contato conferido, restrição e unificação, a partir da auditoria; CPF e telefones já são gravados mascarados.
- **Documentos do atendimento (ADR-572):** `procedure_required_docs` (admin): documentos por procedimento, obrigatório ou "se tiver".
- **Contato conferido (ADR-573):** `patients_data.contact_checked_at/by`: `POST /patients/:id/contact-checked` (recepção e admin), auditado.
- **Agendamento restrito à equipe (ADR-574):** `patients_data.booking_restricted` com motivo (5 a 300), quem e quando; `POST /patients/:id/booking-restriction` (recepção e admin), auditado.
- **Guichês da recepção (ADR-575):** Etapa opcional por hospital (`reception_desk_settings`, admin, exige um guichê ativo). Ligada, a senha nasce com `desk_stage = guiche`; desligada, nada muda.
- **Tempo de permanência (ADR-576):** `GET /reports/length-of-stay?de=&ate=` (admin, até 92 dias): espera até a primeira chamada, atendimento (início até checkout ou "realizado") e permanência total, média e mediana, por dia e por médico.
- **Espera por horário (ADR-577):** `GET /reports/wait-by-hour?de=&ate=` (admin, até 184 dias): espera média da chegada à primeira chamada por dia da semana e hora da chegada, com a pior combinação; mapa de calor na tela.
- **Posição na senha impressa (ADR-578):** A senha impressa mostra quantas pessoas há antes e a espera estimada, com a regra da fila virtual ativa. Correção: a fila virtual só conta a senha liberada do guichê (ou sem etapa de guichê).
- **Trocar a senha de sala (ADR-579):** `POST /queue/tickets/:id/transfer {sala_id, motivo}` (recepção, admin): só senha aguardando ou ausente, de hoje; mesma sala → 422 MESMA_SALA. Mantém código, chegada e prioridade; conta as transferências (`transfer_count`) e zera o aviso de vez; o agendamento não muda. Botão "Trocar sala" na fila.
- **Avisos na TV (ADR-580):** Tabela `panel_notices`: texto (até 160), TV (ou todas), início e fim (até um ano), ativo. `GET/POST /panel-notices`, `POST /panel-notices/:id/deactivate` (admin cria e desativa). O painel mostra os avisos do dia numa faixa fixa abaixo do cabeçalho (sem rolagem: a TV se atualiza a cada poucos segundos).
- **Aviso de vez pelo WhatsApp (ADR-581):** Configuração `queue_turn_notice_settings` (admin): ligado e quantas senhas antes (1 a 10, padrão 3). Quando a fila da sala anda (chamada, liberação do guichê, transferência), quem tem essa quantidade ou menos à frente recebe `queue.turn_near` uma vez (`turn_notified_at`). A mensagem traz só o primeiro nome, a senha e a sala; é urgente (não espera a janela de envio).
- **Passagem de turno (ADR-582):** Tabela `reception_handovers`: recados, foto da fila no momento (aguardando, no guichê, chamados, ausentes, ligações a retornar, não chegaram, cortesias pendentes, atrasos de médico), ciência. `GET/POST /reception-handovers`, `POST /reception-handovers/:id/ack` (recepção e admin); quem passou não dá ciência (422 MESMA_PESSOA); ciência dupla → 409.
- **Pendências de amanhã (ADR-583):** `GET /appointments-pending-issues?dia=&profissional_id=` (equipe; padrão: amanhã): agendados e confirmados com não confirmado, cadastro incompleto, carteirinha vencida, guia pendente ou negada, documento obrigatório não entregue (ADR-572), débito e falta de WhatsApp. Só os que têm pendência, com o total por tipo.
- **Faltas por dia e hora (ADR-584):** `GET /reports/no-show-by-hour?de=&ate=` (admin, até 366 dias, fim limitado a hoje): taxa de falta (faltou ÷ realizado, falta e em atendimento) por dia da semana e hora marcada, com a pior combinação (mínimo 5 atendimentos); mapa de calor.
- **Cortesia com aprovação (ADR-585):** Tabela `courtesy_requests`: pedido para conta particular em aberto (`particular_pendente`, valor > 0), com motivo; um pendente por conta (409). `GET/POST /courtesy-requests` (recepção, faturamento, admin); `POST /courtesy-requests/:id/decide {aprovar, observacao}` só o admin; quem pediu não decide (403 MESMA_PESSOA); negar exige motivo. Aprovada: a conta fica com valor zero, desconto total com "Cortesia aprovada: motivo" e situação `particular_pago`; se a conta mudou, 409.
- **Encerrar a fila do dia (ADR-586):** `GET /queue/day-close?dia=` (equipe): as senhas em aberto ou, depois, as encerradas. `POST /queue/day-close {dia?, motivo}` (recepção e admin): hoje ou dia passado (futuro → 422); as senhas aguardando, chamadas ou ausentes viram canceladas com "Fila encerrada: motivo" e a marca `day_closed`; quem está em atendimento não muda. Uma vez por dia (409); o dia encerrado não aceita senha nova (409 FILA_ENCERRADA), com a mesma trava da emissão.
- **Ausente automático (ADR-587):** `GET/PUT /queue/rules {ausente_apos}` (admin): 2 a 10 chamadas, ou desligado. Rechamar a senha que já teve esse número de chamadas a marca como ausente (`auto_absent`), sem chamar de novo; chamar o próximo da sala faz o mesmo com quem chegou ao limite naquela sala. A volta à fila pela recepção tira a marca.
- **Senha no celular (ADR-588):** A senha impressa traz um QR com `/senha/<código>`: 16 caracteres aleatórios (80 bits), criados na primeira impressão e mantidos na 2ª via. A página é pública, sem script e com `Cache-Control: no-store`; mostra a senha, a sala, a situação e, aguardando, quantas pessoas há antes e a espera (fila virtual, ADR-195). Não mostra nome nem procedimento. A função `queue_ticket_lookup` (SECURITY DEFINER, só `ligasystem_app`) acha a senha de hoje ou de ontem de hospital ativo.
- **Espera estimada na TV (ADR-589):** `POST /queue/panels/:id/wait {ativo}` (admin) liga por painel (`call_panels.show_wait`). A TV mostra, por sala com gente aguardando, a média da chegada à 1ª chamada das chamadas da última hora (mínimo 2).
- **Pausa do guichê (ADR-590):** Tabela `reception_desk_pauses`: motivo (intervalo, almoço, reunião, suporte, outro com observação), início e fim; uma pausa aberta por guichê. `POST /queue/desks/:id/pause` e `/resume` (recepção, farmácia, admin); `GET /queue/desk-pauses?dia=`, com as pausas e os minutos do dia por guichê. O guichê em pausa não chama (409 GUICHE_EM_PAUSA).
- **Recado ao consultório (ADR-591):** Tabela `room_messages`: sala, senha de hoje (opcional), texto (até 300), urgente, leitura e resposta. `GET/POST /room-messages`, `POST /room-messages/:id/read` e `/reply` (equipe); resposta única (409). Na lista, os urgentes não lidos ficam no topo.
- **Fila do caixa (ADR-592):** `GET /cashier-queue` (recepção, faturamento): quem terminou o atendimento hoje e tem conta particular em aberto, pela ordem de saída, com a senha e o valor. `POST /queue/tickets/:id/cashier-call {caixa_id}`: só com o próprio turno aberto naquele caixa (409 CAIXA_FECHADO) e conta em aberto de atendimento realizado (422); a TV sem filtro de sala mostra "Senha, Caixa". O recebimento continua na tela do Caixa.
- **Escala dos guichês (ADR-593):** Tabela `reception_desk_shifts`: guichê, dia, turno (manhã, tarde, noite) e pessoa; um por guichê e turno, e a pessoa em um guichê por turno (409). `GET /reception-desk-roster?de=&ate=` (equipe, até 31 dias) com a grade e os turnos abaixo do mínimo; `POST` e `/:id/remove` (admin); `PUT /reception-desk-roster/coverage {minimo}`. Não se escala dia passado (422).
- **Remarcar pela tela (ADR-594):** Ação "Remarcar" no agendamento agendado ou confirmado (grade do dia, lista e detalhes), menos cirurgia (mapa cirúrgico). `GET /appointments/:id/reschedule-options?de=&mesmo_profissional=sim|nao&periodo=manha|tarde|qualquer` (recepção e admin): até 12 horários livres do mesmo serviço em 30 dias, 4 por dia, sem o horário atual. A janela mostra os horários, os filtros e o motivo; a remarcação usa a rota de sempre (o horário antigo volta à agenda e a autorização é aproveitada).
- **Ações nos detalhes do agendamento (ADR-595):** A janela de detalhes ganha os botões das ações do papel (confirmar, chegada, check-in, remarcar, reagendar, falta, cancelar, desfazer), os mesmos da grade (função `acoesDe`).
- **Reagendar falta ou cancelamento (ADR-596):** `POST /appointments/:id/rebook {slot_token, motivo}` (recepção e admin) para a falta ou o cancelamento: novo agendamento com `rescheduled_from` = original, convênio, plano e guia do original. O original continua falta ou cancelado (histórico e indicadores). Um reagendamento por agendamento (409 JA_REAGENDADO). As opções vêm da mesma rota da remarcação (modo "reagendar"). Auditoria `reagendamento_de_falta` ou `reagendamento_de_cancelamento`.
- **Desfazer engano no dia (ADR-597):** `POST /appointments/:id/undo {motivo}` (recepção e admin), só no dia do agendamento (422 FORA_DO_DIA). Falta: o mesmo horário volta como novo agendamento ligado ao original (refaz financeiro e reservas pelo núcleo da agenda, mesmo com a hora já passada); o original vira "reagendado" com o motivo e a taxa de falta pendente fica isenta. Horário já ocupado → 409 HORARIO_OCUPADO. Check-in: volta para confirmado (se tinha confirmação) ou agendado, sem o início; a senha em atendimento volta a aguardar. Cirurgia e infusão iniciada ficam de fora (422). Auditoria `falta_desfeita` e `checkin_desfeito`.
- **Senha pelo WhatsApp (ADR-598):** Regra `queue_rules.whatsapp_ticket` (admin, `PUT /queue/rules {senha_whatsapp}`), desligada por padrão. Com a regra ligada e o WhatsApp no cadastro, a senha emitida (recepção, portal ou totem) gera o evento `queue.ticket_issued` com a senha, a sala e o link da senha no celular (ADR-588), sem o procedimento. O evento é urgente (não espera a janela de envio). Auditoria `senha_whatsapp`.
- **Chamada assistida (ADR-599):** `POST /queue/tickets/:id/assisted {tipo|null, obs}` (recepção e admin): visual, auditiva, mobilidade, cognitiva ou outro (com observação). A senha aparece com a marca na fila e a chamada avisa a recepção para buscar o paciente pessoalmente.
- **Volta à sala (ADR-600):** `POST /queue/tickets/:id/return {motivo, sala_id?}` (recepção, farmácia e admin), só para a senha em atendimento com o atendimento aberto. A senha volta a aguardar (na mesma sala ou em outra) e o "chamar próximo" chama quem voltou antes dos demais. Conta as voltas e guarda o motivo; auditoria `volta_a_sala`.
- **Espera dos prioritários (ADR-601):** `GET /queue/priority-wait?de=&ate=&limite=` (recepção e admin, até 31 dias): espera até a 1ª chamada dos prioritários e dos demais por dia e sala, com média, p90 e quantos passaram do limite. Dia e sala em que o prioritário esperou mais que os demais ficam em destaque.
- **Presença dos médicos (ADR-602):** Tabela `professional_presence` (médico e dia, uma por dia): chegada e saída com quem registrou. `GET /professional-presence?dia=` (equipe): médicos com agenda no dia, o 1º e o último horário e a situação (presente, atrasado, saiu, aguardando, não veio); `POST {profissional_id, acao: chegada|saida}` (recepção e admin), só hoje (409 para repetição).
- **Desistências da fila (ADR-603):** `POST /queue/tickets/:id/give-up {motivo, obs?}` (recepção e admin): demora, passou mal, outro compromisso, outro serviço, saiu sem avisar ou outro. A senha é cancelada com o motivo e o agendamento ativo é cancelado sem taxa (o horário volta e a fila de espera é avisada). `GET /queue/give-ups?de=&ate=`: taxa por dia e sala, motivos com a espera média até desistir e a lista.
- **Atendimentos de balcão (ADR-604):** Tabela `counter_services`: tipo, observação, paciente e guichê opcionais, quem atendeu. `POST /counter-services` e `GET /counter-services?de=&ate=` (equipe, até 31 dias): total, por tipo, por hora e por atendente, com os últimos registros. A tela tem um botão por tipo para registrar em um clique.
- **Abertura de grade (ADR-605):** Assistente simples: médico, sala, dias da semana, das/até, intervalo, vigência e procedimentos opcionais. `POST /schedule-grid/preview` mostra os horários de cada dia, o total por semana e a sobreposição (mesmo médico ou mesma sala no mesmo horário). `POST /schedule-grid` cria um bloco por dia, ligados por `grid_group`; sobreposição → 409 `GRADE_SOBREPOSTA`. Vigência no passado → 422. `PATCH /schedule-grid/:id` ajusta horário, intervalo, sala, procedimentos ou WhatsApp; `POST /schedule-grid/:id/end` encerra um dia ou o grupo inteiro; `POST /schedule-grid/copy` copia a grade vigente de outro médico (outra sala e data de início opcionais). Os agendamentos já marcados não mudam: editar e encerrar devolvem `fora_da_grade`, e a tela aponta a Remarcação em lote. A grade do mutirão continua só no mutirão.
- **Secretária por médico (ADR-606):** Tabela `agenda_delegates` (usuário da recepção × médico, com fim). Só o admin vincula (`POST /agenda-delegates`) e encerra. Alterar a grade: admin, ou o usuário da recepção com vínculo ativo; os demais → 403 `SEM_DELEGACAO`. Chave de API da recepção não altera grade. A marcação continua aberta a toda a recepção.
- **Remarcar pelo portal (ADR-607):** Botão "Remarcar" nos próximos agendamentos (consulta ou exame, dentro do prazo de cancelamento). `GET /portal/remarcar/:id` mostra o horário atual e os livres do mesmo atendimento; o POST usa `rescheduleAppointment` (mesmas regras do WhatsApp: prazo, limite de remarcações). O anterior vira `reagendado` e o novo fica ligado a ele (`rescheduled_from`).
- **Reagendar a falta pelo portal (ADR-608):** O link leva a `/portal/reagendar/:id`: escolhe um novo horário do mesmo atendimento e cria o agendamento ligado à falta (`remarcacaoTela.reagendar`). A falta continua falta. Recusas: falta já reagendada, falta com mais de 60 dias e agendamento que não é falta.
- **Fechamento da agenda do dia (ADR-609):** `GET /agenda-close?dia=` lista quem passou da hora sem chegar (sem senha), quem ainda está por vir e quem está em atendimento sem encerrar. Dia futuro → 422. `POST /agenda-close` marca as faltas de uma vez pela regra de sempre (`changeStatus`: taxa, fila de espera, mensagem do WhatsApp), mantendo os escolhidos. Tabela `agenda_closures` (um fechamento por dia) guarda quem fechou e os ids; de novo → 409 `DIA_FECHADO`.
- **Pronto para chamar (ADR-610):** A fila (`GET /queue`) e a resposta da chamada trazem `pendencias` de cada senha: guia aguardando ou negada, carteirinha vencida, documento obrigatório não entregue, débito, preparo não confirmado e termo a assinar. Não bloqueia a chamada: aparece como selo na fila e no aviso da chamada.
- **Grade em dois turnos (ADR-611):** `turnos` (até 3, sem sobreposição) no lugar do par início/fim: um bloco por dia e turno, no mesmo grupo. A prévia mostra os horários sem a pausa. Na tela, o campo "Pausa" vira os dois turnos.
- **Dia extra na grade (ADR-612):** `dia_extra` (data) no lugar dos dias da semana: um bloco com a vigência de um dia só, com prévia e sobreposição. Data no passado → 422. A lista mostra a data; copiar a grade de outro médico não leva os dias extras.
- **Teleconsulta na grade (ADR-613):** Coluna `schedule_templates.telehealth` (só consulta). A busca devolve `modalidade` em cada horário; o Novo agendamento e o portal mostram "vídeo". A consulta marcada num bloco de teleconsulta, por qualquer canal, já nasce teleconsulta: sala de vídeo e link enviado ao paciente (evento `appointment.telehealth`).
- **Ocupação por médico (ADR-614):** `GET /schedule-grid/occupancy?semanas=1..8`: por médico e dia, as vagas que a grade abre (faixa ÷ intervalo, descontando bloqueios de agenda do médico ou da sala) e os marcados; por semana, o total, a situação (lotada ≥ 90%, ociosa < 40%) e a primeira vaga.
- **Grade quinzenal (ADR-615):** Coluna `schedule_templates.week_interval` (1 a 4) e a função `grade_semana_ok(inicio, intervalo, dia)`: a semana conta do início da vigência. Toda geração de vagas a partir da grade usa a função (busca, agenda do dia, substituição, ocupação, mapa de calor, previsão de demanda, acesso). O assistente pede a repetição e a prévia mostra as próximas datas. Dois blocos quinzenais em semanas alternadas na mesma sala não se sobrepõem.
- **Remarcar os fora da grade (ADR-616):** Na tela da grade, "Mandar para a remarcação em lote" cria um lote manual (`POST /reschedule-batches`, até 100) com esses agendamentos, com o mesmo médico ou qualquer um da especialidade, e abre a tela da Remarcação em lote.
- **Histórico da grade (ADR-617):** `GET /schedule-grid/history?profissional_id=|equipamento_id=`: os registros da auditoria dos blocos e grupos daquele médico ou equipamento (abertura, dia extra, cópia, alteração, encerramento) e dos vínculos de secretária, com o resumo do que mudou e quem fez.
- **Grade de equipamento (ADR-618):** O assistente aceita `equipamento_id` no lugar do médico: só exame, sala do próprio equipamento, sobreposição por equipamento ou sala. Lista, edição, encerramento e histórico por equipamento. Só o admin altera a grade de equipamento (403 `SO_ADMIN`).
- **Papel de Suporte (ADR-620):** Papel de login `suporte` que espelha o admin (acesso amplo, via `ehAdmin()`), mas sempre auditável: toda ação entra em `audit_logs` (append-only) como `nome (suporte)`, e a tela de Auditoria tem o filtro "Só ações do suporte" (`GET /audit?papel=suporte`). Preso ao tenant pela RLS, como qualquer usuário; sem acesso oculto.
- **Avisar a fila ao abrir grade (ADR-622):** ao criar a grade ou um dia extra, quem aguarda na fila (`aguardando`) aquele médico/especialidade (ou os exames do equipamento) é avisado — evento `waitlist.grade_opened` e auditoria `aviso_fila_grade` —, sem consumir a fila (guarda de 3 dias); caixa "Avisar a fila" liga por padrão (`avisar_fila`).
- **Ocupação por equipamento (ADR-623):** o painel de ocupação agrupa por recurso e passa a trazer `equipamentos[]` ao lado de `profissionais[]`; `/schedule-grid/occupancy` aceita `equipamento_id`.
- **Quadro de horários (ADR-624):** `GET /schedule-board?mes=AAAA-MM&especialidade_id?`: a escala vigente do mês por dia da semana (horário, quem atende, especialidade, sala), para imprimir.
- **Painel de grades ociosas (ADR-625):** `GET /schedule-grid/idle?semanas=`: só os recursos ociosos (< 40%), do menor ocupado ao maior, com horários livres e a primeira vaga.
- **Novo agendamento otimizado (ADR-626):** busca automática ao escolher especialidade/médico/exame/protocolo, calendário pinta todos os dias com vaga, a grade do médico abre só ao clicar nele, campos e atalhos por tipo (consulta/exame/cirurgia/medicação) e ações do paciente em ícones.
- **Bloqueio recorrente (ADR-627):** `POST /blocks/recurring` repete o bloqueio nos dias da semana escolhidos (ex.: toda terça de manhã) no período; os afetados vão direto para a Remarcação em lote.
- **Cota de retorno (ADR-628):** reserva vagas do profissional para retorno, ao lado da 1ª consulta (categoria `retorno` nas cotas, ADR-146); a busca aceita `subtipo` para casar a vaga com a intenção.
- **Feriados locais do hospital (ADR-629):** cadastro de feriados estaduais, municipais e próprios (data única ou todo ano), que aparecem na aba Feriados e bloqueiam o hospital num clique.
- **Agenda: trocar data e próximos horários (ADR-630):** trocar a data no calendário mostra os médicos do dia (não reabre a agenda do médico aberto antes); "Próximos horários livres" traz uma vaga por dia e médico.
- **Consultório Médico como área do médico (ADR-631):** o cartão abre o Prontuário Eletrônico (não mais a Agenda), com os documentos médicos ao lado.
- **PEP otimizado (ADR-632):** resumo clínico no topo (alergias, problemas ativos, em tratamento, última evolução), atalhos para emitir documentos e modelos de evolução SOAP.
- **Comprovante de agendamento melhorado (ADR-633):** QR da verificação, "Local e como chegar" e "Preparo e orientações" na folha impressa.
- **Encaixe não assume o horário vigente (ADR-634):** o encaixe entra como uma vaga a mais na grade, sem ocupar nem virar "continuação" do agendamento que já estava no horário.
- **Adiantamento / crédito do paciente (ADR-635):** o paciente paga adiantado no caixa e fica com saldo; depois o saldo abate uma conta particular em aberto, sem cobrar de novo.
- **Orçamento avulso / rápido (ADR-636):** orçamento para quem ainda não é paciente (nome, CPF e telefone digitados); editável enquanto aberto, com impressão e atalho para agendar.
- **Repasse por eixo (ADR-637):** visão analítica do repasse médico (honorários) de uma competência por forma de recebimento (crédito/cartão), por profissional e por convênio; só relatório, não paga por indicação.
- **Painel por área (ADR-638):** hub com os números-chave de agendamentos, assistência, exames e repasse médico num só lugar, com atalho para o detalhe de cada área.
- **Menu reorganizado (ADR-639):** "Recepção e Internação" virou "Paciente" (só cadastro); novo item "Recepção" para a operação de balcão/guichê; a grade foi para a Agenda e a fila para a Fila de Espera.
- **DRE comparativa (ADR-640):** a DRE da Contabilidade compara o mês com o mês anterior, com a variação em R$ e %, reaproveitando o relatório existente (só interface).
- **Permanência média e giro de leitos (ADR-641):** os Indicadores Hospitalares passam a trazer, além da ocupação, a média de permanência (TMP) e o giro (altas por leito), calculados pelas transições auditadas do leito.
- **Densidade de IRAS (ADR-642):** o painel da CCIH passa a mostrar a densidade de incidência (IRAS e ICS de cateter por 1000 pacientes-dia), além da contagem, usando os pacientes-dia da ocupação de leitos.
- **Indicadores da Manutenção (ADR-643):** a tela de Manutenção ganha MTTR (tempo médio de reparo das corretivas), parada média, % de preventivas e OS abertas/urgentes, pelos tempos das OS.
- **Taxas de hemovigilância (ADR-644):** o painel da Agência Transfusional passa a mostrar a taxa de reação transfusional e a taxa de descarte de bolsas (30 dias), além das contagens.
- **Stewardship de antimicrobianos (ADR-645):** o painel da CCIH passa a mostrar a densidade de uso de antimicrobianos (iniciados por 1000 pacientes-dia) e a taxa de reprovação.
- **Relatório de cancelamentos (ADR-646):** a tela Relatórios ganha o CSV de agendamentos cancelados no período, com o motivo, para análise e busca ativa.
- **"Realizado" só a partir do dia do atendimento (ADR-520):** num dia futuro é recusado, para o horário não voltar a ser oferecido.
- **Acessibilidade de todas as telas (ADR-519):** rótulos para os filtros sem nome, contraste AA, menu Ações da grade e teste de tela da recepção e das ~330 telas no CI.
- **Teste de tela no CI e acessibilidade da agenda (ADR-518):** `npm run ui` (Playwright e axe) no CI; contraste WCAG AA no Novo agendamento; ids repetidos corrigidos.
- **Grade do médico responsiva (ADR-517):** sem rolagem lateral no computador e em blocos no celular.
- **Paciente por CPF ou nome em todo o sistema (ADR-516):**
  - Os campos que pediam o prontuário aceitam CPF ou nome, com lista; a busca de pacientes não usa mais o prontuário.
  - Novo agendamento: CPF com resultado automático, médico digitado pelo nome, sem "Tipo de consulta", Encaixe e Jornada com ícone.
- **Agenda do médico em grade e cards compactos (ADR-515):**
  - Faixas compactas por médico; o clique abre a agenda do dia em grade, com Agendar, Ver detalhes e o menu Ações.
- **Relacionados no painel lateral e marcados no card do médico (ADR-514):**
  - Os Relacionados abrem à direita sem sair da tela atual.
  - O Novo agendamento ficou sozinho: os marcados do dia, com as ações, aparecem no card de cada médico e na agenda dele.
- **Agenda unificada ao Novo agendamento (ADR-513):**
  - Tudo no site, sem o iframe do app React; a Agenda virou o bloco "Agendamentos do dia", que segue o calendário.
  - Consulta: especialidade → médicos que atendem no dia; médico → agenda dele, com escolha quando há duas agendas no dia.
  - Filtros e rótulos por tipo (consulta, exame, cirurgia, medicação); histórico de agendamento em página própria.
- **Leva 17 (chaves restritas, utilidades e tabagismo):**
  - Chaves da rotina do setor: restrita só para quem está na lista, documento e prazo na retirada, extravio e reposição com a fechadura trocada.
  - Energia, água e gás: leituras, consumo por dia, desvio acima de 30% da média com justificativa, meta mensal.
  - Cessação do tabagismo: Fagerström, tratamento com prescritor, retornos com CO expirado, abstinência em 4 semanas e recaída.
  - Ver ADR-503 a 512.
- **Leva 16 (necrotério, elevadores e intérpretes):**
  - Necrotério: entrada só com óbito registrado e conferência por duas pessoas; liberação com declaração de óbito ou guia.
  - Elevadores: preventiva mensal, inspeção anual, ocorrências (pessoa presa é urgente) e interdição.
  - Intérpretes de Libras e idiomas; consentimento e alta só com intérprete profissional ou da equipe.
  - Ver ADR-491 a 500.
- **Leva 15 (terceiros, obras e capelania):**
  - Portaria de terceirizados: entrada só com contrato, ASO e NR-32 em dia.
  - Obras com classe de risco de infecção (ICRA), liberação da CCIH e inspeção que suspende a obra.
  - Capelania: pedido de visita com consentimento, prazo e registro do apoio, sem dado clínico.
  - Ver ADR-481 a 490.
- **Leva 14 (voluntariado, refeitório e empréstimos):**
  - Voluntários com termo de adesão, escala e horas.
  - Refeitório pelo crachá com painel e previsão.
  - Empréstimo de cadeiras de rodas e itens de conforto.
  - Ver ADR-470 a 479.
- **Leva 13 (pertences, achados e uniformes):**
  - Guarda de pertences do paciente com lacre e devolução conferida.
  - Achados e perdidos com prazo e destino por categoria.
  - Uniformes por pessoa com ficha para o desligamento.
  - Ver ADR-460 a 469.
- **Leva 12 (facilidades da equipe):**
  - Estacionamento com autorização de veículo e consulta na portaria.
  - Armários com conferência da chave.
  - Crachás com bloqueio e 2ª via.
  - Ver ADR-450 a 459.
- **Leva 11 (engajamento da equipe):**
  - Banco de ideias com votos e avaliação.
  - Mural de reconhecimento.
  - Pesquisa de clima anônima com eNPS.
  - Ver ADR-440 a 449.
- **Leva 10 (documentos da qualidade e comissões):**
  - POPs e protocolos com versão, aprovação por outra pessoa e texto congelado.
  - Leitura confirmada e revisão periódica.
  - Atas das comissões e encaminhamentos.
  - Ver ADR-430 a 439.
- **Leva 9 (gestão administrativa):**
  - Validade e renovação de documentos regulatórios (alvará, licença sanitária, AVCB, CNES).
  - Frota: saída, retorno, abastecimento e revisão.
  - Ausências da equipe com limite por setor.
  - Ver ADR-420 a 429.
- **Leva 8 (serviços internos):**
  - Reserva de salas e equipamentos sem choque de horário.
  - Chamados entre setores com prazo, atendimento e avaliação.
  - Malote de documentos com recebimento.
  - Ver ADR-410 a 419.
- **Leva 7 (rotina do setor):**
  - Checklists de abertura e fechamento com não conformidade.
  - Livro de ocorrências.
  - Achados e perdidos.
  - Controle de chaves com atraso.
  - Resumo do dia.
  - Ver ADR-400 a 409.
- **Interface, leva 6 (comunicação da equipe):**
  - Mural com ciência e faixa de urgente.
  - Passagem de plantão com pendências.
  - Ramais internos (também na busca geral).
  - Alt+1…9 para as favoritas.
  - Ajuda da tela (F1).
  - Ver ADR-390 a 399.
- **Interface, leva 5:**
  - Mapa de calor da agenda.
  - Status do sistema (admin).
  - Pular para o conteúdo e avisos para leitor de tela.
  - Relógio do plantão.
  - Copiar o protocolo.
  - Próximo atendimento em destaque.
  - O que foi digitado volta sozinho ao atualizar a página (ADR-708).
  - Voltar ao topo.
  - Tela cheia.
  - Tela inicial preferida.
  - Ver ADR-380 a 389.
- **Interface, leva 4:**
  - Relato de problema.
  - Minha atividade.
  - Meus acessos (encerrar sessões).
  - Aviso de sessão expirando.
  - Calendário de ocupação do mês.
  - Barra de carregamento.
  - Modo foco.
  - Aviso de versão nova.
  - Lembretes do plantão.
  - Busca pelo protocolo.
  - Ver ADR-370 a 379.
- **Interface, leva 3:**
  - Aplicativo instalável.
  - Notificações de alertas.
  - Modo painel para a TV do posto.
  - Carga da agenda na semana.
  - Ditado por voz (opcional).
  - Leitor de código pela câmera.
  - Colunas visíveis e cabeçalho fixo nas tabelas.
  - Tour de apresentação.
  - Novidades do sistema.
  - Ficha rápida do paciente.
  - Ver ADR-360 a 369.
- **Interface, leva 2:**
  - Tabelas que ordenam, filtram e exportam CSV.
  - Busca geral com Ctrl+K (telas, pacientes e ações) e atalhos de teclado.
  - Agenda em grade por sala.
  - Alertas ao vivo no menu.
  - Preferências de exibição (texto, contraste, densidade).
  - Proteção de tela por inatividade.
  - Indicador de conexão.
  - Impressão com cabeçalho do hospital.
  - Endereço por tela.
  - Ver ADR-350 a 359.
- **Padrão visual, Meu dia, favoritos e tema escuro:** cabeçalho em todas as telas, pendências do perfil na tela inicial, telas favoritas e recentes no menu e tema escuro. Ver ADR-349.
- **Respostas do WhatsApp aos convites:** a resposta ao rastreamento, reativação, mutirão, valor crítico, encaixe recusado e laudo fica registrada para a equipe resolver. Ver ADR-348.
- **Questionário pré-consulta:** o paciente responde pelo portal, nos 30 dias antes do agendamento, o motivo da consulta, os remédios, as alergias, as doenças e os hábitos; sem portal, a recepção responde com ele.
  - A lista do dia confere com o prontuário e alerta: alergia informada que não está registrada, "não sei" ou "não tenho" com alergia no prontuário.
  - Na revisão (recepção ou farmácia), as alergias novas vão ao prontuário com categoria e gravidade, ou fica registrado que o paciente nega alergias; revisado, o questionário trava. Ver ADR-100.
- **Encaminhamento:** a recepção emite a guia (`ENC-AAAA-NNNNNN`) do atendimento, no dia ou no seguinte, em nome do médico do atendimento, com prioridade, motivo, resumo e CID opcionais, e um quadro de contrarreferência.
  - Interno (especialidade do hospital): a consulta da especialidade marcada depois da emissão cumpre o encaminhamento, com prazo para agendar pela prioridade (urgente 2 dias, prioritário 15, eletivo 60); passou, fica atrasado.
  - Externo: a recepção registra a contrarreferência quando o paciente traz a resposta. Conferência em `/verificar` sem motivo e sem CID; o paciente vê, imprime e marca pelo portal. Ver ADR-101.
- **Pedido de exames:** a recepção emite a solicitação (`PEX-AAAA-NNNNNN`) do atendimento, no dia ou no seguinte, em nome do médico, com a indicação clínica, o CID opcional e a marca de urgente.
  - Exames do hospital (do cadastro, com o preparo na guia) e de fora; o agendamento do exame a partir da emissão cumpre o item, e o pedido fica pendente, agendado, realizado ou só de fora.
  - Texto congelado, cancelamento com motivo, conferência em `/verificar` com os exames (sem indicação nem CID) e o portal com a guia e o link para marcar. Ver ADR-102.
- **Relatório médico:** a recepção emite o relatório (`REL-AAAA-NNNNNN`) do atendimento, até 30 dias depois, em nome do médico, para perícia/INSS, escola, trabalho ou outro destinatário.
  - Quadro clínico, tratamento e conclusão; o CID só com a autorização expressa do paciente. Um válido por atendimento e finalidade.
  - Texto congelado, cancelamento com motivo, conferência em `/verificar` com a finalidade e o médico (sem texto nem CID) e o portal. Ver ADR-103.
- **Glosas:** o faturamento registra a glosa do demonstrativo (total ou parcial) num atendimento faturado de convênio,
  recorre dentro do prazo (30 dias por padrão) e registra a decisão da operadora (revertida, mantida ou parcial) ou
  aceita a glosa. Painel com glosado, recuperado, perdido e em disputa por convênio e categoria. Ver ADR-014.
- **Convênios:** cadastro de convênios e do SUS pelo painel (faturamento/admin), com planos e a tabela de cobertura por
  procedimento: coberto, autorização e prazo, valor negociado e coparticipação. A regra geral vale para todos os planos;
  o plano pode ter regra própria e voltar a seguir a geral. Desativar recusa novos agendamentos. Ver ADR-019.
  - **Reajuste com vigência:** o aditivo (número, data de início, reajuste geral e/ou preço por procedimento) grava o preço novo a partir da vigência.
    - Cada atendimento usa o preço vigente na data dele.
    - Contas ainda não faturadas são atualizadas. As faturadas com o preço antigo aparecem com a diferença, para cobrança complementar.
    - Aditivo com vigência futura pode ser cancelado. A auditoria de contas compara com o preço vigente.
    - O simulador de reajuste registra o cenário como aditivo. Ver ADR-076.
  - **Cobrança complementar:** a conta faturada e em lote com o preço de antes do aditivo ganha o complemento (preço vigente − cobrado).
    - O valor da conta sobe para o preço novo, então saldo a receber, painel e margem já contam com ele.
    - A diferença vai à operadora numa guia própria, no lote TISS complementar, citando a guia original.
    - O demonstrativo soma as duas guias da conta. Ver ADR-077.
- **Retorno de convênio:** o faturamento registra o demonstrativo de pagamento da operadora (número, data e crédito)
  com o valor pago em cada atendimento; o que veio a menos pode virar glosa na hora. Saldo a receber = faturado − pago −
  glosa não recuperada, por convênio e por idade (até 30, 31–60, 61–90, mais de 90 dias). Estorno só pelo admin. Ver ADR-018.
- **Fluxo de caixa:** entradas e saídas realizadas (crédito de convênio, particular pago, contas pagas) e previstas
  (contas em aberto pelo vencimento, convênio pelo prazo que ele leva para pagar), saldo acumulado dia a dia e o que está
  atrasado à parte. Só leitura, sem migration. Ver ADR-020.
  - Saldo inicial: o das contas bancárias no início do período (abertura + extrato), ou o digitado.
  - Prazo de cada convênio: mediana do faturamento ao crédito nos últimos 12 meses. Quando o repasse está conciliado,
    vale a data em que o crédito caiu no banco; a média aparece ao lado. Ver ADR-073.
- **Auditoria de contas:** conferência das contas de convênio realizadas antes do envio. Verificações automáticas
  (autorização, guia, validade, carteirinha, profissional, validação farmacêutica, laudo, cobertura e valor), aprovação
  (com ressalva se houver erro) ou pendência, correção de guia/senha na tela (senha tardia fatura a conta), conta alterada
  volta a revisar e taxa de glosa das aprovadas × não auditadas. Ver ADR-021.
- **Segurança do paciente:** qualquer pessoa da equipe notifica incidentes e eventos adversos (quase erro, sem dano, com
  dano e gravidade), sem ver quem notificou. O admin (núcleo de segurança) analisa a causa e os fatores, monta o plano de
  ação, registra o protocolo do Notivisa (prazo de 72 h no óbito e 15º dia útil do mês seguinte nos demais) e conclui. Ver ADR-022.
- **Higienização:** a alta de um leito ocupado abre a limpeza terminal e o leito fica "em higienização", sem aceitar
  internação, até ela ser concluída com o checklist (com desinfecção quando há isolamento). Concorrente diária dos leitos
  ocupados, limpeza de salas por pedido, fila priorizada pela próxima reserva e tempo médio de liberação. Ver ADR-023.
- **CME:** kits e caixas com etiqueta, cargas de esterilização (vapor, peróxido ou óxido de etileno) com indicador químico
  e biológico e validade por método. Kit só vai ao paciente esterilizado e dentro da validade; o uso liga o kit à carga e ao
  atendimento. Biológico positivo recolhe a carga, devolve os kits guardados ao reprocessamento e abre uma notificação de
  segurança para cada paciente exposto. Ver ADR-024.
- **Anatomia patológica:** biópsias, peças, punções e imuno-histoquímica da coleta (com etiqueta AP e tempo até o formol)
  ao laboratório, ao laudo (malignidade, CID-10, CID-O) e à comunicação ao médico. Controla o prazo de 30 dias até o laudo
  (Lei 13.896/2019) e o de 60 dias do diagnóstico ao início do tratamento (Lei 12.732/2012), reconhecendo sozinho a primeira
  quimioterapia, cirurgia ou radioterapia realizada. Ver ADR-025.
- **Agência transfusional:** bolsas recebidas do hemocentro (ABO/Rh, irradiada, filtrada, validade), solicitação com tipagem
  do paciente (divergência com a anterior é recusada), reserva com compatibilidade ABO/Rh e prova cruzada conferidas,
  conferência do número da bolsa à beira do leito e reação transfusional virando notificação na Segurança do paciente. Ver ADR-026.
- **Pronto-atendimento:** chegada (com cadastro de urgência), classificação de risco por cor com tempo-alvo até o médico e
  elevação automática da cor: febre com quimioterapia nos últimos 30 dias (neutropenia febril) e qSOFA ≥ 2 (sepse) viram laranja
  com antibiótico em até 60 min da chegada. Fila por prioridade, atendimento, observação, desfecho e indicadores de tempo. Ver ADR-027.
- **Prescrição de quimioterapia:** drogas por protocolo (mg/m², mg/kg, mg, AUC) com dose máxima e limite cumulativo; cálculo por
  Mosteller, Cockcroft-Gault e Calvert, redução por droga, alertas e dose cumulativa; dupla checagem, em que a farmácia valida ou devolve
  e isso libera a validação farmacêutica da infusão. Ver ADR-028.
- **Enfermagem (central de infusão):** sinais vitais pré, durante e pós com alertas (inclusive peso diferente do da prescrição); cada droga
  só começa com a prescrição validada, os sinais pré, a checagem à beira do leito, a dose do rótulo igual à prescrita e a dupla conferência;
  reações e extravasamento com grau CTCAE, e grau ≥ 3 vira notificação de segurança do paciente. Ver ADR-029.
- **Laboratório:** catálogo de analitos com referência e valores críticos (catálogo padrão para revisar), pedido, coleta, resultados
  sinalizados, valor crítico comunicado com leitura de volta e liberação por outra pessoa; o hemograma e a creatinina liberados em 7 dias
  entram no cálculo e nos alertas da prescrição de quimioterapia. Ver ADR-030.
- **CCIH:** pedido de antimicrobiano com decisão da CCIH (quem registra não decide), revisão obrigatória no 3º dia e alertas de
  cultura, profilaxia longa e duração; IRAS por sítio e dispositivo com germe multirresistente, que abre precaução de contato; precauções
  de isolamento visíveis na central de infusão, encerradas só pela CCIH. Ver ADR-031.
- **Imunização:** catálogo de vacinas (catálogo padrão para revisar), lotes com validade e estoque, aplicação que respeita o
  número de doses e o intervalo mínimo; vacina de vírus vivo bloqueada em paciente em quimioterapia, salvo liberação médica justificada,
  e aviso na prescrição de quimioterapia; carteira de vacinação e rede de frio de 2 a 8 °C com conduta obrigatória. Ver ADR-032.
- **Nutrição:** avaliação pelo nutricionista com IMC, perda de peso, triagem NRS 2002 calculada e critério de caquexia, metas de
  energia e proteína com alerta fora das faixas da ESPEN e reavaliação programada; prescrição dietética oral ou enteral (uma ativa por
  paciente) com cobertura das metas; a prescrição de quimioterapia avisa risco nutricional e peso diferente da avaliação. Ver ADR-033.
- **Prontuário eletrônico:** alergias com gravidade (ou "nega alergias" registrado), lista de problemas por CID-10 e evoluções
  SOAP assinadas que o banco não deixa alterar (correção por adendo); resumo do paciente e linha do tempo de todos os módulos; a alergia
  ativa aparece na central de infusão e como primeiro alerta da prescrição de quimioterapia. Ver ADR-034.
- **SOS / emergência interna:** códigos azul, amarelo (com os critérios que dispararam) e não clínicos; chegada e líder do time,
  cronologia que aceita lançamento posterior com o horário real, metas da AHA no código azul (choque em até 2 min, adrenalina em até
  5 min), ritmo inicial e debriefing obrigatórios; checagem diária do carrinho de emergência. Ver ADR-035.
- **Custos por absorção:** centros de custo produtivos, de apoio e administrativos (catálogo padrão para o administrador revisar),
  rateio percentual de cada conta a pagar, materiais baixados ao custo médio das compras recebidas e atribuídos pela sala do
  atendimento, absorção direta do apoio pelos atendimentos realizados; custo e resultado por centro e custo estimado por procedimento
  com margem sobre o preço particular, e pendências (contas sem rateio, itens sem preço). Ver ADR-036.
- **Orçamento:** orçamento anual por centro de custo (base zero ou realizado do ano anterior com reajuste), despesa e receita
  previstas mês a mês, aprovação pelo administrador e reabertura com motivo auditado; planejado x realizado acumulado até o mês,
  com destaque para despesa acima de 110% e receita abaixo de 90%. Ver ADR-037.
- **Patrimônio:** tombamento com plaqueta, vida útil padrão por categoria (taxas da Receita Federal) e vínculo com o equipamento da
  agenda; depreciação linear mensal lançada no custo do centro do bem; transferência e baixa (venda, doação, sucata, perda, furto) com
  histórico e resultado; inventário físico por plaqueta com faltantes, bens em outra sala e em mau estado. Ver ADR-038.
- **Controle bancário:** contas com saldo de abertura, extrato importado em OFX ou CSV sem duplicar (FITID ou hash), lançamento
  manual; conciliação com contas pagas, repasses de convênio, particulares ou ajustes (tarifa, rendimento, transferência...), com
  sugestões por valor e data, conciliação automática só dos pares únicos e desfazer com motivo; pendências do que não apareceu no
  banco. Ver ADR-039.
  - **Repasse agrupado e líquido de impostos:** um crédito pode pagar vários demonstrativos do mesmo convênio e chegar líquido das retenções na fonte (IR, PIS/COFINS/CSLL, ISS).
    - A sugestão mostra os demonstrativos que somam o crédito, ou a diferença a explicar como retenção. As retenções ficam registradas no lançamento.
    - Demonstrativo conciliado não pode ser estornado sem desfazer a conciliação. Ver ADR-069.
- **Visitas:** portaria pelo prontuário do paciente com atendimento do dia ou leito ocupado; crachá, entrada e saída; limites de
  1 acompanhante e 2 visitantes, mesma pessoa não entra duas vezes; orientação obrigatória em paciente com precaução da CCIH e só
  acompanhante na protetora; regras de idade; visitas suspensas e pessoa impedida pelo documento. Ver ADR-040.
- **SAC / Ouvidoria:** manifestações com protocolo (reclamação, elogio, sugestão, solicitação, denúncia, informação),
  identificadas ou anônimas, prazo em dias úteis (10, ou 5 na prioridade alta e na denúncia); encaminhamento à área, parecer
  obrigatório em reclamação e denúncia, resposta, encerramento com avaliação e reabertura em até 30 dias; pesquisa de
  satisfação por atendimento com NPS, e o detrator vira reclamação com um clique. Ver ADR-041.
- **Pesquisa de satisfação (NPS) pelo WhatsApp:** horas depois do atendimento realizado, o paciente recebe o convite da pesquisa (0 a 10) pelo WhatsApp — só quem consentiu; a nota responde pelo próprio WhatsApp e entra no NPS. Ver ADR-653.
- **Tesouraria (caixa da recepção):** turnos por guichê e operador com troco inicial; recebimento do atendimento particular em
  dinheiro (com troco), PIX ou cartão — o pagamento pelo Financeiro também entra no turno aberto; sangria e suprimento; estorno
  com motivo; fechamento cego com justificativa da diferença e conferência por outra pessoa; painel do dia com os pagamentos
  fora do caixa. Ver ADR-042.
- **SAME (arquivo de prontuários físicos):** volumes numerados por paciente com local no arquivo; pedido → entrega → devolução
  com prazo em dias úteis pela finalidade (jurídico e pesquisa só com autorização do admin), um pedido aberto por volume;
  atrasos por setor, extravio e localização; separação dos volumes da agenda do dia com pedido em lote. Ver ADR-043.
- **Rouparia:** enxoval por local (central, setores, roupa suja, lavanderia) somando os movimentos; cota por setor com
  distribuição sugerida; coleta; remessa à lavanderia pesada em kg, retorno com relave e condenadas, encerramento com
  extravio; baixas com motivo; giro do enxoval e índice de perda. Ver ADR-044.
- **Planejamento estratégico:** planos de ação com origem (planejamento, auditoria, acreditação, ouvidoria, segurança do
  paciente, indicador), responsável e período; ações 5W2H dentro do período; andamento, conclusão com evidência e custo real,
  reprogramação com motivo guardando o prazo original; painel de atrasos, % no prazo e custo. Ver ADR-045.
- **BSC (Balanced Scorecard):** objetivos nas 4 perspectivas e indicadores com fórmula, fonte, sentido, periodicidade,
  meta e tolerância; medição por período guardando a meta da época; farol verde/amarelo/vermelho com análise crítica
  obrigatória no vermelho; correção e troca de meta só pelo admin, com motivo; alertas de medição pendente e de vermelho
  sem plano de ação (vínculo com o Planejamento). Ver ADR-046.
- **Licitações e contratos:** processo (cotação prévia, pregão, concorrência, dispensa e inexigibilidade com justificativa)
  com itens e preço estimado; propostas até o prazo; homologação pelo menor preço por item (3 propostas na cotação ou
  justificativa); contrato do vencedor com gestor e fiscal; aditivos de prazo, acréscimo e supressão até 25%; execução com
  nota fiscal que lança o título em contas a pagar; alertas de vencimento e saldo. Ver ADR-047.
- **Projetos de investimento:** fluxo de caixa por ano com VPL à TMA, TIR, payback simples e descontado e índice de
  lucratividade; aprovação pelo admin (VPL negativo exige justificativa), desembolsos até o valor aprovado (opcionalmente
  ligados a um contrato), revisão do valor com motivo e conclusão com pós-avaliação contra o aprovado original. Ver ADR-048.
- **Check-up:** pacotes de exames com consulta de devolutiva, preço fechado rateado entre os itens pelo preço
  particular e validade; pedido por paciente, vínculo de cada agendamento (devolutiva só depois do último exame),
  dispensa de exame com motivo, etapas e painel de vencidos e receita por pacote. Ver ADR-049.
- **Home Care:** admissão com elegibilidade (cuidador, domicílio, termo), complexidade e plano de visitas por
  categoria; agenda da semana gerada pelo plano, registro das visitas com evolução e intercorrência, suspensão por
  internação e alta; insumos enviados ao domicílio saem do estoque e as devoluções voltam; aderência ao plano em 28 dias. Ver ADR-050.
- **Hemodiálise:** programa com prescrição, escala por turno, acesso vascular e sorologia de 90 dias; máquinas comuns
  e dedicadas HBV, sessão só em máquina livre e desinfetada, meta e taxa de UF, intercorrências, faltas, exames mensais
  com URR e Kt/V de Daugirdas e painel de adequação. Ver ADR-051.
- **Transplantes:** lista de espera com RGCT, PRA e soro de 90 dias, ofertas da central com compatibilidade ABO e prova
  cruzada (aceite pela equipe médica, recusa com motivo), transplante de doador falecido ou vivo com isquemia fria,
  seguimento com função tardia do enxerto e painel. Ver ADR-052.
- **Conforto e Dietas:** cardápio por refeição e consistência, mapa de dietas a partir dos leitos ocupados e da prescrição
  da Nutrição (restrições, suplemento e alergias alimentares), jejum que suspende as refeições, refeição de acompanhante
  por direito legal ou autorização, entrega e aceitação, pedidos de conforto com prazo e painel. Ver ADR-053.
- **SUS AIH:** laudo com CNS, SIGTAP hospitalar, CID e caráter (urgência em até 72 h), AIH autorizada pelo gestor,
  internação e alta com motivo de saída do SIH, mudança de procedimento autorizada, longa permanência justificada e UTI,
  lote por competência no prazo de apresentação com CSV, retorno do SIH e reapresentação. Ver ADR-054.
- **Contabilidade:** plano de contas hospitalar (sintéticas, analíticas, natureza e redutoras), lançamentos em partidas
  dobradas com estorno por lançamento inverso, integração por competência com contas a pagar, receitas particulares,
  convênios e depreciação (sem duplicar, com estorno do cancelado), fechamento e reabertura com motivo, balancete, razão,
  DRE e balanço patrimonial. Ver ADR-055.
  - O botão "Baixar planilha" exporta a visão aberta para o contador: diário da competência (uma linha por partida), balancete,
    razão da conta, DRE e balanço. O formato é o mesmo das outras planilhas, e cada exportação fica na auditoria. Ver ADR-072.
  - **Banco × contabilidade:** a visão compara o saldo do extrato (todas as contas bancárias) com o da conta contábil de Bancos no fim da competência.
    - Lista o que explica a diferença do mês: extrato não conciliado, tarifa ou rendimento sem lançamento, particular recebido no banco, fato ainda não integrado ou lançado em outro mês, lançamento manual sem extrato.
    - Os itens somam exatamente a diferença do mês, e há planilha. Ver ADR-078.
  - **Pacote do contador (ZIP):** um download por competência com diário, balancete, DRE, balanço, retenções e banco × contabilidade.
    - O LEIAME diz a situação da competência e confere o balancete e o banco.
    - Avisa se há fato a integrar ou se a competência não está fechada.
    - ZIP sem dependência nova. Ver ADR-079.
  - **Retenções na fonte dos convênios:** a retenção informada ao conciliar o repasse líquido no banco entra na integração (D tributos retidos na fonte a compensar, C bancos).
    - Desfazer ou refazer a conciliação gera o estorno.
    - O relatório "Retenções na fonte" mostra, por competência e convênio, IR, PIS/COFINS/CSLL, ISS, bruto e líquido, para conferir com o informe de rendimentos.
    - "Completar plano padrão" acrescenta as contas novas a um plano já carregado. Ver ADR-070.
- **SUS APAC:** APAC de quimioterapia e radioterapia, do pedido à autorização do gestor (número e validade de até 3
  competências) e ao encerramento. A produção de cada competência são as sessões realizadas dentro da validade; a lista
  avisa APAC parada no gestor ou perto de vencer. O faturamento exporta um CSV por competência para lançar no SIA
  (o arquivo oficial do DATASUS não é gerado aqui). Exige o CNS do paciente. Ver ADR-011.
- **SUS BPA:** produção ambulatorial do SUS (consultas e exames realizados com o SUS como pagador) por competência,
  em BPA-C (por SIGTAP, CBO e idade) e BPA-I (por atendimento, com CNS). Sessões cobertas por APAC ficam fora. Pendências
  de cadastro (SIGTAP, CBO, CNS, nascimento) são corrigidas na própria aba e impedem o fechamento. O fechamento guarda o
  retrato apresentado e aponta o que mudou depois; só o admin reabre. CSV de BPA-C e BPA-I. Ver ADR-017.
- **Leitos:** mapa do dia por unidade (livre, reservado, ocupado), com filtro por tipo (enfermaria, apartamento, UTI). A recepção interna (reservado → ocupado) e dá alta ou
  libera a reserva com motivo; tudo auditado.
- **Indicadores:** por período, ocupação da grade por agenda (na infusão, por poltrona), ocupação de leitos, absenteísmo,
  cancelamentos, reagendamentos, confirmação, antecedência média e participação do WhatsApp (IA) × recepção.
- **Relatórios:** agenda, faltas, financeiro, movimentações de estoque e produção por profissional (base dos repasses:
  responsável pelo atendimento e, nas cirurgias, cada membro da equipe) por período, em CSV (`;`, UTF-8 com BOM, abre no
  Excel). Células que começam com `=`, `+`, `-` ou `@` são neutralizadas, e cada exportação fica na auditoria (LGPD).

Rotas usadas só pelo painel: `GET /patients?busca=`, `GET /patients/:id`, `POST /patients`, `PATCH /patients/:id`,
`GET /surgeries/map?data=`, `PATCH /surgeries/:id/rpa`, `GET /beds/map?data=`, `PATCH /bed-reservations/:id`,
`GET|POST /radiotherapy/courses`, `GET /radiotherapy/courses/:id`, `POST /radiotherapy/courses/:id/replace-missing`,
`PATCH /radiotherapy/courses/:id/suspend`, `GET|POST /blocks`, `POST /blocks/remove`, `GET /holidays?ano=`, `POST /holidays/apply`, `GET /indicators?de=&ate=` e `GET /reports/{agenda|faltas|financeiro|estoque|producao}?de=&ate=` (período de até 366 dias).

## Cadastrar um hospital real

O cadastro (especialidades, profissionais, salas, equipamentos, leitos, convênios e cobertura,
preparos, procedimentos, protocolos de infusão, grade de agendas, fornecedores, estoque com saldo inicial e itens
consumidos por procedimento e protocolo) fica num arquivo YAML.

```bash
copy cadastro\exemplo.yaml cadastro\meu-hospital.yaml        # Windows (Linux/macOS: cp)
npm run tenant:import -- cadastro/meu-hospital.yaml --simular  # valida e testa, não grava
npm run tenant:import -- cadastro/meu-hospital.yaml            # grava
npm run key:create -- admin "Administrador" <slug>
```

- `cadastro/exemplo.yaml` é o modelo comentado (dados fictícios). Os demais arquivos de `cadastro/` ficam **fora do Git**.
- Pode rodar de novo a cada mudança: os itens são atualizados pelo código ou nome, nada é apagado,
  e agendas que saíram do arquivo são desativadas. Tudo roda numa transação só.
- O saldo inicial do estoque entra uma vez só (contagem física da implantação); depois o saldo é do sistema, e um
  valor diferente no arquivo é ignorado e listado. Itens de consumo que saíram do arquivo são listados, não removidos.
- Usa `WORKER_DATABASE_URL` do `.env`, como o `key:create`.

## Usuários e login

Cada pessoa entra no painel com **e-mail e senha** (a auditoria registra quem fez cada ação).
O primeiro administrador de cada hospital é criado no terminal; os demais, pelo admin no painel (aba **Usuários**).

```bash
npm run user:create -- ana@hospital.com.br "Ana Souza" hospital-exemplo            # admin
npm run user:create -- rec@hospital.com.br "Recepção 1" hospital-exemplo recepcao
```

- Mostra uma **senha provisória** uma única vez; no primeiro acesso a pessoa escolhe a dela (10+ caracteres, letras e números).
- Rodar de novo com o mesmo e-mail **redefine** a senha (para o admin que esqueceu a dele).
- Senha guardada só como hash scrypt; sessão expira após 2 h sem uso ou 12 h no total; tentativas de login são limitadas por IP (20 a cada 15 min), sem bloqueio por usuário.
- O admin cria, edita o papel, desativa (a pessoa perde o acesso na hora) e redefine senhas. O hospital nunca fica sem admin ativo.

### Login pelo provedor do hospital (SSO)
- **Provedores:** Google Workspace, Microsoft Entra ID ou Keycloak, por OpenID Connect com PKCE.
- **Como a pessoa entra:** digita o e-mail e clica em **"Entrar com o login do hospital"**. O domínio do e-mail aponta o hospital.
- **Quem pode entrar:**
  - só quem já tem usuário ativo aqui com o mesmo e-mail. O SSO não cria contas nem muda papéis;
  - o primeiro login vincula a identidade do provedor, e outra conta com o mesmo e-mail é recusada.
- **Configuração:** pelo admin, em Usuários → "Login pelo provedor do hospital": emissor, client ID, segredo (guardado cifrado) e domínios. Opcionalmente, **bloquear a senha** de quem não é admin.
- **Endereço de retorno** para cadastrar no provedor: `<url>/api/v1/auth/sso/callback`. Defina `PUBLIC_BASE_URL` se a API estiver atrás de outro domínio.
- Passo a passo: `second-brain/Runbooks/Ligar o login pelo provedor.md`. Decisão: ADR-062.

## Integração com o LigaZap (WhatsApp)

O assistente do LigaZap agenda direto no Croft pelo conector de API dele (sem mudar o código do LigaZap):
rotas em `/api/v1/ligazap`, chave `api_bot_whatsapp`. Passo a passo, regras e o JSON das operações:
[docs/INTEGRACAO-LIGAZAP.md](docs/INTEGRACAO-LIGAZAP.md).

## Guias TISS (autorização dos convênios)

- **Geração da guia:** o Croft gera a guia de solicitação **SP/SADT no Padrão TISS 4.03.00** (XML em ISO-8859-1, com o hash do epílogo) para cada atendimento de convênio que espera autorização.
  - O faturamento baixa o XML em **Financeiro → Guias TISS** e envia pelo portal da operadora.
  - Antes de gerar, o painel mostra o que falta: registro ANS do convênio, CNES do hospital, carteirinha, TUSS, e conselho e CBO do solicitante.
- **Resposta da operadora:** importar o XML de resposta grava a senha, o número da guia da operadora e a validade no atendimento. Uma negativa grava os códigos de glosa.
- **Cadastro:**
  - CNES e UF: admin, em **Convênios → Dados TISS do hospital**;
  - código do hospital em cada operadora: no convênio (sem ele vai o CNPJ).
- Os XSD oficiais da ANS ficam em `docs/tiss/`, e o e2e valida cada guia contra eles. Decisão: ADR-063.
- **Lote de faturamento:** em **Financeiro → Lote de faturamento TISS**, as contas de convênio realizadas e faturadas viram um lote `ENVIO_LOTE_GUIAS` (guias SP/SADT ou de consulta, até 100 por lote).
  - Antes de gerar, a tela mostra o que bloqueia cada conta.
  - Depois, importe o recibo da operadora ou registre o protocolo. Lote recusado ou cancelado devolve as contas, com o mesmo número de guia.
  - Decisão: ADR-064.
- **Demonstrativo da operadora:** em **Retorno de convênio → Importar demonstrativo TISS (XML)**, o demonstrativo de análise de conta é conferido guia a guia, numa prévia.
  - Ao confirmar, o valor liberado entra como pago e a diferença vira glosa, com o código TISS.
  - Importar o mesmo arquivo de novo não duplica nada. Decisão: ADR-065.
- **Recurso de glosa:** em **Glosas → Recurso de glosa TISS**, as glosas abertas de um lote protocolado viram uma guia de recurso `RECURSO_GLOSA`, com uma justificativa por glosa.
  - As glosas passam a "recorrida".
  - O recibo da operadora traz o protocolo; cancelar devolve as glosas. Decisão: ADR-066.
- **Painel do faturamento:** a aba **Painel do faturamento** mostra o funil das contas (sem lote, em lote, protocolada, com retorno, quitada) e os valores por convênio.
  - Valores: faturado, pago, glosado, recuperado e a receber, e o prazo médio de recebimento.
  - Também lista o que está parado: autorização pendente, prazo de recurso, lote ou recurso sem protocolo, conta sem demonstrativo.
  - Decisão: ADR-067.
- **Análise de glosas:** a aba **Análise de glosas** mostra de onde vêm as glosas das contas faturadas no período.
  - Por motivo: código e descrição oficial da Tabela 38 da TUSS. Os motivos que somam 80% do valor glosado vêm marcados.
  - Também por convênio, procedimento, profissional e mês, com taxa de glosa sobre o faturado e taxa de reversão nos recursos.
  - Para cada motivo, uma sugestão: recorrer (os recursos costumam ser revertidos), não insistir (quase nunca revertem) ou corrigir na origem (glosa administrativa que se repete).
  - Decisão: ADR-068.
- **Planilhas (CSV):** o botão "Baixar planilha" exporta os mesmos números da tela, prontos para o Excel em pt-BR (separador ";" e vírgula decimal).
  - Telas: Painel do faturamento, Análise de glosas (por motivo, convênio, procedimento, profissional ou mês), extrato do Banco com a conciliação e as retenções, e Retenções na fonte (por convênio ou crédito a crédito).
  - Cada exportação fica na auditoria. Decisão: ADR-071.
- **Margem por convênio:** mostra, por convênio e por procedimento, a receita líquida (conta + coparticipação − glosa perdida), o custo e a margem.
  - O custo é o do procedimento calculado em Custos (ADR-036).
  - A glosa em disputa aparece à parte, com a margem no pior caso.
  - A tela destaca os procedimentos com prejuízo e avisa o que deixa o custo menor do que é. Tem planilha (CSV).
  - Decisão: ADR-074.
- **Simulador de reajuste:** na tela da margem, informe o reajuste e a meta de glosa de cada convênio, ou um reajuste próprio para um procedimento.
  - Mostra a margem nova e o ganho no período, o reajuste para empatar e o reajuste para chegar à margem alvo.
  - Nada é gravado. Decisão: ADR-075.

## FHIR R4 (leitura da agenda)
Prontuário, RIS/PACS ou BI leem a agenda em `/fhir/R4`, somente leitura (ADR-061):
- **Recursos:** `Patient`, `Practitioner`, `Location`, `Schedule`, `Slot` e `Appointment`.
- **`metadata`:** público, traz o CapabilityStatement.
- **Credencial:** chave com papel **Integração FHIR**, criada em Usuários → Chaves de API. A recepção e o faturamento também leem.

Exemplos:
- `GET /fhir/R4/Patient?identifier=http://rnds.saude.gov.br/fhir/r4/NamingSystem/cpf|52998224725`
- `GET /fhir/R4/Appointment?practitioner=<id>&date=ge2026-12-01&date=lt2026-12-08&status=booked`
- `GET /fhir/R4/Slot?schedule=Schedule/prof-<id>&start=ge2026-12-10&start=lt2026-12-11&status=free`

Paginação: `_count` (até 200) e `_offset`. Os links `next` e `previous` ficam no Bundle.

## Criar API Keys reais

Com a API configurada (`.env`), em **outro** terminal na pasta do projeto:

```bash
npm run key:create                              # admin do tenant "esperanca"
npm run key:create -- recepcao "Recepção 1"     # papel e nome
npm run key:create -- api_bot_whatsapp "Bot"    # chave do agente de IA
```

A chave aparece uma única vez; o banco guarda só o SHA-256. Use chaves para **integrações** (agente do WhatsApp); para pessoas, use usuários.

Depois da primeira chave de admin, o admin gerencia as chaves pelo painel (**Usuários → Chaves de API**) ou pela API:

- `POST /api/v1/api-keys` cria (`nome`, `papel`, `validade_dias` opcional).
- `POST /api/v1/api-keys/:id/rotate` troca sem interrupção: a nova vale na hora e a antiga continua valendo por `transicao_horas` (padrão 24, até 168). Dá tempo de atualizar a chave no LigaZap.
- `POST /api/v1/api-keys/:id/revoke` corta o acesso na hora.
- `GET /api/v1/api-keys` lista as chaves, sem a chave e sem o hash.

Tudo fica na auditoria.

## Deploy gratuito (GitHub + Supabase + Render)

| Peça | Onde |
|---|---|
| Banco + worker (webhooks, lembretes) | Supabase Free: `pg_cron` + `pg_net` (`db/supabase/008_worker_pg_cron.sql`) |
| API + Web UI | Render Free (`render.yaml`, `RUN_WORKER=false`) |
| Manter a API acordada | GitHub Actions (`.github/workflows/keepalive.yml`, variável `API_URL`) |

Passo a passo: `second-brain/Runbooks/Deploy no Render.md`. Decisão e limites: `second-brain/Decisões/ADR-006 Infraestrutura 100% gratuita.md`.

Em produção (`NODE_ENV=production`) a API não usa valores padrão. Variável ausente ou `SLOT_TOKEN_SECRET` fraco impedem a partida.
Localmente, `npm run worker` executa as mesmas regras do worker (`db/migrations/007_worker_sql.sql`) contra o Postgres local.
