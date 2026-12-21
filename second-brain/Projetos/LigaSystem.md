---
tipo: projeto
status: ativo
descricao: Sistema de Agendamento Hospitalar Oncológico multi-tenant com API para agente de IA no WhatsApp
# ---- MAPEAMENTO DE ALVOS (fonte da verdade, lido por scripts/verify-targets.sh) ----
github_repo: ligazap/agendamento
github_branch_padrao: main
github_visibilidade: public
supabase_project_name: LigaSystem
supabase_project_ref: kurxfcibitxlwierplta
supabase_region: sa-east-1
supabase_org: utnviflgvkonmraraplu
banco_local: ligasystem
hospedagem: render
render_servico: ligasystem-api
render_regiao: virginia
render_plano: free
custo_mensal: 0
api_url: "https://ligasystem-api.onrender.com"
# -------------------------------------------------------------------------------
stack: [Node.js 22, TypeScript, Express, PostgreSQL, Supabase]
revisado_em: 2026-12-07
tags: [projeto, oncologia, his, whatsapp, multi-tenant]
---
# LigaSystem

Agendamento oncológico inspirado no Philips Tasy. Cobre Consultas, Exames, Mapa Cirúrgico e Central de Infusão, com Estoque e Financeiro integrados. Expõe uma API para o agente de IA no WhatsApp.

## 🎯 Onde este projeto vive
| Plataforma | Alvo | Nota |
|---|---|---|
| GitHub | `ligazap/agendamento` | [[GitHub - ligazap-agendamento]] |
| Supabase | **LigaSystem** · ref `kurxfcibitxlwierplta` · sa-east-1 · banco + worker (pg_cron) | [[Supabase - LigaSystem]] |
| Render | serviço `ligasystem-api` (API, plano Free) · virginia | [[Render - ligasystem-api]] |
| Local (dev) | Postgres 16, banco `ligasystem` | `npm run db:reset` |

> [!warning] Não confundir
> O **nome** do repositório (`agendamento`) e o do projeto Supabase (`LigaSystem`) não identificam nada com segurança.
> O identificador que vale é o **ref** `kurxfcibitxlwierplta`. Sempre confira o ref, não o nome.

## Documentação técnica (no repositório)
- `docs/ARQUITETURA.md`: arquitetura, modelo de dados, fluxo transacional
- `docs/openapi.yaml`: contrato das tools do agente de IA
- `docs/PAYLOADS.md`: payloads JSON e roteiro de testes

## Decisões
- [[ADR-001 Isolamento multi-tenant com RLS]]
- [[ADR-002 Anti-overbooking com locks e EXCLUDE]]
- [[ADR-003 Slot token assinado para o agente de IA]]
- [[ADR-004 Outbox transacional para webhooks]]
- [[ADR-005 Supabase como banco gerenciado]]
- [[ADR-006 Infraestrutura 100% gratuita]]

## Ordem das próximas etapas (combinada em 16/12/2026)
1. Módulos do LigaSystem: seguir com os lotes da agenda até concluir (lote de 19/12: jejum, contraste e látex, ADR-225 a 227; segurança dos exames, ADR-228 a 231; diabético, anticoagulante, radiação e sala de espera, ADR-232 a 235; lote de 20/12: medicamentos, glicemia do PET-CT, sedação e sintomas respiratórios, ADR-236 a 239; amamentação, recuperação, ordem dos exames e acesso venoso, ADR-240 a 243; chegada, vacina, plaquetas e radiofármaco, ADR-244 a 247; claustrofobia, neutropenia, peso e quimioterapia antes do PET-CT, ADR-248 a 251; oxigênio, diálise, termo do contraste e captação do PET, ADR-252 a 255; dose e extravasamento do contraste, prótese mamária e sensor de glicose, ADR-256 a 259; controle de qualidade, achado incidental, dupla leitura e marcapasso na RM, ADR-260 a 263; bário, iodoterapia, menstruação e tatuagem, ADR-264 a 267; cafeína, radiologista no contraste, exame interrompido e repetição de imagem, ADR-268 a 271; laudo urgente, distribuição de laudos, jejum da criança e validade do pedido, ADR-272 a 275).
2. LigaZap: assinar os eventos pendentes (itens "LigaZap:" abaixo, mais confirmação de preparo e valor crítico do lote 22).
3. Melhorias gerais e o visual.

## Pendências
- [x] Login por usuário (e-mail e senha), troca obrigatória da senha provisória, aba Usuários do admin → [[ADR-007 Login por usuário]]
- [ ] Criar o primeiro admin real com `npm run user:create` e parar de usar chaves para pessoas
- [x] Integração com o LigaZap pronta na API (rotas `/api/v1/ligazap`, migration 010) → [[ADR-008 Integração com o LigaZap]]
- [x] Tela inicial Liga System: menu radial com os 10 macro-módulos de gestão hospitalar (`public/modules.js`) → [[ADR-009 Menu radial Liga System]]
- [x] Telas de gestão ligadas ao menu: Centro Cirúrgico, Gestão de Leitos, Indicadores e Relatórios CSV (`src/services/gestao.ts`)
- [x] Radioterapia: planos com frações em dias úteis (migration 011) → [[ADR-010 Radioterapia por plano de tratamento]]
- [x] Migration 011 aplicada no Supabase (08/12/2026), antes do merge do PR da radioterapia
- [x] Aba Bloqueios: feriados nacionais e bloqueios de sala, equipamento ou profissional (sem migration)
- [x] SUS APAC de oncologia: solicitação, autorização, produção por competência e CSV (migration 012) → [[ADR-011 SUS APAC em oncologia]]
- [x] Migration 012 aplicada no Supabase (08/12/2026), antes do merge do PR da APAC
- [x] Manutenção de equipamentos: OS com parada na agenda e planos de preventiva (migration 013) → [[ADR-012 Manutenção de equipamentos com parada na agenda]]
- [x] Migration 013 aplicada no Supabase (08/12/2026), antes do merge do PR da Manutenção
- [x] Gestão de laudos: fila, prazo por modalidade, achado crítico e entrega (migration 014) → [[ADR-013 Gestão de laudos sem o texto do laudo]]
- [x] Migration 014 aplicada no Supabase (08/12/2026), antes do merge do PR de Laudos
- [x] Glosas e recursos: glosa do demonstrativo, prazo, recurso e decisão (migration 015) → [[ADR-014 Glosas e recursos]]
- [x] Migration 015 aplicada no Supabase (08/12/2026), antes do merge do PR de Glosas
- [x] Compras: sugestão, pedido, aprovação, envio e recebimento no estoque (migration 016) → [[ADR-015 Compras com entrada pelo ledger do estoque]]
- [x] Migration 016 aplicada no Supabase (08/12/2026), antes do merge do PR de Compras
- [x] Contas a pagar: títulos do pedido recebido e avulsos, parcelas e pagamento (migration 017) → [[ADR-016 Contas a pagar a partir do pedido recebido]]
- [x] Migration 017 aplicada no Supabase (08/12/2026), antes do merge do PR de Contas a pagar
- [x] SUS BPA: produção ambulatorial em BPA-C/BPA-I, pendências de cadastro e fechamento (migration 018) → [[ADR-017 SUS BPA a partir dos atendimentos realizados]]
- [x] Migration 018 aplicada no Supabase (08/12/2026), antes do merge do PR do SUS BPA
- [x] Retorno de convênio: demonstrativos de pagamento, diferença como glosa e saldo a receber (migration 019) → [[ADR-018 Retorno de convênio e saldo a receber]]
- [x] Migration 019 aplicada no Supabase (08/12/2026), antes do merge do PR do Retorno de convênio
- [x] Cadastro de convênios pelo painel: convênio/SUS, planos e cobertura por procedimento (migration 020) → [[ADR-019 Cadastro de convênios e cobertura pelo painel]]
- [x] Migration 020 aplicada no Supabase (08/12/2026), antes do merge do PR do Cadastro de convênios
- [x] Fluxo de caixa: realizado, previsto e atrasado, com saldo acumulado (sem migration) → [[ADR-020 Fluxo de caixa a partir do que já está registrado]]
- [x] Auditoria de contas: verificações automáticas, aprovação/pendência e correção de guia (migration 021) → [[ADR-021 Auditoria de contas antes do envio]]
- [x] Migration 021 aplicada no Supabase (08/12/2026), antes do merge do PR da Auditoria de contas
- [x] Segurança do paciente: notificação não punitiva, análise, plano de ação e prazo Notivisa (migration 022) → [[ADR-022 Segurança do paciente e notificação de eventos]]
- [x] Migration 022 aplicada no Supabase (08/12/2026), antes do merge do PR da Segurança do paciente
- [x] Higienização: terminal na alta com bloqueio do leito, concorrente diária e checklist (migration 023) → [[ADR-023 Higienização e liberação de leitos]]
- [x] Migration 023 aplicada no Supabase (08/12/2026), antes do merge do PR da Higienização
- [x] CME: cargas com indicador químico e biológico, validade, uso do kit no paciente e recolhimento (migration 024) → [[ADR-024 CME e rastreabilidade de kits]]
- [x] Migration 024 aplicada no Supabase (08/12/2026), antes do merge do PR da CME
- [x] Anatomia patológica: coleta ao laudo, comunicação ao médico e prazos de 30 e 60 dias (migration 025) → [[ADR-025 Anatomia patológica e prazos legais do paciente oncológico]]
- [x] Migration 025 aplicada no Supabase (08/12/2026), antes do merge do PR da Anatomia patológica
- [x] Agência transfusional: tipagem, compatibilidade ABO/Rh, prova cruzada, conferência da bolsa e reação na hemovigilância (migration 026) → [[ADR-026 Agência transfusional e hemovigilância]]
- [x] Migration 026 aplicada no Supabase (08/12/2026), antes do merge do PR da Agência transfusional
- [x] Pronto-atendimento: classificação de risco, neutropenia febril e sepse com antibiótico em 60 min, desfecho (migration 027) → [[ADR-027 Pronto-atendimento oncológico e classificação de risco]]
- [x] Migration 027 aplicada no Supabase (08/12/2026), antes do merge do PR do Pronto-atendimento
- [x] Prescrição de quimioterapia: dose por SC/peso/AUC, teto e cumulativa, dupla checagem da farmácia (migration 028) → [[ADR-028 Prescrição de quimioterapia e dupla checagem]]
- [x] Migration 028 aplicada no Supabase (08/12/2026), antes do merge do PR da Prescrição de QT
- [x] Enfermagem: sinais vitais, checagem à beira do leito com dupla conferência, reações e extravasamento (migration 029) → [[ADR-029 Enfermagem na central de infusão e checagem à beira do leito]]
- [x] Migration 029 aplicada no Supabase (08/12/2026), antes do merge do PR da Enfermagem
- [x] Laboratório: pedido, coleta, resultados, valor crítico com leitura de volta, liberação por outra pessoa, ligação com a prescrição de QT (migration 030) → [[ADR-030 Laboratório, valor crítico e liberação laboratorial da quimioterapia]]
- [x] Migration 030 aplicada no Supabase (08/12/2026), antes do merge do PR do Laboratório
- [x] CCIH: antimicrobiano com revisão no 3º dia, IRAS com germe multirresistente, precauções de isolamento na central de infusão (migration 031) → [[ADR-031 CCIH, antimicrobiano com revisão no 3º dia e precauções]]
- [x] Migration 031 aplicada no Supabase (08/12/2026), antes do merge do PR da CCIH
- [x] Imunização: lotes e validade, esquema com intervalo mínimo, vacina viva bloqueada em quimioterapia, carteira e rede de frio (migration 032) → [[ADR-032 Imunização, vacina viva na quimioterapia e rede de frio]]
- [x] Migration 032 aplicada no Supabase (08/12/2026), antes do merge do PR da Imunização
- [x] Nutrição: avaliação com NRS 2002 e caquexia, metas de energia e proteína, prescrição dietética oral ou enteral, alerta na quimioterapia (migration 033) → [[ADR-033 Nutrição, NRS 2002, caquexia e prescrição dietética]]
- [x] Migration 033 aplicada no Supabase (08/12/2026), antes do merge do PR da Nutrição
- [x] Prontuário eletrônico: alergias, problemas por CID-10, evoluções SOAP imutáveis com adendo, resumo e linha do tempo; alergia na QT e na infusão (migration 034) → [[ADR-034 Prontuário eletrônico, alergias e evolução assinada com adendo]]
- [x] Migration 034 aplicada no Supabase (08/12/2026), antes do merge do PR do Prontuário
- [ ] Em produção, registrar as alergias conhecidas dos pacientes em tratamento (ou "nega alergias")
- [x] SOS / emergência interna: códigos azul, amarelo e não clínicos, cronologia com metas de choque e adrenalina, debriefing, carrinho de emergência (migration 035) → [[ADR-035 SOS, código azul com metas de tempo e carrinho de emergência]]
- [x] Migration 035 aplicada no Supabase (08/12/2026), antes do merge do PR do SOS
- [x] Custos por absorção: centros de custo, rateio das contas a pagar, materiais ao custo médio, absorção do apoio, custo por procedimento (migration 036) → [[ADR-036 Custos por absorção, rateio e custo por procedimento]]
- [x] Migration 036 aplicada no Supabase (08/12/2026), antes do merge do PR dos Custos
- [ ] Em produção, carregar e revisar os centros de custo (aba Custos, administrador) e ratear as contas a pagar de cada mês
- [x] Orçamento anual por centro de custo: planejado x realizado, aprovação e reabertura justificada (migration 037) → [[ADR-037 Orçamento anual por centro de custo, planejado x realizado]]
- [x] Migration 037 aplicada no Supabase (08/12/2026), antes do merge do PR do Orçamento
- [ ] Em produção, criar o orçamento do ano (aba Orçamento), ajustar por centro e aprovar
- [x] Patrimônio: tombamento, depreciação linear no custo do centro, transferência, baixa e inventário físico (migration 038) → [[ADR-038 Patrimônio, depreciação linear no custo do centro e inventário físico]]
- [x] Migration 038 aplicada no Supabase (08/12/2026), antes do merge do PR do Patrimônio
- [ ] Em produção, tombar os bens com data e valor de aquisição (ligando os equipamentos) e fazer o primeiro inventário
- [x] Controle bancário: contas, extrato OFX/CSV, conciliação sugerida, automática e manual (migration 039) → [[ADR-039 Controle bancário, extrato OFX-CSV e conciliação]]
- [x] Migration 039 aplicada no Supabase (08/12/2026), antes do merge do PR do Controle bancário
- [ ] Em produção, cadastrar as contas bancárias com o saldo de abertura e importar o extrato
- [x] Visitas: portaria com crachá, limites, precauções da CCIH, regras de idade e restrições por paciente (migration 040) → [[ADR-040 Visitas, portaria com crachá, precauções e restrições]]
- [x] Migration 040 aplicada no Supabase (08/12/2026), antes do merge do PR das Visitas
- [x] SAC / Ouvidoria: manifestações com prazo em dias úteis, parecer, resposta, reabertura e pesquisa de satisfação com NPS (migration 041) → [[ADR-041 SAC, ouvidoria com prazo e pesquisa de satisfação (NPS)]]
- [x] Migration 041 aplicada no Supabase (08/12/2026), antes do merge do PR do SAC
- [x] Tesouraria: caixa da recepção com turnos, recebimento particular com troco, sangria, estorno, fechamento cego e conferência (migration 042) → [[ADR-042 Tesouraria, caixa da recepção com fechamento cego]]
- [x] Migration 042 aplicada no Supabase (08/12/2026), antes do merge do PR da Tesouraria
- [ ] Cadastrar os caixas (guichês) em produção (admin, aba Caixa)
- [x] SAME: arquivo de prontuários físicos com volumes, pedidos com prazo, extravio e separação da agenda (migration 043) → [[ADR-043 SAME, arquivo de prontuários físicos]]
- [x] Migration 043 aplicada no Supabase (08/12/2026), antes do merge do PR do SAME
- [x] Rouparia: enxoval por local, cota por setor, lavanderia com kg, relave, condenadas e baixas (migration 044) → [[ADR-044 Rouparia, enxoval por local e lavanderia]]
- [x] Datas: e2e e serviços de APAC/LigaZap no fuso do tenant (falhavam entre 21h e 24h)
- [x] Migration 044 aplicada no Supabase (09/12/2026), antes do merge do PR da Rouparia
- [ ] Cadastrar peças, setores, cotas e a entrada do enxoval em produção (admin, aba Rouparia)
- [x] Planejamento estratégico: planos de ação 5W2H com andamento, reprogramação, evidência e painel (migration 045) → [[ADR-045 Planejamento estratégico, planos de ação 5W2H]]
- [x] Migration 045 aplicada no Supabase (09/12/2026), antes do merge do PR do Planejamento
- [x] BSC: objetivos por perspectiva, indicadores com meta e tolerância, farol, análise crítica e vínculo com plano de ação (migration 046) → [[ADR-046 BSC, objetivos, indicadores e farol]]
- [x] Migration 046 aplicada no Supabase (09/12/2026), antes do merge do PR do BSC
- [ ] Cadastrar os objetivos e indicadores do planejamento estratégico em produção (admin, aba BSC)
- [x] Licitações e contratos: propostas, homologação por menor preço, contrato com aditivos até 25% e execução que lança o título a pagar (migration 047) → [[ADR-047 Licitações e contratos]]
- [x] Tela: "hoje" no fuso do hospital (antes, em navegador fora do fuso, a data do dia podia sair errada à noite)
- [x] Migration 047 aplicada no Supabase (09/12/2026), antes do merge do PR de Licitações
- [ ] Cadastrar os contratos vigentes em produção (abrir o processo de origem na aba Licitações e contratos)
- [x] Projetos de investimento: VPL, TIR, payback, aprovação com justificativa do VPL negativo, desembolsos, revisão e pós-avaliação (migration 048) → [[ADR-048 Projetos de investimento]]
- [x] Migration 048 aplicada no Supabase (09/12/2026), antes do merge do PR de Investimentos
- [x] Check-up: pacotes com devolutiva, preço rateado, pedido com vínculo dos agendamentos, dispensa e etapas (migration 049) → [[ADR-049 Check-up, pacotes com devolutiva]]
- [x] Migration 049 aplicada no Supabase (09/12/2026), antes do merge do PR do Check-up
- [ ] Cadastrar os pacotes de check-up em produção (admin, aba Check-up)
- [x] Home Care: elegibilidade, plano de visitas, agenda da semana, registro das visitas, insumos do estoque, suspensão e alta (migration 050) → [[ADR-050 Home Care]]
- [x] Migration 050 aplicada no Supabase (09/12/2026), antes do merge do PR do Home Care
- [ ] Em produção, admitir os pacientes do home care e gerar a agenda toda semana (recepção, aba Home Care)
- [x] Hemodiálise: máquinas com dedicação HBV e desinfecção, programa com sorologia e prescrição, sessões com UF, faltas e Kt/V mensal (migration 051) → [[ADR-051 Hemodiálise]]
- [x] Tela: campo de múltipla escolha (caixas de seleção) nos formulários
- [x] Migration 051 aplicada no Supabase (09/12/2026), antes do merge do PR da Hemodiálise
- [ ] Em produção, cadastrar as máquinas de diálise (admin) e incluir os pacientes do programa (recepção, aba Hemodiálise)
- [x] Transplantes: lista de espera com soro de 90 dias, ofertas com ABO e prova cruzada, transplante com isquemia fria e seguimento (migration 052) → [[ADR-052 Transplantes]]
- [x] Migration 052 aplicada no Supabase (09/12/2026), antes do merge do PR de Transplantes
- [ ] Em produção, inscrever os pacientes já listados na central com o RGCT (recepção, aba Transplantes)
- [x] Conforto e Dietas: cardápio, mapa de dietas pela prescrição e alergias, jejum, refeição de acompanhante, aceitação e pedidos de conforto (migration 053) → [[ADR-053 Conforto e Dietas]]
- [x] Migration 053 aplicada no Supabase (09/12/2026), antes do merge do PR de Conforto e Dietas
- [ ] Em produção, publicar o cardápio e gerar o mapa de cada refeição (copa, aba Conforto e Dietas)
- [x] SUS AIH: laudo, autorização do gestor, internação e alta (motivo de saída, mudança de procedimento, longa permanência), lote por competência, retorno e reapresentação (migration 054) → [[ADR-054 SUS AIH]]
- [x] Migration 054 aplicada no Supabase (09/12/2026), antes do merge do PR de SUS AIH
- [ ] Em produção, emitir os laudos das próximas internações SUS (recepção, aba SUS AIH)
- [x] Contabilidade: plano de contas, partidas dobradas e estorno, integração com o operacional, fechamento da competência, balancete, razão, DRE e balanço (migration 055) → [[ADR-055 Contabilidade]]
- [x] Migration 055 aplicada no Supabase (09/12/2026), antes do merge do PR de Contabilidade
- [ ] Em produção, o admin carrega o plano padrão e confere as contas de integração; o faturamento integra e fecha as competências (aba Contabilidade)
- [ ] Em produção, carregar e revisar o catálogo de vacinas e receber os lotes
- [ ] Em produção, registrar as bolsas recebidas do hemocentro (aba Agência transfusional → Receber bolsa)
- [ ] Em produção, cadastrar os kits e caixas reais da CME (aba CME → Novo kit)
- [ ] Em produção, cadastrar o SUS na aba Convênios (com a cobertura) e o SIGTAP/instrumento dos procedimentos e o CBO/CNS dos médicos (aba SUS BPA → Cadastro SUS)
- [ ] Em produção, cadastrar os fornecedores reais e conferir o estoque mínimo dos itens
- [ ] LigaZap: assinar o evento `report.ready` e enviar a `mensagem_whatsapp` ao paciente
- [ ] Em produção, cadastrar os planos de preventiva dos equipamentos reais (aba Manutenção, perfil admin)
- [ ] Em produção, marcar os feriados de 2026 e 2027 na aba Bloqueios (e os municipais com "Novo bloqueio")
- [ ] Em produção, cadastrar as drogas e doses dos protocolos reais (aba Prescrição de QT → Protocolos e doses)
- [ ] Em produção, carregar e revisar o catálogo de exames (aba Laboratório → Catálogo de exames → Carregar catálogo padrão)
- [x] Conector ligado no LigaZap (dez/2026): a grade dos profissionais vem daqui (`GET /ligazap/grade`, operação `listarGrade`) → [[Ligar o LigaZap]]
- [x] Painel: aba Pacientes (busca, cadastro, edição) e seleção de paciente no agendamento; login sem chaves de demonstração; encaixe no fuso do hospital
- [x] Desativar os tenants de demonstração `esperanca`/`oncovida` (e seus webhooks) no Supabase
- [ ] Cadastrar o hospital real com `npm run tenant:import` → [[Cadastrar hospital]] (por ora o ambiente de testes é o fictício `hospital-exemplo`)
- [x] Importador: fornecedores, estoque com saldo inicial (uma vez, pela contagem física) e itens por procedimento/protocolo → [[Cadastrar hospital]]
- [x] Desempenho: cada ida ao banco custa ~95 ms (Render Virginia ↔ Supabase São Paulo); transação numa ida, pool com conexões vivas, listas e lotes sem N+1, teto de consultas por GET no e2e → [[ADR-056 Idas ao banco]]
- [x] Desempenho: suspensão do plano de radioterapia em lote (63 → 13 consultas)
- [x] Desempenho: painéis com indicadores numa consulta só (Contabilidade 21 → 13, Home Care 14 → 9, Transplantes 13 → 11, Hemodiálise 12 → 11)
- [x] Revisão de segurança: SQL, RLS, senhas/tokens e painel conferidos; CSP, cabeçalhos de segurança e limite de requisições por credencial → [[ADR-057 Revisão de segurança]]
- [x] CPF e telefone de pacientes cifrados no banco (Vault + pgcrypto, busca por HMAC; view `patients` transparente) → [[ADR-058 CPF e telefone cifrados]]
- [x] Estoque por lote e validade: baixa FEFO, lote vencido não conta no dia do atendimento, cota diária (FDG-18F), descarte e lotes a vencer → [[ADR-059 Estoque por lote]]
- [x] Agenda multidisciplinar: jornadas sequenciais (mesmo dia, espera curta) e consultas conjuntas, tudo ou nada, cancelamento do grupo → [[ADR-060 Agenda multidisciplinar]]
- [x] FHIR R4 de leitura da agenda (Patient, Practitioner, Location, Schedule, Slot, Appointment) com chave `integracao_fhir` → [[ADR-061 FHIR R4 de leitura]]
- [x] Login pelo provedor do hospital (OIDC: Google, Microsoft, Keycloak) para usuários nominais, com senha bloqueável → [[ADR-062 Login pelo provedor do hospital]] · [[Ligar o login pelo provedor]]
- [x] Guias TISS 4.03.00: solicitação SP/SADT em XML (validada no XSD da ANS), pendências antes de gerar e importação da resposta da operadora → [[ADR-063 Guias TISS]]
- [x] Lote de faturamento TISS (ENVIO_LOTE_GUIAS): guias de cobrança SP/SADT e de consulta validadas no XSD, pendências, protocolo, recusa e cancelamento → [[ADR-064 Lote de faturamento TISS]]
- [x] Demonstrativo de análise de conta TISS: prévia por guia, pago e glosa com código TISS pelo retorno de convênio → [[ADR-065 Demonstrativo TISS]]
- [x] Recurso de glosa TISS (RECURSO_GLOSA): guia de recurso por lote, validada no XSD, protocolo pelo recibo, glosas recorridas → [[ADR-066 Recurso de glosa TISS]]
- [x] Painel do faturamento: funil do ciclo TISS por convênio, valores, prazo médio de recebimento e alertas do que está parado → [[ADR-067 Painel do faturamento]]
- [x] Análise de glosas: motivo (Tabela 38 da TUSS), convênio, procedimento, profissional e mês, com Pareto e sugestão por motivo → [[ADR-068 Análise de glosas]]
- [x] Conciliação de repasse agrupado (vários demonstrativos num crédito) e líquido de impostos retidos na fonte → [[ADR-069 Repasse agrupado e retenções]]
- [x] Retenções na fonte na contabilidade (lançamento, estorno ao refazer, plano completado) e relatório por convênio → [[ADR-070 Retenções na fonte na contabilidade]]
- [x] Planilhas (CSV) do painel do faturamento, análise de glosas, extrato conciliado e retenções, com auditoria → [[ADR-071 Planilhas das telas financeiras]]
- [x] Planilhas da contabilidade (diário, balancete, razão, DRE e balanço) para o contador → [[ADR-072 Planilhas da contabilidade]]
- [x] Fluxo de caixa pelo banco: saldo inicial do extrato, crédito na data do banco e prazo pela mediana de 12 meses → [[ADR-073 Fluxo de caixa pelo banco]]
- [x] Margem por convênio e procedimento (receita líquida da glosa − custo por absorção), prejuízos e planilha → [[ADR-074 Margem por convênio]]
- [x] Simulador de reajuste por convênio e procedimento (empatar, margem alvo), sem gravar → [[ADR-075 Simulador de reajuste]]
- [x] Reajuste de tabela com vigência: aditivo, preço pela data do atendimento, contas atualizadas, complemento das faturadas, cancelamento → [[ADR-076 Reajuste com vigência]]
- [x] Cobrança complementar de reajuste: complemento da conta em lote, lote TISS complementar, absorção no relote, demonstrativo somando as guias → [[ADR-077 Cobrança complementar de reajuste]]
- [x] Banco × contabilidade: saldo do extrato contra a conta de Bancos, com o que explica a diferença do mês e planilha → [[ADR-078 Banco × contabilidade]]
- [x] Pacote do contador: ZIP da competência com diário, balancete, DRE, balanço, retenções, banco × contabilidade e LEIAME das pendências → [[ADR-079 Pacote do contador]]
- [x] Honorários médicos: regras por profissional (produção, fixo ou recebido, com vigência), apuração mensal com título em contas a pagar, extrato e planilha → [[ADR-080 Honorários médicos]]
- [x] Retenções na fonte em contas a pagar: nota pelo bruto, título pelo líquido, guias por tributo e competência (complementar), relatório, contabilidade e custos → [[ADR-081 Retenções em contas a pagar]]
- [x] Recebíveis de cartão: maquininha com taxa e prazo, recebível por parcela, conciliação do crédito, fluxo pelo líquido e contabilidade → [[ADR-082 Recebíveis de cartão]]
- [x] Antecipação de recebíveis de cartão: simulação, desconto em reais ou taxa ao mês, crédito único conciliado, cancelamento e despesa de antecipação → [[ADR-083 Antecipação de recebíveis de cartão]]
- [x] DMED: responsável financeiro do paciente (CPF cifrado), prévia do ano com pendências e arquivo no leiaute do PGD Dmed → [[ADR-084 DMED]]
- [x] Cobrança de particulares: carteira por idade, contatos e promessas, lembrete pelo LigaZap, régua e desconto negociado → [[ADR-085 Cobrança de particulares]]
- [ ] LigaZap: assinar o evento `billing.reminder` e enviar a `mensagem_whatsapp` ao paciente
- [x] LGPD: pedidos do titular com prazo e identidade, resposta do encarregado, guarda do prontuário, consentimentos e relatório do titular → [[ADR-086 LGPD - pedidos do titular e consentimentos]]
- [ ] Em produção, nomear o encarregado (DPO), publicar o canal de atendimento ao titular e treinar a recepção para registrar os pedidos na aba LGPD
- [x] NFS-e: DPS de particular e de convênio, ISS e retenções, dados para o Emissor Nacional, número e chave da nota, cancelamento e livro do mês → [[ADR-087 NFS-e - controle com o Emissor Nacional]]
- [ ] Em produção, o admin preenche a configuração da NFS-e (inscrição municipal, IBGE, regime, alíquota e código de serviço conferidos com o contador) e o CNPJ de cada operadora
- [ ] Avaliar o envio automático da DPS (XML assinado com o certificado A1 da clínica, API da Sefin Nacional) quando algum cliente pedir
- [x] Escala de plantão: setores, turnos e cobertura, escalar com checagem de sobreposição, jornada e descanso, troca, permuta, confirmação e fechamento do mês → [[ADR-088 Escala de plantão]]
- [ ] Em produção, o admin cadastra setores, turnos (com o valor do plantão) e a cobertura mínima; avaliar um papel de coordenador de escala se os clientes pedirem
- [x] Teleconsulta: consulta agendada vira teleconsulta, link pessoal do paciente com termo CFM 2.314/2022 registrado, sala Jitsi, entrada e encerramento com baixa da consulta → [[ADR-089 Teleconsulta]]
- [ ] LigaZap: assinar o evento `appointment.telehealth` e enviar a `mensagem_whatsapp` (link da teleconsulta) ao paciente
- [ ] Em produção, definir o servidor de vídeo (meet.jit.si pede login Google/GitHub do moderador; avaliar Jitsi próprio) e revisar o termo de teleconsulta com o jurídico; conferir `PUBLIC_BASE_URL` no Render
- [x] Portal do paciente: link pessoal sem senha com data de nascimento, agendamentos e preparo, confirmar e cancelar, laudos, financeiro, consentimentos e pedidos LGPD → [[ADR-090 Portal do paciente]]
- [ ] LigaZap: assinar o evento `patient.portal` e oferecer o portal na conversa ("meus agendamentos", "meus dados") chamando `POST /api/v1/portal/links` com o telefone
- [ ] Em produção, completar a data de nascimento dos pacientes (o portal exige) e divulgar o portal na recepção
- [x] Assinatura eletrônica: modelos com versão, documento congelado com SHA-256, link com data de nascimento ou portal, assinatura e recusa com evidências, comprovante → [[ADR-091 Assinatura eletrônica]]
- [ ] Em produção, o admin cadastra os modelos (revisar TCLE e contrato com o jurídico) e o LigaZap assina o evento `document.signature_requested`
- [ ] Avaliar assinatura avançada (ICP-Brasil, gov.br) para documentos do médico, quando algum cliente pedir
- [x] Vendas da adquirente: importação do relatório CSV da maquininha, conferência de taxa, valor, modalidade e parcelas, vendas só de um lado, resolução e desfazer → [[ADR-092 Vendas da adquirente]]
- [ ] Em produção, o financeiro importa o relatório de vendas de cada maquininha (semanal); se um layout não for reconhecido, acrescentar o título da coluna aos sinônimos
- [x] Comissões de equipe e parceiros: comissionados com código de indicação, regras com vigência, atribuição pela recepção ou pelo bot, apuração com título (parceiro) ou folha (funcionário), estorno e cancelamento → [[ADR-093 Comissões]]
- [ ] Em produção, o admin cadastra os comissionados e as regras (contrato com cada parceiro; política de comissão da equipe validada pelo RH/contador)
- [ ] LigaZap: quando o paciente informar um código de indicação na conversa, chamar `POST /api/v1/comissoes/atribuicoes` com o protocolo e o `codigo_indicacao`
- [x] Orçamento particular: procedimentos e itens livres, desconto com limite, link com data de nascimento, aceite com evidências, recusa, conversão em agendamento com rateio na conta → [[ADR-094 Orçamento particular]]
- [ ] LigaZap: assinar o evento `quote.sent` e enviar a `mensagem_whatsapp` (link do orçamento) ao paciente
- [ ] Em produção, conferir o preço particular dos procedimentos (Cadastro) antes do primeiro orçamento; avaliar mostrar os orçamentos em aberto no portal do paciente
- [x] Autoagendamento pelo portal: consulta e exame liberados ao bot, horários livres com cobertura e preparo, limite de marcações, sem duplicar procedimento, fila de espera → [[ADR-095 Autoagendamento pelo portal]]
- [ ] Em produção, revisar quais procedimentos ficam liberados ao bot (`bot_bookable`): agora também valem para o portal do paciente
- [x] Atestado médico e declaração de comparecimento: médico com CRM, CID com autorização, período do atendimento, código de verificação com conferência pública, cancelamento e portal → [[ADR-096 Atestado e declaração de comparecimento]]
- [ ] Em produção, cadastrar o CRM de todos os médicos e marcar chegada e término nos atendimentos (a declaração usa esses horários); acompanhar se a Res. CFM 2.382/2024 (Atesta CFM) volta a valer
- [x] Receituário ambulatorial: simples, controle especial (listas C, 2 vias, 30 dias) e antimicrobiano (2 vias, 10 dias), em nome do médico do atendimento, com código de verificação e portal → [[ADR-097 Receituário ambulatorial]]
- [ ] Em produção, o admin preenche os dados do emitente (aba Receitas → Dados do emitente); avaliar a receita eletrônica (RDC 1000/2025: ICP-Brasil e SNCR) quando o SNCR estiver disponível
- [x] Retorno programado: registro no atendimento, situação pela agenda, aviso e busca ativa pelo WhatsApp (8h–20h, pg_cron), marcação pelo portal → [[ADR-098 Retorno programado]]
- [ ] Em produção, conferir o job `ligasystem-retornos` no pg_cron e combinar com o LigaZap a resposta ao `follow_up.due`
- [x] Painel de chamada: senha na chegada com prioridade legal, chamada por sala, TV sem login e sem script, espera medida, senha no portal → [[ADR-099 Painel de chamada]]
- [ ] Em produção, o admin cria o painel da TV da recepção (aba Chamada → Painéis de TV)
- [x] Questionário pré-consulta: resposta pelo portal (30 dias antes) ou pela recepção, conferência das alergias com o prontuário e revisão que as registra → [[ADR-100 Questionário pré-consulta]]
- [ ] Em produção, combinar com o LigaZap um lembrete com o link do portal para responder o questionário; avaliar perguntas por especialidade
- [x] Encaminhamento: guia interna (situação pela agenda, prazo pela prioridade) e externa (contrarreferência), conferência em /verificar e portal → [[ADR-101 Encaminhamento]]
- [ ] Em produção, conferir que cada especialidade que recebe encaminhamento tem a consulta (primeira consulta) ativa no cadastro e acompanhar os atrasados na aba Encaminhamentos
- [x] Pedido de exames: exames do hospital (situação pela agenda, preparo na guia) e de fora, conferência em /verificar com os exames e portal → [[ADR-102 Pedido de exames]]
- [ ] Em produção, conferir o tipo (exame) e o preparo dos procedimentos de exame no cadastro; avaliar um lembrete pelo WhatsApp para o exame pedido e ainda não marcado
- [x] Relatório médico: perícia/INSS, escola, trabalho ou outro; CID só com autorização; conferência em /verificar sem texto nem CID e portal → [[ADR-103 Relatório médico]]
- [x] Chegada por QR code: código da TV que muda a cada 5 min, senha pelo portal, prioridade da idade e o resto pela recepção → [[ADR-104 Chegada por QR code]]
- [ ] Em produção, ligar o QR da chegada na TV da recepção (aba Chamada → Painéis de TV) e avisar os pacientes; avaliar com o LigaZap mandar o link do portal no lembrete do dia
- [x] Diário de sintomas: relato pelo portal ou telefone, alarme por regra (febre após a quimio), fila da equipe com prazo e conduta → [[ADR-105 Diário de sintomas]]
- [ ] Em produção, validar as regras de alarme e os prazos (1 h e 24 h) com a enfermagem/oncologia antes de divulgar; definir quem vigia a aba Sintomas fora do horário; avaliar com o LigaZap o aviso do alerta urgente ao plantão
- [x] Busca ativa de faltosos: fila por prioridade (quimio, radio, primeira consulta), tentativas, desfecho, remarcação automática e portal → [[ADR-106 Busca ativa de faltosos]]
- [ ] Em produção, definir quem cuida da aba Faltosos e o roteiro da ligação; combinar com o LigaZap a mensagem ao faltoso (evento appointment.no_show)
- [x] Reunião multidisciplinar: pauta, quórum, conduta com divergência, execução acompanhada, ata e linha do tempo → [[ADR-107 Reunião multidisciplinar]]
- [ ] Em produção, cadastrar as reuniões fixas (por tipo de tumor) e definir quem secretaria; conferir a especialidade dos médicos no cadastro (o quórum usa)
- [x] Estadiamento e RHC: ficha por tumor primário (CID-O-3, TNM, ECOG, 1º tratamento), fechamento, indicadores e CSV → [[ADR-108 Estadiamento e RHC]]
- [ ] Em produção, definir quem registra o RHC e o prazo de fechamento; confirmar com o INCA o leiaute de importação do SisRHC
- [x] Cuidados paliativos: acompanhamento, ESAS-r e PPS com alertas, diretiva antecipada com alerta no prontuário → [[ADR-109 Cuidados paliativos]]
- [x] Conciliação medicamentosa: lista de casa nas transições, discrepâncias e intervenção farmacêutica, alertas, indicadores e portal → [[ADR-110 Conciliação medicamentosa]]
- [ ] Em produção, definir com a equipe de paliativos quem avalia e o intervalo de revisão; avaliar a ESAS pelo portal e a diretiva no pronto atendimento e na internação
- [ ] Em produção, definir com a farmácia as transições obrigatórias da conciliação; puxar os remédios do questionário pré-consulta
- [x] Farmacovigilância: notificação de reação adversa, Naranjo, alergia no prontuário, envio ao VigiMed, indicadores e CSV → [[ADR-111 Farmacovigilância]]
- [ ] Em produção, definir quem envia ao VigiMed e o prazo interno; ligar a reação infusional da quimio à notificação
- [x] Escalas de risco: Morse e Braden, prevenção, acompanhamento da internação com prazos, alerta no prontuário e indicadores → [[ADR-112 Escalas de risco]]
- [ ] Em produção, validar com a enfermagem as listas de prevenção e o prazo de reavaliação por setor
- [x] Cateter de longa permanência: implante, manutenção, complicações, retirada, alertas, indicadores e portal → [[ADR-113 Cateter de longa permanência]]
- [ ] Em produção, aviso pelo LigaZap da manutenção vencida do cateter; ligar o uso à punção da central de infusão
- [x] Pesquisa clínica: estudos, triagem, TCLE, inclusão, visitas com janela, eventos adversos e aviso no prontuário → [[ADR-114 Pesquisa clínica]]
- [ ] Em produção, definir com a coordenação de pesquisa quem faz a triagem e o registro; ligar as visitas do estudo à agenda
- [x] Oncogenética: triagem com critérios, encaminhamento, aconselhamento, resultado e alerta no prontuário → [[ADR-115 Oncogenética]]
- [ ] Em produção, revisar os critérios com o serviço de genética; triagem pelo questionário pré-consulta
- [x] Controle da dor oncológica: plano pela escada da OMS, equivalente de morfina, conversão de opioides, reavaliação e alertas → [[ADR-116 Controle da dor oncológica]]
- [ ] Em produção, validar fatores e regras com a equipe de dor e a farmácia; ligar o plano à prescrição e o resgate à checagem de enfermagem
- [x] Distress psicossocial: termômetro, lista de problemas, revisão com encaminhamentos, portal, alertas e indicadores → [[ADR-117 Distress psicossocial]]
- [ ] Em produção, validar o corte e o mapa de serviços com a psicologia e o serviço social; convite pelo LigaZap; aviso imediato do risco de autolesão vindo do portal
- [x] Navegação do paciente: marcos, prazos de 30 e 60 dias, contatos, barreiras, alertas e indicadores → [[ADR-118 Navegação do paciente]]
- [ ] Em produção, abrir a navegação a partir do encaminhamento ou do laudo maligno; lembrete do próximo contato pelo LigaZap
- [x] Oncofertilidade: faixa etária, aconselhamento antes do tratamento, encaminhamento, preservação, alertas e indicadores → [[ADR-119 Oncofertilidade]]
- [ ] Em produção, validar faixa e riscos com a oncologia; abrir a partir da prescrição de quimioterapia ou do plano de radioterapia
- [x] Plano de sobrevivência: tratamentos, efeitos tardios pelos agentes, seguimento, substituição e portal → [[ADR-120 Plano de sobrevivência]]
- [x] Toxicidade por ciclo: CTCAE com hemograma, conduta e trava da prescrição de QT a partir do 2º ciclo → [[ADR-121 Toxicidade por ciclo]]
- [x] Consentimento para quimioterapia: termo pelo protocolo, assinatura eletrônica ou em papel, revogação e trava do 1º ciclo → [[ADR-122 Consentimento para quimioterapia]]
- [x] Rastreamento oncológico: mama, colo e colorretal, classificação e próxima data, alterado com encaminhamento e convocação → [[ADR-123 Rastreamento oncológico]]
- [x] Biomarcadores tumorais: interpretação, origem, terapias-alvo, contraindicação e alerta na prescrição → [[ADR-124 Biomarcadores tumorais]]
- [x] Resposta RECIST 1.1: lesões-alvo, soma, nadir, resposta, melhor resposta e progressão → [[ADR-125 Resposta RECIST]]
- [x] Manipulação de QT: preparo, dupla checagem, etiqueta, descarte e trava na administração → [[ADR-126 Manipulação de quimioterapia]]
- [x] Marcadores séricos: curva, elevação, tempo de duplicação do PSA e ciência → [[ADR-127 Marcadores tumorais séricos]]
- [x] Linfedema: perimetria, volume, RVC, classificação, fisioterapia e alertas → [[ADR-128 Linfedema]]
- [x] Cardio-oncologia: FEVE, queda em pontos, suspensão do anti-HER2 com bloqueio da prescrição → [[ADR-129 Cardio-oncologia]]
- [x] Risco de trombose: escore de Khorana, decisão sobre a profilaxia e alerta na prescrição → [[ADR-130 Risco de trombose (Khorana)]]
- [x] Profilaxia com G-CSF: risco do protocolo, fatores do paciente, decisão e alerta na prescrição → [[ADR-131 Profilaxia com G-CSF]]
- [x] Triagem geriátrica G8: escore, AGA e alerta na prescrição → [[ADR-132 Avaliação geriátrica (G8)]]
- [x] Hepatite B antes da QT: categoria, conduta, decisão e bloqueio do anti-CD20 → [[ADR-133 Hepatite B antes da quimioterapia]]
- [x] Síndrome de lise tumoral: risco, Cairo-Bishop, profilaxia e alerta na prescrição → [[ADR-134 Síndrome de lise tumoral]]
- [x] Antiemético: risco emetogênico do protocolo, esquema contra a MASCC/ESMO → [[ADR-135 Risco emetogênico e antiemético]]
- [x] Proteção óssea: avaliação odontológica, dose pelo clearance, hipocalcemia e osteonecrose → [[ADR-136 Proteção óssea]]
- [x] Imunoterapia: irAE por órgão e grau, conduta da ASCO e bloqueio do checkpoint → [[ADR-137 Imunoterapia e eventos imunomediados]]
- [x] QTc: Fridericia, variação sobre a base e bloqueio acima de 500 ms → [[ADR-138 QTc e drogas que prolongam o QT]]
- [x] Profilaxia anti-infecciosa: pneumocistose e herpes pelos fatores de risco → [[ADR-139 Profilaxia anti-infecciosa]]
- [x] Dessensibilização: 12 passos em 3 bolsas, sessões e contraindicação → [[ADR-140 Dessensibilização]]
- [x] Plano de ciclos de QT: todos os ciclos agendados, adiamento em cascata → [[ADR-141 Plano de ciclos de QT]]
- [x] Remarcação em lote: bloqueio, ausência ou lista, proposta sem conflito → [[ADR-142 Remarcação em lote]]
- [x] Risco de falta e confirmação ativa: escore, prioridade e ligações → [[ADR-143 Risco de falta e confirmação ativa]]
- [x] Transporte do paciente: TFD e ambulância ligados ao agendamento, revisão automática → [[ADR-144 Transporte do paciente]]
- [x] Fila cirúrgica: prioridade, prazo, pendências pré-operatórias e agendamento pela fila → [[ADR-145 Fila cirúrgica]]
- [x] Cotas de vagas por convênio: reserva por categoria na busca e no agendamento → [[ADR-146 Cotas de vagas por convênio]]
- [x] Agendamento recorrente: séries em dias fixos, alteração e encerramento → [[ADR-147 Agendamento recorrente]]
- [x] Overbooking pelo risco de falta: regra por profissional, limite por turno e resultado → [[ADR-148 Overbooking pelo risco de falta]]
- [x] Atendimento em grupo: sessão que reserva a agenda, inscrição, espera e presença → [[ADR-149 Atendimento em grupo]]
- [x] Atraso do profissional: aviso pelo WhatsApp com a nova previsão e espera na recepção → [[ADR-150 Atraso do profissional]]
- [x] Indicadores de acesso: terceira vaga livre, ocupação, faltas, antecedência e espera → [[ADR-151 Indicadores de acesso]]
- [x] Preferências do paciente: dias, turno e profissional na busca e na remarcação → [[ADR-152 Preferências do paciente]]
- [x] Pedido de encaixe com decisão do médico e aviso de recusa → [[ADR-153 Pedido de encaixe]]
- [x] Substituição de profissional no mesmo horário → [[ADR-154 Substituição de profissional]]
- [x] Reserva temporária de vaga → [[ADR-155 Reserva temporária de vaga]]
- [x] Calendário iCal do profissional → [[ADR-156 Calendário do profissional]]
- [x] Interconsulta (pedido de parecer) com prazo e resposta → [[ADR-157 Interconsulta]]
- [x] Mapa de ocupação da agenda por dia e hora → [[ADR-158 Mapa de ocupação]]
- [x] Regra de retorno sem cobrança → [[ADR-159 Regra de retorno]]
- [x] Política de faltas → [[ADR-160 Política de faltas]]
- [x] Pré-requisitos de agendamento → [[ADR-161 Pré-requisitos de agendamento]]
- [x] Necessidades de acessibilidade → [[ADR-162 Necessidades de acessibilidade]]
- [x] Janela de agendamento → [[ADR-163 Janela de agendamento]]
- [x] Motivos de cancelamento → [[ADR-164 Motivos de cancelamento]]
- [x] Limite de remarcações → [[ADR-165 Limite de remarcações]]
- [x] Responsável pelo paciente → [[ADR-166 Responsável pelo paciente]]
- [x] Consulta de resultado → [[ADR-167 Consulta de resultado]]
- [x] Pré-check-in → [[ADR-168 Pré-check-in]]
- [x] Intervalo mínimo entre exames → [[ADR-169 Intervalo mínimo entre exames]]
- [x] Saldo de sessões autorizadas → [[ADR-170 Saldo de sessões autorizadas]]
- [x] Documentos exigidos → [[ADR-171 Documentos exigidos]]
- [x] Registro de óbito → [[ADR-172 Registro de óbito]]
- [x] Vagas protegidas → [[ADR-173 Vagas protegidas]]
- [x] Atendimento sem hora marcada → [[ADR-174 Atendimento sem hora marcada]]
- [x] Taxa de falta e cancelamento tardio → [[ADR-175 Taxa de falta e cancelamento tardio]]
- [x] Orientações pós-procedimento → [[ADR-176 Orientações pós-procedimento]]
- [x] Limite diário por profissional → [[ADR-177 Limite diário por profissional]]
- [x] Reativação de pacientes sem retorno → [[ADR-178 Reativação de pacientes sem retorno]]
- [x] Pontualidade e duração real → [[ADR-179 Pontualidade e duração real]]
- [x] Duplicidade por especialidade → [[ADR-180 Duplicidade por especialidade]]
- [x] Restrição de idade e sexo → [[ADR-181 Restrição de idade e sexo]]
- [x] Mutirão de atendimento → [[ADR-182 Mutirão de atendimento]]
- [x] Comprovante de agendamento → [[ADR-183 Comprovante de agendamento]]
- [x] Check-out da consulta → [[ADR-184 Check-out da consulta]]
- [x] Janela de envio do WhatsApp → [[ADR-185 Janela de envio do WhatsApp]]
- [x] Autorização prévia com prazo → [[ADR-186 Autorização prévia com prazo]]
- [x] Avisos da agenda → [[ADR-187 Avisos da agenda]]
- [x] Destinos dos webhooks → [[ADR-188 Destinos dos webhooks]]
- [x] Distribuição equilibrada entre profissionais → [[ADR-189 Distribuição equilibrada entre profissionais]]
- [x] Espera mínima entre etapas da jornada → [[ADR-190 Espera mínima entre etapas da jornada]]
- [x] Limite de marcações futuras → [[ADR-191 Limite de marcações futuras]]
- [x] Lembrete do dia → [[ADR-192 Lembrete do dia]]
- [x] Prazo para cancelar → [[ADR-193 Prazo para cancelar]]
- [x] Liberação automática → [[ADR-194 Liberação automática]]
- [x] Fila virtual do dia → [[ADR-195 Fila virtual do dia]]
- [x] Previsão de demanda → [[ADR-196 Previsão de demanda]]
- [x] Oferta em cascata → [[ADR-197 Oferta em cascata]]
- [x] Agendamento em família → [[ADR-198 Agendamento em família]]
- [x] Convite para marcar → [[ADR-199 Convite de agendamento]]
- [x] Bloqueio por débito → [[ADR-200 Bloqueio por débito]]
- [x] Antecipação de consulta → [[ADR-201 Antecipação de consulta]]
- [x] Ceder a vaga → [[ADR-202 Ceder a vaga]]
- [x] Sobreaviso do dia → [[ADR-203 Sobreaviso do dia]]
- [x] Agenda do dia do profissional → [[ADR-204 Agenda do dia do profissional]]
- [x] Troca de horário entre pacientes → [[ADR-205 Troca de horário entre pacientes]]
- [x] Segunda opinião → [[ADR-206 Segunda opinião]]
- [x] Prazo clínico na lista de espera → [[ADR-207 Prazo clínico na lista de espera]]
- [x] Respostas às ofertas pelo WhatsApp → [[ADR-208 Respostas às ofertas pelo WhatsApp]]
- [x] Retorno pós-alta → [[ADR-209 Retorno pós-alta]]
- [x] Agenda durante a internação → [[ADR-210 Agenda durante a internação]]
- [x] Pedido de retorno de ligação → [[ADR-211 Pedido de retorno de ligação]]
- [x] Acompanhante obrigatório → [[ADR-212 Acompanhante obrigatório]]
- [x] Aviso de atraso → [[ADR-213 Aviso de atraso]]
- [x] Preparo confirmado → [[ADR-214 Preparo confirmado]]
- [x] Precaução de contato na agenda → [[ADR-215 Precaução de contato na agenda]]
- [x] Consulta por valor crítico → [[ADR-216 Consulta por valor crítico]]
- [x] Busca sem conflito de precaução → [[ADR-217 Busca sem conflito de precaução]]
- [x] Hora-limite do jejum → [[ADR-225 Hora-limite do jejum]]
- [x] Função renal antes do contraste → [[ADR-226 Função renal antes do contraste]]
- [x] Alergia a látex na agenda → [[ADR-227 Alergia a látex na agenda]]
- [x] Alergia a contraste → [[ADR-228 Alergia a contraste]]
- [x] Segurança na ressonância → [[ADR-229 Segurança na ressonância]]
- [x] Gestação e radiação → [[ADR-230 Gestação e radiação]]
- [x] Peso máximo do equipamento → [[ADR-231 Peso máximo do equipamento]]
- [x] Diabético no jejum → [[ADR-232 Diabético no jejum]]
- [x] Anticoagulante no procedimento invasivo → [[ADR-233 Anticoagulante no procedimento invasivo]]
- [x] Dose de radiação acumulada → [[ADR-234 Dose de radiação acumulada]]
- [x] Lotação da sala de espera → [[ADR-235 Lotação da sala de espera]]
- [x] Suspensão de medicamentos → [[ADR-236 Suspensão de medicamentos]]
- [x] Glicemia antes do PET-CT → [[ADR-237 Glicemia antes do PET-CT]]
- [x] Sedação no exame → [[ADR-238 Sedação no exame]]
- [x] Sintomas respiratórios → [[ADR-239 Sintomas respiratórios]]
- [x] Amamentação no exame → [[ADR-240 Amamentação no exame]]
- [x] Recuperação pós-sedação → [[ADR-241 Recuperação pós-sedação]]
- [x] Ordem dos exames no dia → [[ADR-242 Ordem dos exames no dia]]
- [x] Acesso venoso difícil → [[ADR-243 Acesso venoso difícil]]
- [x] Horário de chegada → [[ADR-244 Horário de chegada]]
- [x] Vacina antes do PET-CT → [[ADR-245 Vacina antes do PET-CT]]
- [x] Plaquetas antes da biópsia → [[ADR-246 Plaquetas antes da biópsia]]
- [x] Entrega do radiofármaco → [[ADR-247 Entrega do radiofármaco]]
- [x] Claustrofobia na RM → [[ADR-248 Claustrofobia na RM]]
- [x] Neutropenia no exame → [[ADR-249 Neutropenia no exame]]
- [x] Peso no dia do PET-CT → [[ADR-250 Peso no dia do PET-CT]]
- [x] Quimioterapia antes do PET-CT → [[ADR-251 Quimioterapia antes do PET-CT]]
- [ ] Produção: aplicar a migration 207; definir com a radiologia a antecedência do ansiolítico; com a oncologia, o mínimo de neutrófilos e a validade do hemograma; com a medicina nuclear, a variação de peso que alerta e o intervalo entre a quimioterapia e o PET-CT
- [x] Oxigênio no exame → [[ADR-252 Oxigênio no exame]]
- [x] Paciente em diálise → [[ADR-253 Paciente em diálise]]
- [x] Termo do contraste → [[ADR-254 Termo do contraste]]
- [x] Sala de captação do PET → [[ADR-255 Sala de captação do PET]]
- [ ] Produção: aplicar a migration 208; marcar as salas com ponto de oxigênio; definir com a nefrologia os horários dos turnos e a margem; a validade do termo do contraste; as poltronas e o repouso da captação
- [x] Dose do contraste → [[ADR-256 Dose do contraste]]
- [x] Extravasamento do contraste → [[ADR-257 Extravasamento do contraste]]
- [x] Prótese mamária na mamografia → [[ADR-258 Prótese mamária na mamografia]]
- [x] Sensor de glicose → [[ADR-259 Sensor de glicose]]
- [ ] Produção: aplicar a migration 209; definir com a radiologia os mL/kg e os tetos do contraste e os minutos extras da mamografia com prótese
- [x] Controle de qualidade do equipamento → [[ADR-260 Controle de qualidade do equipamento]]
- [x] Achado incidental → [[ADR-261 Achado incidental]]
- [x] Dupla leitura → [[ADR-262 Dupla leitura]]
- [x] Marcapasso na RM → [[ADR-263 Marcapasso na RM]]
- [x] Produção: migration 210 aplicada (falta a equipe marcar os equipamentos com teste diário e os procedimentos com dupla leitura, e cadastrar os períodos da cardiologia)
- [x] Bário antes da TC → [[ADR-264 Bário antes da TC]]
- [x] Isolamento pós-iodoterapia → [[ADR-265 Isolamento pós-iodoterapia]]
- [x] Data da menstruação → [[ADR-266 Data da menstruação]]
- [x] Tatuagem recente na RM → [[ADR-267 Tatuagem recente na RM]]
- [x] Produção: migration 211 aplicada (falta a equipe marcar os procedimentos com bário e configurar a espera, cadastrar as janelas do ciclo e configurar os dias da tatuagem)
- [x] Cafeína antes do estresse → [[ADR-268 Cafeína antes do estresse]]
- [x] Radiologista no contraste → [[ADR-269 Radiologista no contraste]]
- [x] Exame interrompido → [[ADR-270 Exame interrompido]]
- [x] Repetição de imagem → [[ADR-271 Repetição de imagem]]
- [x] Produção: migration 212 aplicada (falta definir as horas sem cafeína dos exames de estresse, configurar o radiologista no contraste só depois de cadastrar os plantões e definir a meta de repetição)
- [x] Laudo urgente → [[ADR-272 Laudo urgente]]
- [x] Distribuição de laudos → [[ADR-273 Distribuição de laudos]]
- [x] Jejum da criança → [[ADR-274 Jejum da criança]]
- [x] Validade do pedido médico → [[ADR-275 Validade do pedido médico]]
- [ ] Produção: aplicar a migration 213; cadastrar as competências dos radiologistas antes de distribuir; configurar o jejum da criança; definir a validade do pedido (geral e por convênio) avisando a recepção, pois o check-in passa a exigir o pedido
- [ ] Produção: aplicar a migration 206; cadastrar a chegada de cada exame; definir com a medicina nuclear a janela da vacina e as horas de uso do FDG e cadastrar as entregas; definir com a equipe clínica o mínimo de plaquetas e a validade do hemograma
- [ ] Produção: aplicar a migration 205; cadastrar com a medicina nuclear as horas de interrupção da amamentação; definir os leitos de recuperação; cadastrar a ordem dos exames; marcar os exames com punção e a chegada antecipada; LigaZap: perguntar a amamentação na confirmação
- [ ] Produção: aplicar a migration 204; cadastrar com a equipe clínica os remédios a suspender por preparo e o limite da glicemia do PET-CT; marcar os exames com sedação e escalar os períodos dos anestesistas; LigaZap: perguntar os sintomas respiratórios na confirmação
- [ ] Produção: aplicar a migration 203; recarregar o catálogo do laboratório (inclui o INR); marcar os procedimentos com risco de sangramento; definir com a equipe clínica a hora-limite do diabético e o limite de radiação; cadastrar as salas de espera
- [ ] Produção: aplicar a migration 202, cadastrar o limite de peso de cada mesa e validar o questionário da RM com a radiologia; no LigaZap, o bot fazer as perguntas da RM
- [ ] Em produção, validar com a radiologia e a nefrologia o corte da filtração e a validade da creatinina antes de ligar a regra do contraste; cadastrar a hora-limite dos preparos com jejum
- [x] Tela inicial em mapa de módulos (círculos ao redor do logo, tudo à vista) → [[ADR-218 Mapa de módulos em círculos]]
- [x] Visual do mapa no sistema todo e menu lateral por área → [[ADR-219 Visual do mapa no sistema todo]]
- [x] Ícones nas áreas do menu lateral e do mapa → [[ADR-220 Ícones nas áreas]]
- [x] Histórico de agendamentos do paciente (todos, com quem atualizou; filtro e ordenação por coluna) → [[ADR-223 Histórico de agendamentos do paciente]]
- [x] Novo agendamento no formato ambulatorial (filtros no topo, calendário de vagas, agendas por prestador) → [[ADR-221 Agendamento ambulatorial]]
- [x] Agendas do dia por prestador (cards com vagas e próximos horários; agenda do dia com a situação em cores) → [[ADR-222 Agenda do dia por prestador]]
- [ ] Front em React (`web/`), módulo por módulo: estrutura, sistema de design, login, agendamento, agenda do dia, pacientes, fila e chamada, fila de espera → [[ADR-224 Front em React]]
- [ ] Em produção, listar quem terminou o tratamento sem plano; lembrete do seguimento pelo LigaZap; revisar efeitos e intervalos com a oncologia
- [ ] Em produção, antes de fevereiro: completar o CPF (ou o responsável financeiro) dos particulares na aba DMED, gerar o arquivo do ano e importar no PGD Dmed
- [ ] Avaliar como documentar e publicar as APIs para as clínicas clientes (referência guardada) → [[Documentação de API para clientes]]
- [ ] Em produção, cadastrar o CNES (Convênios → Dados TISS do hospital), o registro ANS e o código do prestador de cada convênio, e o CBO dos médicos
- [x] Chaves de API pelo painel do admin: criar, trocar sem interrupção (transição de até 7 dias) e revogar, com auditoria
- [x] Troca da chave de cifra de CPF/telefone: `private.pii_rotacionar()` (057) → [[Trocar a chave de cifra de pacientes]]
- [x] Definir senhas dos papéis `ligasystem_app` e `ligasystem_worker` no Supabase (SQL Editor) e configurar o `.env`
- [x] Criar API keys reais por tenant: `npm run key:create` (as de demonstração estão **desativadas** no Supabase)
- [x] Hospedar a API no Render Free (worker roda no Supabase) → [[Deploy no Render]] — no ar em https://ligasystem-api.onrender.com
- [x] Criar a variável `API_URL` no GitHub (Settings → Secrets and variables → Actions → Variables) e rodar o workflow "Manter API acordada"
- [ ] Avaliar se o repositório deve ficar **privado** (sistema de saúde). Atenção: o ping gratuito depende do repositório público ([[ADR-006 Infraestrutura 100% gratuita]])
- [x] Renomear o projeto no painel do Supabase de `Agendamento` para `LigaSystem` (Settings → General → Project name)
- [x] Repositório transferido para `ligazap/agendamento` (dez/2026); `github_repo` acima atualizado. Clones antigos: `git remote set-url origin https://github.com/ligazap/agendamento`
- [x] Migration 006: índices para as FKs compostas (advisor de performance do Supabase)
