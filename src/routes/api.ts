import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { withTenantTx } from '../db.js';
import { AppError, notFound } from '../lib/errors.js';
import { fmtLocal } from '../lib/format.js';
import { allow, authenticate, unidadeDe, BOT_AND_STAFF, STAFF } from '../middleware/auth.js';
import { exigirPlano } from '../middleware/plano.js';
import { limitarPorCredencial } from '../middleware/rateLimit.js';
import { idempotency } from '../middleware/idempotency.js';
import { availabilityQuerySchema, getAvailability } from '../services/availability.js';
import {
  authorizationSchema, cancelSchema, changeStatus, confirmAppointment, createAppointment, createAppointmentSchema,
  getAppointment, listByPatient, ownershipSchema, pharmaSchema, pharmaValidate, publicView, rescheduleAppointment,
  rescheduleSchema, statusSchema, updateAuthorization, cancelAppointment,
} from '../services/appointments.js';
import { audit } from '../services/audit.js';
import { definirCota, definirReposicao, descartarLote, entrada, listarItens, lotesDoItem, lotesVencendo, saldoDoItem } from '../services/inventory.js';
import * as contagem from '../services/contagemEstoque.js';
import * as rtTimeout from '../services/rtTimeout.js';
import { ligazap } from './ligazap.js';
import {
  abrirOs, ativarPlano, cancelarOs, cancelarSchema, concluirOs, concluirSchema, criarPlano, iniciarOs, iniciarSchema,
  listaOsSchema, obterOs, osSchema, painelManutencao, planoAtivoSchema, planoSchema, prorrogarOs, prorrogarSchema,
} from '../services/manutencao.js';
import {
  entregarLaudo, entregarLaudoSchema, iniciarLaudo, iniciarLaudoSchema, liberarLaudo, liberarLaudoSchema, listaLaudosSchema,
  listarLaudos, obterLaudo,
} from '../services/laudos.js';
import {
  aceitarGlosa, aceiteSchema, decidirRecurso, decisaoSchema, glosaSchema, listaGlosasSchema, listarGlosas, obterGlosa, recorrerGlosa,
  recursoSchema, registrarGlosa, reapresentarSchema, reapresentarGlosa, listaReapresentacoesSchema, listarReapresentacoes,
  concluirReapresentacaoSchema, concluirReapresentacao, cancelarReapresentacaoSchema, cancelarReapresentacao,
} from '../services/glosas.js';
import {
  aprovarPedido, aprovarSchema, ativarFornecedor, cancelarPedido, cancelarPedidoSchema, criarFornecedor, criarPedido, enviarPedido,
  enviarSchema, fornecedorAtivoSchema, fornecedorSchema, listaPedidosSchema, listarFornecedores, listarPedidos, obterPedido, pedidoSchema,
  receberPedido, receberSchema,
} from '../services/compras.js';
import {
  cancelarTitulo, cancelarTituloSchema, doPedidoSchema, lancarDoPedido, lancarTitulo, listaTitulosSchema, listarTitulos, pagarSchema,
  pagarTitulo, tituloSchema,
} from '../services/contasPagar.js';
import {
  atualizarProcedimentoSus, atualizarProfissionalSus, cadastroSus, competenciaSchema, exportarBpa, exportarBpaSchema, fecharBpa, producaoBpa,
  procedimentoSusSchema, profissionalSusSchema, reabrirBpa, reabrirSchema, atualizarPacienteSus, pacienteSusSchema,
} from '../services/bpa.js';
import {
  estornarRetorno, estornoSchema, listaRetornosSchema, listarRecebiveis, listarRetornos, obterRetorno, recebiveisSchema, registrarRetorno, retornoSchema,
} from '../services/retornoConvenio.js';
import {
  atualizarConvenio, coberturaConvenio, coberturaQuerySchema, coberturaSchema, convenioSchema, convenioUpdateSchema, criarConvenio,
  criarPlano as criarPlanoConvenio, listarConvenios, planoSchema as planoConvenioSchema, renomearPlano, salvarCobertura,
} from '../services/convenios.js';
import { fluxoDeCaixa, fluxoSchema } from '../services/fluxoCaixa.js';
import { margemPorConvenio, margemSchema, simularReajuste, simulacaoSchema } from '../services/margemConvenio.js';
import { cancelarComplemento, cancelarComplementoSchema, complementoSchema, listaComplementosSchema, listarComplementos, registrarComplementos } from '../services/complementos.js';
import { bancoContabil, bancoContabilSchema } from '../services/bancoContabil.js';
import * as hon from '../services/honorarios.js';
import * as rpe from '../services/repasseEixos.js';
import * as hubd from '../services/hubDashboards.js';
import * as com from '../services/comissoes.js';
import * as orp from '../services/orcamentoParticular.js';
import * as atd from '../services/atestados.js';
import * as rec from '../services/receituario.js';
import * as seg from '../services/segurancaPrescricao.js';
import * as qor from '../services/quimioOral.js';
import * as anes from '../services/anestesia.js';
import * as rtn from '../services/retornos.js';
import * as ch from '../services/chamada.js';
import * as pre from '../services/preConsulta.js';
import * as encm from '../services/encaminhamentos.js';
import * as pex from '../services/pedidoExames.js';
import * as rlm from '../services/relatorioMedico.js';
import * as acpr from '../services/acessosProntuario.js';
import * as impo from '../services/importacao.js';
import * as encd from '../services/encaminhadores.js';
import * as mfa from '../services/duasEtapas.js';
import * as bkp from '../services/copiaSeguranca.js';
import * as ctg from '../services/contingencia.js';
import * as fic from '../services/fichas.js';
import * as ctl from '../services/controlados.js';
import * as pvc from '../services/previsaoCompra.js';
import * as teu from '../services/transferenciaEstoque.js';
import * as alta from '../services/sumarioAlta.js';
import * as ds from '../services/diarioSintomas.js';
import * as ba from '../services/buscaAtiva.js';
import * as rmd from '../services/reuniaoMultidisciplinar.js';
import * as rhc from '../services/rhc.js';
import * as pal from '../services/paliativos.js';
import * as cmd from '../services/conciliacao.js';
import * as fv from '../services/farmacovigilancia.js';
import * as er from '../services/escalasRisco.js';
import * as cvc from '../services/cateteres.js';
import * as pqc from '../services/pesquisaClinica.js';
import * as ogn from '../services/oncogenetica.js';
import * as dor from '../services/dorOncologica.js';
import * as dt from '../services/distress.js';
import * as nav from '../services/navegacao.js';
import * as fer from '../services/oncofertilidade.js';
import * as sob from '../services/sobrevivencia.js';
import * as tox from '../services/toxicidade.js';
import * as tcq from '../services/consentimentoQuimio.js';
import * as ras from '../services/rastreamento.js';
import * as bio from '../services/biomarcadores.js';
import * as rct from '../services/recist.js';
import * as mqt from '../services/manipulacaoQt.js';
import * as ntx from '../services/notaTecnicaExame.js';
import * as avp from '../services/acessoVenosoPeriferico.js';
import * as msr from '../services/marcadoresSericos.js';
import * as lnf from '../services/linfedema.js';
import * as cdo from '../services/cardioOncologia.js';
import * as kho from '../services/khorana.js';
import * as gcs from '../services/gcsf.js';
import * as g8 from '../services/g8.js';
import * as hbv from '../services/hepatiteB.js';
import * as slt from '../services/liseTumoral.js';
import * as aem from '../services/antiemese.js';
import * as oss from '../services/protecaoOssea.js';
import * as ira from '../services/imunoterapia.js';
import * as qtc from '../services/qtc.js';
import * as pai from '../services/profilaxiaInfecciosa.js';
import * as dss from '../services/dessensibilizacao.js';
import * as cqt from '../services/ciclosQt.js';
import * as rml from '../services/remarcacaoLote.js';
import * as cnf from '../services/confirmacao.js';
import * as trp from '../services/transporte.js';
import * as fcr from '../services/filaCirurgica.js';
import * as cta from '../services/cotas.js';
import * as ser from '../services/recorrente.js';
import * as ovb from '../services/overbooking.js';
import * as grp from '../services/grupos.js';
import * as atr from '../services/atrasos.js';
import * as acs from '../services/acesso.js';
import * as prf from '../services/preferencias.js';
import * as pec from '../services/pedidosEncaixe.js';
import * as rwz from '../services/respostasWhatsapp.js';
import * as meuDia from '../services/meuDia.js';
import * as itf4 from '../services/interface4.js';
import * as equipe from '../services/equipe.js';
import * as rotina from '../services/rotina.js';
import * as servicos from '../services/servicosInternos.js';
import * as gestaoAdm from '../services/gestaoAdm.js';
import * as qualidadeDocs from '../services/qualidadeDocs.js';
import * as engajamento from '../services/engajamento.js';
import * as facilidades from '../services/facilidades.js';
import * as pertences from '../services/pertences.js';
import * as voluntariado from '../services/voluntariado.js';
import * as terceiros from '../services/terceiros.js';
import * as apoiogeral from '../services/apoiogeral.js';
import * as utilidades from '../services/utilidades.js';
import * as tabagismo from '../services/tabagismo.js';
import * as rsv from '../services/reservas.js';
import * as sbs from '../services/substituicao.js';
import * as cld from '../services/calendario.js';
import * as itc from '../services/interconsulta.js';
import * as ocp from '../services/ocupacao.js';
import * as agd from '../services/agendaDia.js';
import * as lga from '../services/legendasAgenda.js';
import * as agl from '../services/agendaLote.js';
import * as trf from '../services/transferenciaCaixa.js';
import * as ccx from '../services/caixaCorrecoes.js';
import * as cxp from '../services/caixaPeriodo.js';
import * as rgr from '../services/retorno.js';
import * as hpc from '../services/historicoPaciente.js';
import * as nsp from '../services/politicaFaltas.js';
import * as prq from '../services/preRequisitos.js';
import * as acb from '../services/acessibilidade.js';
import * as jng from '../services/janelaAgendamento.js';
import * as mcn from '../services/motivosCancelamento.js';
import * as lrm from '../services/limiteRemarcacoes.js';
import * as rsp from '../services/responsaveis.js';
import * as crs from '../services/consultaResultado.js';
import * as pck from '../services/preCheckin.js';
import * as itv from '../services/intervaloExames.js';
import * as ssn from '../services/saldoSessoes.js';
import * as dex from '../services/documentosExigidos.js';
import * as unidades from '../services/unidades.js';
import * as comparaUn from '../services/comparaUnidades.js';
import * as valores from '../services/tabelaValores.js';
import * as obi from '../services/registroObito.js';
import * as vpr from '../services/vagasProtegidas.js';
import * as shm from '../services/semHoraMarcada.js';
import * as txf from '../services/taxaFalta.js';
import * as opp from '../services/orientacoesPos.js';
import * as ldp from '../services/limiteDiario.js';
import * as rea from '../services/reativacao.js';
import * as pnt from '../services/pontualidade.js';
import * as dup from '../services/duplicidade.js';
import * as rpx from '../services/restricaoPaciente.js';
import * as mut from '../services/mutirao.js';
import * as cmp from '../services/comprovante.js';
import * as cko from '../services/checkout.js';
import * as jen from '../services/janelaEnvio.js';
import * as apv from '../services/autorizacaoPrevia.js';
import * as avg from '../services/avisosAgenda.js';
import * as dsq from '../services/distribuicao.js';
import * as lmf from '../services/limiteFuturo.js';
import * as lmd from '../services/lembreteDia.js';
import * as pwa from '../services/pesquisaWhatsapp.js';
import * as lesc from '../services/lembreteEscalonado.js';
import * as pzc from '../services/prazoCancelamento.js';
import * as lba from '../services/liberacaoAutomatica.js';
import * as fvt from '../services/filaVirtual.js';
import * as ocs from '../services/ofertaCascata.js';
import * as ant from '../services/antecipacao.js';
import * as cvg from '../services/cederVaga.js';
import * as trc from '../services/trocaHorario.js';
import * as sop from '../services/segundaOpiniao.js';
import * as pcl from '../services/prazoClinico.js';
import * as psa from '../services/posAlta.js';
import * as agi from '../services/agendaInternacao.js';
import * as rlg from '../services/retornoLigacao.js';
import * as acp from '../services/acompanhante.js';
import * as lat from '../services/avisoAtraso.js';
import * as ppc from '../services/preparoConfirmado.js';
import * as pcs from '../services/precaucaoSala.js';
import * as jjh from '../services/jejumHorario.js';
import * as crn from '../services/contrasteRenal.js';
import * as lcl from '../services/limitesClinicos.js';
import * as ltx from '../services/latexSala.js';
import * as acx from '../services/alergiaContraste.js';
import * as srm from '../services/segurancaRm.js';
import * as gst from '../services/gestacaoRadiacao.js';
import * as peq from '../services/pesoEquipamento.js';
import * as jdb from '../services/jejumDiabetico.js';
import * as acg from '../services/anticoagulante.js';
import * as rad from '../services/radiacaoAcumulada.js';
import * as sep from '../services/salaEspera.js';
import * as smd from '../services/suspensaoMedicamentos.js';
import * as gpt from '../services/glicemiaPet.js';
import * as sed from '../services/sedacao.js';
import * as srs from '../services/sintomasRespiratorios.js';
import * as amt from '../services/amamentacao.js';
import * as rcp from '../services/recuperacao.js';
import * as oex from '../services/ordemExames.js';
import * as avd from '../services/acessoVenoso.js';
import * as chg from '../services/horarioChegada.js';
import * as vpt from '../services/vacinaPet.js';
import * as plq from '../services/plaquetas.js';
import * as rfm from '../services/radiofarmaco.js';
import * as clf from '../services/claustrofobia.js';
import * as ntp from '../services/neutropenia.js';
import * as ppt from '../services/pesoPet.js';
import * as qpt from '../services/quimioPet.js';
import * as oxg from '../services/oxigenio.js';
import * as dlx from '../services/dialiseExame.js';
import * as tcx from '../services/termoContraste.js';
import * as cpt from '../services/captacaoPet.js';
import * as dsc from '../services/doseContraste.js';
import * as exv from '../services/extravasamento.js';
import * as pmm from '../services/proteseMamaria.js';
import * as sgl from '../services/sensorGlicose.js';
import * as cqe from '../services/controleQualidade.js';
import * as aci from '../services/achadoIncidental.js';
import * as dlt from '../services/duplaLeitura.js';
import * as mrm from '../services/marcapassoRm.js';
import * as btc from '../services/barioTc.js';
import * as iod from '../services/iodoterapia.js';
import * as jmn from '../services/janelaMenstrual.js';
import * as ttr from '../services/tatuagemRm.js';
import * as caf from '../services/cafeinaEstresse.js';
import * as rdc from '../services/radiologistaContraste.js';
import * as ein from '../services/exameInterrompido.js';
import * as rpi from '../services/repeticaoImagem.js';
import * as lur from '../services/laudoUrgente.js';
import * as dsl from '../services/distribuicaoLaudos.js';
import * as jcr from '../services/jejumCrianca.js';
import * as vpd from '../services/validadePedido.js';
import * as rtl from '../services/retificacaoLaudo.js';
import * as exa from '../services/exameAnterior.js';
import * as cpi from '../services/copiaImagens.js';
import * as rvp from '../services/revisaoPares.js';
import * as drl from '../services/doseExame.js';
import * as dsm from '../services/dosimetro.js';
import * as hid from '../services/hidratacaoContraste.js';
import * as prx from '../services/protocoloExame.js';
import * as crp from '../services/correlacaoRadpat.js';
import * as ltr from '../services/lateralidade.js';
import * as lct from '../services/loteContraste.js';
import * as rcx from '../services/reacaoContraste.js';
import * as dms from '../services/densidadeMamaria.js';
import * as tch from '../services/tecnicoHabilitado.js';
import * as pin from '../services/preparoIntestinal.js';
import * as tdt from '../services/transdutor.js';
import * as hel from '../services/helioRm.js';
import * as epr from '../services/epiRadiologico.js';
import * as rjr from '../services/rejeitoRadioativo.js';
import * as acr from '../services/angioCoronaria.js';
import * as arm from '../services/acompanhanteRm.js';
import * as gtc from '../services/geradorTecnecio.js';
import * as atv from '../services/ativimetro.js';
import * as ctm from '../services/contaminacao.js';
import * as lvr from '../services/levantamentoRadiometrico.js';
import * as fsl from '../services/fontesSeladas.js';
import * as tgs from '../services/trabalhadoraGestante.js';
import * as pqr from '../services/purezaRadioquimica.js';
import * as gel from '../services/geladeira.js';
import * as mpe from '../services/maosPes.js';
import * as aqc from '../services/aquecedorContraste.js';
import * as pio from '../services/preparoIodoterapia.js';
import * as dad from '../services/doseAdministrada.js';
import * as dpd from '../services/dosePediatrica.js';
import * as trr from '../services/treinamentoRadioprotecao.js';
import * as luc from '../services/lutecio.js';
import * as alr from '../services/altaRadiologica.js';
import * as sim from '../services/simuladoEmergencia.js';
import * as cnn from '../services/autorizacoesCnen.js';
import * as ctc from '../services/contencao.js';
import * as rss from '../services/residuos.js';
import * as ahd from '../services/aguaHemodialise.js';
import * as gmd from '../services/gasesMedicinais.js';
import * as ger from '../services/grupoGerador.js';
import * as pot from '../services/potabilidade.js';
import * as csg from '../services/cirurgiaSegura.js';
import * as bhd from '../services/balancoHidrico.js';
import * as gla from '../services/glasgow.js';
import * as nws from '../services/news.js';
import * as svd from '../services/sondaVesical.js';
import * as apz from '../services/aprazamento.js';
import * as bl from '../services/beiraLeito.js';
import * as ferid from '../services/feridas.js';
import * as msgp from '../services/mensagensPortal.js';
import * as simul from '../services/simuladorAgenda.js';
import * as cirg from '../services/descricaoCirurgica.js';
import * as prodProf from '../services/producaoProfissional.js';
import * as hmc from '../services/hemoculturas.js';
import * as vmc from '../services/ventilacao.js';
import * as npt from '../services/nutricaoParenteral.js';
import * as tpa from '../services/tempoPortaAgulha.js';
import * as mte from '../services/morteEncefalica.js';
import * as ncp from '../services/notificacaoCompulsoria.js';
import * as cmo from '../services/comissaoObitos.js';
import * as rvx from '../services/revisaoProntuarios.js';
import * as crd from '../services/credenciamento.js';
import * as edc from '../services/educacaoContinuada.js';
import * as soc from '../services/saudeOcupacional.js';
import * as abx from '../services/acidenteBiologico.js';
import * as pmc from '../services/pmoc.js';
import * as cpg from '../services/controlePragas.js';
import * as exb from '../services/extintoresBrigada.js';
import * as pla from '../services/planoAlta.js';
import * as tin from '../services/transporteInterno.js';
import * as tml from '../services/tempoLaudo.js';
import * as vcr from '../services/valorCritico.js';
import * as sbv from '../services/sobreaviso.js';
import * as agp from '../services/agendaProfissional.js';
import * as fam from '../services/familia.js';
import * as cvt from '../services/convites.js';
import * as bdb from '../services/bloqueioDebito.js';
import * as pvd from '../services/previsaoDemanda.js';
import * as whd from '../services/webhooksConfig.js';
import { resolvePatient } from '../services/patients.js';
import * as ret from '../services/retencoes.js';
import * as car from '../services/cartoes.js';
import * as vad from '../services/vendasAdquirente.js';
import * as dmed from '../services/dmed.js';
import * as nfse from '../services/nfse.js';
import * as esc from '../services/escala.js';
import * as tele from '../services/teleconsulta.js';
import * as portalSvc from '../services/portal.js';
import * as assSvc from '../services/assinatura.js';
import * as cob from '../services/cobranca.js';
import * as pixcob from '../services/pixCobranca.js';
import * as lgpd from '../services/lgpd.js';
import { acaoFimSchema, acaoSchema, analiseSchema, analisarEvento, concluirEvento, criarAcao, descartarEvento, descartarSchema, encerrarAcao,
  listaEventosSchema, listarEventos, notificarEvento, notificarSchema, notivisaSchema, obterEvento, registrarNotivisa } from '../services/segurancaPaciente.js';
import { cancelarLimpeza, cancelarLimpezaSchema, concluirLimpeza, concluirLimpezaSchema, gerarRotina, iniciarLimpeza, listaLimpezaSchema,
  listarLimpezas, pedirLimpeza, pedirLimpezaSchema } from '../services/higienizacao.js';
import { abrirCarga, atualizarKit, biologicoSchema, cargaSchema, criarKit, devolverKit, kitSchema, kitUpdateSchema, obterCarga, obterKit,
  painelCme, registrarBiologico, registrarResultado, resultadoCargaSchema, usarKit, usoKitSchema } from '../services/cme.js';
import { cancelamentoSchema as cancelamentoApSchema, cancelarExameAp, coletaSchema, comunicacaoSchema, comunicarResultado,
  enviarAoLaboratorio, envioSchema, informarInicioTratamento, listaApSchema, obterExameAp, painelAp, registrarColeta,
  registrarResultadoAp, resultadoSchema as resultadoApSchema, tratamentoSchema } from '../services/anatomiaPatologica.js';
import { bolsaSchema, cancelamentoStSchema, cancelarSolicitacao, descartarBolsa, descarteSchema, devolucaoSchema, devolverBolsa,
  fimSchema, finalizarTransfusao, iniciarTransfusao, inicioSchema, obterSolicitacao, painelAgencia, receberBolsa, reservaSchema,
  reservarBolsas, solicitacaoSchema, solicitarTransfusao } from '../services/agenciaTransfusional.js';
import { chamadaSchema, chamarPaciente, chegadaSchema, colocarEmObservacao, desfechoSchema, evasaoSchema, listaPaSchema, obterPassagem,
  painelPa, registrarAntibiotico, registrarChegada, registrarDesfecho, registrarEvasao, triagemSchema, triar } from '../services/prontoAtendimento.js';
import { atualizarDroga, calcular, calculoSchema, devolucaoPqSchema, devolverPrescricao, drogaSchema, drogaUpdateSchema, incluirDroga, listarProtocolos,
  obterPrescricao, painelQtSchema, painelQuimio, prescricaoPendente, prescricaoSchema, prescrever, suspenderPrescricao, suspensaoSchema, validarPrescricao } from '../services/prescricaoQuimio.js';
import { administracaoSchema, concluirAdministracao, fimAdmSchema, iniciarAdministracao, interromperAdministracao, interrupcaoSchema,
  painelEnfSchema, painelEnfermagem, reacaoSchema, registrarReacao, registrarSinais, sinaisSchema } from '../services/enfermagem.js';
import * as lab from '../services/laboratorio.js';
import * as jornadas from '../services/jornadas.js';
import * as sso from '../services/sso.js';
import * as tiss from '../services/tiss.js';
import * as tissLotes from '../services/tissLotes.js';
import { demonstrativoSchema, importarDemonstrativo } from '../services/tissDemonstrativo.js';
import * as tissRecursos from '../services/tissRecursos.js';
import { painel as painelFaturamento, painelSchema as painelFaturamentoSchema } from '../services/painelFaturamento.js';
import { analiseGlosas, analiseSchema as analiseGlosasSchema } from '../services/analiseGlosas.js';
import * as exp from '../services/exportacoes.js';
import * as adt from '../services/aditivos.js';
import * as ccih from '../services/ccih.js';
import * as imu from '../services/imunizacao.js';
import * as nut from '../services/nutricao.js';
import * as pep from '../services/prontuario.js';
import * as sos from '../services/sos.js';
import * as cst from '../services/custos.js';
import * as orc from '../services/orcamento.js';
import * as pat from '../services/patrimonio.js';
import * as bco from '../services/banco.js';
import * as vis from '../services/visitas.js';
import * as ouv from '../services/ouvidoria.js';
import * as tes from '../services/tesouraria.js';
import * as adi from '../services/adiantamento.js';
import * as oav from '../services/orcamentoAvulso.js';
import * as same from '../services/same.js';
import * as rou from '../services/rouparia.js';
import * as pln from '../services/planejamento.js';
import * as bsc from '../services/bsc.js';
import * as lic from '../services/licitacoes.js';
import * as inv from '../services/investimentos.js';
import * as chk from '../services/checkup.js';
import * as hc from '../services/homeCare.js';
import * as hd from '../services/hemodialise.js';
import * as tpl from '../services/transplantes.js';
import * as cd from '../services/confortoDietas.js';
import * as aih from '../services/aih.js';
import * as ctb from '../services/contabilidade.js';
import { auditarConta, auditarSchema, corrigirGuia, guiaSchema, listaAuditoriaSchema, listarContas, obterConta } from '../services/auditoriaContas.js';
import { addToWaitlist, waitlistSchema } from '../services/waitlist.js';
import {
  diaSchema, enviarRpa, indicadores, mapaCirurgico, mapaLeitos, mudarReservaLeito, periodoSchema, relatorioCsv,
  relatorioSchema, reservaLeitoSchema,
} from '../services/gestao.js';
import {
  criarCurso, cursoSchema, listaCursosSchema, listarCursos, obterCurso, reporFracoes, suspenderCurso, suspenderSchema,
} from '../services/radioterapia.js';
import {
  aplicarFeriados, aplicarFeriadosSchema, bloqueioSchema, bloqueioRecorrenteSchema, criarBloqueio, criarBloqueioRecorrente,
  feriadosSchema, listaBloqueiosSchema, listarBloqueios, listarFeriados, removerBloqueios, removerSchema,
  feriadoLocalSchema, aplicarLocalSchema, listarFeriadosLocais, criarFeriadoLocal, desativarFeriadoLocal, aplicarFeriadosLocais,
} from '../services/bloqueios.js';
import {
  autorizarApac, autorizarSchema, encerrarApac, encerrarSchema, exportarCompetencia, exportarSchema, listaApacSchema, listarApacs,
  negarApac, negarSchema, obterApac, solicitarApac, solicitarSchema,
} from '../services/apac.js';
import {
  createPatient, getPatient, patientCreateSchema, patientUpdateSchema, patientByRecord, searchPatients, updatePatient, duplicadosSchema, possiveisDuplicados,
} from '../services/patientAdmin.js';
import { buscarCep } from '../services/cep.js';
import * as fichaPac from '../services/fichaPaciente.js';
import * as pex2 from '../services/pacienteExtra.js';
import * as lpor from '../services/laudoPortal.js';
import * as atcad from '../services/atualizacaoCadastro.js';
import * as rx from '../services/recepcaoExtra.js';
import * as rf from '../services/recepcaoFila.js';
import * as carc from '../services/carencias.js';
import * as rm from '../services/recepcaoMais.js';
import * as rt from '../services/recepcaoTurno.js';
import * as fav from '../services/filaAvisos.js';
import * as fg from '../services/filaGuiche.js';
import * as rmt from '../services/remarcacaoTela.js';
import * as fa from '../services/filaAssistida.js';
import * as grade from '../services/agendaGrade.js';
import * as fch from '../services/fechamentoAgenda.js';
import * as sdf from '../services/semDesfecho.js';
import * as rng from '../services/recursoNegativa.js';
import * as qdv from '../services/qualidadeVida.js';
import * as sobrevida from '../services/sobrevida.js';
import * as regulacao from '../services/regulacao.js';
import * as cuidador from '../services/cuidador.js';
import * as ligacaoQt from '../services/ligacaoQuimio.js';
import * as altoCusto from '../services/altoCusto.js';
import * as doseQt from '../services/doseIntensidade.js';
import * as leituraRes from '../services/leituraResultado.js';
import * as frascos from '../services/aproveitamentoFrascos.js';
import * as transfHosp from '../services/transferenciaHospital.js';
import * as preparoCir from '../services/preparoCirurgia.js';
import * as posOp from '../services/posOperatorio.js';
import * as visitaDia from '../services/visitaDiaria.js';
import * as trombo from '../services/trombose.js';
import * as sepsis from '../services/sepse.js';
import * as matCir from '../services/materialCirurgia.js';
import * as prehab from '../services/preHabilitacao.js';
import * as glicemia from '../services/glicemiaInternado.js';
import * as aproveitaCc from '../services/aproveitamentoCirurgico.js';
import * as reinterna from '../services/reinternacao.js';
import * as custoPac from '../services/custoPaciente.js';
import * as social from '../services/servicoSocial.js';
import * as recolhe from '../services/recolhimentoLote.js';
import * as reab from '../services/reabilitacao.js';
import * as dimens from '../services/dimensionamento.js';
import {
  changePassword, changePasswordSchema, createUser, listUsers, logout, resetPassword, updateUser,
  userCreateSchema, userUpdateSchema,
} from '../services/users.js';
import { chaveCriarSchema, chaveTrocarSchema, criarChave, listarChaves, revogarChave, trocarChave } from '../services/apiKeys.js';

const h = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

/** Executa no contexto do tenant autenticado (RLS) e responde JSON. */
const tx = <T>(req: Request, fn: (db: any) => Promise<T>) => withTenantTx(req.ctx.tenantId, fn, `${req.method} ${req.baseUrl}${req.route?.path ?? req.path}`, unidadeDe(req.ctx));
const uuidParam = (req: Request) => z.string().uuid({ message: 'id inválido' }).parse(req.params.id);

export const api = Router();
api.use(authenticate);
api.use(limitarPorCredencial);
api.use(exigirPlano);   // módulos fora do plano do hospital → 402 (ADR-502)
api.use(acpr.registrarLeitura);   // quem abriu o prontuário (ADR-692)
api.use((req, _res, next) => { next(); sdf.emSegundoPlano(req.ctx); });   // falta automática dos dias passados (ADR-709)

// Conector de API do LigaZap (atendimento de WhatsApp): rotas no formato que ele já sabe chamar
api.use('/ligazap', allow('api_bot_whatsapp'), ligazap);

// =====================================================================================
// Endpoints do AGENTE DE IA (WhatsApp) — também acessíveis à recepção
// =====================================================================================
api.get('/me', h(async (req, res) => {
  const { tenantId, tenantName, role, actorName, actorType, email, mustChangePassword, timezone, settings, licenses } = req.ctx;
  res.json({
    tenant_id: tenantId, tenant: tenantName, papel: role, tipo_acesso: actorType === 'user' ? 'usuario' : 'chave',
    nome: actorName, chave: actorType === 'api_key' ? actorName : undefined, email,
    troca_senha_obrigatoria: !!mustChangePassword, duas_etapas_obrigatorias: !!req.ctx.mfaPending, fuso_horario: timezone, licencas: licenses, politicas: settings,
    ...await tx(req, unidades.daSessao),
  });
}));

// ------------------------------------------------------------------ sessão do usuário
api.post('/auth/logout', h(async (req, res) => {
  await tx(req, (db) => logout(db, req.ctx));
  res.json({ ok: true });
}));

api.post('/auth/password', h(async (req, res) => {
  const b = changePasswordSchema.parse(req.body);
  res.json(await tx(req, (db) => changePassword(db, req.ctx, b)));
}));

// ------------------------------------------------------------------ login em duas etapas (ADR-695)
api.get('/auth/mfa', h(async (req, res) => { res.json(await tx(req, (db) => mfa.situacao(db, req.ctx))); }));
api.post('/auth/mfa/start', h(async (req, res) => {
  const b = mfa.iniciarSchema.parse(req.body);
  res.json(await tx(req, (db) => mfa.iniciar(db, req.ctx, b)));
}));
api.post('/auth/mfa/confirm', h(async (req, res) => {
  const b = mfa.confirmarSchema.parse(req.body);
  res.json(await tx(req, (db) => mfa.confirmar(db, req.ctx, b)));
}));
api.post('/auth/mfa/recovery-codes', h(async (req, res) => {
  const b = mfa.comSenhaSchema.parse(req.body);
  res.json(await tx(req, (db) => mfa.novosCodigos(db, req.ctx, b)));
}));
api.post('/auth/mfa/disable', h(async (req, res) => {
  const b = mfa.comSenhaSchema.parse(req.body);
  res.json(await tx(req, (db) => mfa.desativar(db, req.ctx, b)));
}));
api.get('/auth/mfa/policy', allow('admin'), h(async (req, res) => { res.json(await tx(req, (db) => mfa.politica(db))); }));
api.put('/auth/mfa/policy', allow('admin'), h(async (req, res) => {
  const b = mfa.politicaSchema.parse(req.body);
  res.json(await tx(req, (db) => mfa.salvarPolitica(db, req.ctx, b)));
}));
api.post('/users/:id/mfa/reset', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = z.object({ motivo: z.string().trim().min(5, 'diga o motivo').max(300) }).strict().parse(req.body);
  res.json(await tx(req, (db) => mfa.zerar(db, req.ctx, id, b.motivo)));
}));

// ------------------------------------------------------------------ cópia de segurança (ADR-696)
api.get('/backups', allow('admin'), h(async (req, res) => { res.json(await tx(req, (db) => bkp.listar(db))); }));
api.post('/backups', allow('admin'), h(async (req, res) => {
  const b = bkp.iniciarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => bkp.iniciar(db, req.ctx, b)));
}));
api.post('/backups/verified', allow('admin'), h(async (req, res) => {
  const b = bkp.conferidaSchema.parse(req.body);
  res.json(await tx(req, (db) => bkp.conferida(db, req.ctx, b)));
}));
api.post('/backups/:id/part', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = bkp.parteSchema.parse(req.body);
  res.setHeader('Cache-Control', 'no-store');
  res.json(await tx(req, (db) => bkp.parte(db, req.ctx, id, b)));
}));
api.post('/backups/:id/finish', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = bkp.concluirSchema.parse(req.body);
  res.json(await tx(req, (db) => bkp.concluir(db, req.ctx, id, b)));
}));

// ------------------------------------------------------------------ plano para queda de internet (ADR-697)
api.get('/contingency', allow('recepcao'), h(async (req, res) => {
  const q = ctg.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => ctg.ver(db, req.ctx, q.dia)));
}));
api.post('/contingency/package', allow('recepcao'), h(async (req, res) => {
  const b = ctg.pacoteSchema.parse(req.body);
  const html = await tx(req, (db) => ctg.pacote(db, req.ctx, b));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="contingencia-${b.dia}.html"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(html);
}));
api.post('/contingency/entries', allow('recepcao'), h(async (req, res) => {
  const b = ctg.lancarSchema.parse(req.body);
  res.json(await tx(req, (db) => ctg.lancar(db, req.ctx, b)));
}));
api.post('/contingency/unscheduled', allow('recepcao'), h(async (req, res) => {
  const b = ctg.semAgendamentoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ctg.anotarSemAgendamento(db, req.ctx, b)));
}));
api.post('/contingency/unscheduled/:id/resolve', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = ctg.resolverSchema.parse(req.body);
  res.json(await tx(req, (db) => ctg.resolver(db, req.ctx, id, b)));
}));

// ------------------------------------------------------------------ usuários do hospital (somente admin)
api.get('/users', allow('admin'), h(async (req, res) => {
  res.json({ usuarios: await tx(req, (db) => listUsers(db)) });
}));

api.post('/users', allow('admin'), h(async (req, res) => {
  const b = userCreateSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => createUser(db, req.ctx, b)));
}));

api.patch('/users/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = userUpdateSchema.parse(req.body);
  if (id === req.ctx.actorId && (b.ativo === false || (b.papel && b.papel !== 'admin')))
    throw new AppError(422, 'AUTO_REBAIXAMENTO', 'Você não pode desativar nem tirar o papel de admin do seu próprio usuário');
  res.json(await tx(req, (db) => updateUser(db, req.ctx, id, b)));
}));

api.post('/users/:id/reset-password', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  if (id === req.ctx.actorId) throw new AppError(422, 'USE_TROCA_DE_SENHA', 'Para a sua própria senha, use "Trocar senha"');
  res.json(await tx(req, (db) => resetPassword(db, req.ctx, id)));
}));

// ------------------------------------------------------------------ login pelo provedor do hospital (OIDC, somente admin)
const ssoRedirect = (req: Request) => `${process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`}/api/v1/auth/sso/callback`;
api.get('/sso', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => sso.lerConfig(db, ssoRedirect(req))));
}));
api.put('/sso', allow('admin'), h(async (req, res) => {
  const b = sso.ssoConfigSchema.parse(req.body);
  res.json(await tx(req, (db) => sso.salvarConfig(db, req.ctx, b, ssoRedirect(req))));
}));
api.delete('/users/:id/sso', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => sso.desvincular(db, req.ctx, id)));
}));

// ------------------------------------------------------------------ chaves de API (somente admin)
api.get('/api-keys', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => listarChaves(db, req.ctx)));
}));
api.post('/api-keys', allow('admin'), h(async (req, res) => {
  const b = chaveCriarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarChave(db, req.ctx, b)));
}));
api.post('/api-keys/:id/rotate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), b = chaveTrocarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => trocarChave(db, req.ctx, id, b)));
}));
api.post('/api-keys/:id/revoke', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => revogarChave(db, req.ctx, id)));
}));

// ---- unidades da mesma conta (ADR-727)
api.get('/branches', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => unidades.listar(db, req.ctx))); }));
api.get('/branches/compare', allow('faturamento', 'admin'), h(async (req, res) => {   // ADR-730
  const q = comparaUn.compararSchema.parse(req.query);
  res.json(await tx(req, (db) => comparaUn.comparar(db, req.ctx, q)));
}));
api.post('/branches', allow('admin'), h(async (req, res) => {
  const b = unidades.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => unidades.criar(db, req.ctx, b)));
}));
api.patch('/branches/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), b = unidades.alterarSchema.parse(req.body);
  res.json(await tx(req, (db) => unidades.alterar(db, req.ctx, id, b)));
}));
api.get('/branches/:id/structure', allow('admin'), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => unidades.estrutura(db, id))); }));
api.post('/branches/:id/structure', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), b = unidades.itemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => unidades.criarItem(db, req.ctx, id, b)));
}));
api.patch('/branches/:id/structure/:item', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), item = z.string().uuid().parse(req.params.item), b = unidades.alterarItemSchema.parse(req.body);
  res.json(await tx(req, (db) => unidades.alterarItem(db, req.ctx, id, item, b)));
}));
api.put('/users/:id/branches', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), b = unidades.acessoSchema.parse(req.body);
  res.json(await tx(req, (db) => unidades.definirAcesso(db, req.ctx, id, b)));
}));

/** Catálogo para o agente: códigos de procedimentos, especialidades, convênios e protocolos. */
// ---- Tabela de Valores (ADR-728)
const PRECO = ['faturamento', 'admin'] as const;
api.get('/price-list', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => { const q = valores.listaSchema.parse(req.query); res.json(await tx(req, (db) => valores.listar(db, req.ctx, q))); }));
api.get('/price-list.csv', allow(...PRECO), h(async (req, res) => {
  const q = valores.csvSchema.parse(req.query), out = await tx(req, (db) => valores.planilha(db, req.ctx, q));
  res.set('content-type', 'text/csv; charset=utf-8').set('x-total-linhas', String(out.total)).set('content-disposition', `attachment; filename="${out.nome}"`).send(out.csv);
}));
api.get('/price-list/:tipo/:id', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => { const a = valores.alvoSchema.parse(req.params); res.json(await tx(req, (db) => valores.detalhe(db, req.ctx, a))); }));
api.get('/price-tables', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => { res.json(await tx(req, (db) => valores.listarTabelas(db))); }));
api.post('/price-tables', allow(...PRECO), h(async (req, res) => { const b = valores.tabelaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => valores.criarTabela(db, req.ctx, b))); }));
api.patch('/price-tables/:id', allow(...PRECO), h(async (req, res) => { const id = uuidParam(req), b = valores.tabelaAlterarSchema.parse(req.body); res.json(await tx(req, (db) => valores.alterarTabela(db, req.ctx, id, b))); }));
api.post('/price-items', allow(...PRECO), h(async (req, res) => { const b = valores.itemSchema.parse(req.body); res.status(201).json(await tx(req, (db) => valores.criarItem(db, req.ctx, b))); }));
api.patch('/price-items/:id', allow(...PRECO), h(async (req, res) => { const id = uuidParam(req), b = valores.itemAlterarSchema.parse(req.body); res.json(await tx(req, (db) => valores.alterarItem(db, req.ctx, id, b))); }));
api.put('/procedures/:id/pricing', allow(...PRECO), h(async (req, res) => { const id = uuidParam(req), b = valores.procedimentoSchema.parse(req.body); res.json(await tx(req, (db) => valores.ajustarProcedimento(db, req.ctx, id, b))); }));
api.post('/prices', allow(...PRECO), h(async (req, res) => { const b = valores.precoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => valores.definirPreco(db, req.ctx, b))); }));
api.post('/prices/adjust', allow(...PRECO), h(async (req, res) => { const b = valores.reajusteSchema.parse(req.body); res.json(await tx(req, (db) => valores.reajustar(db, req.ctx, b))); }));
api.post('/prices/import', allow(...PRECO), h(async (req, res) => { const b = valores.importarSchema.parse(req.body); res.json(await tx(req, (db) => valores.importar(db, req.ctx, b))); }));
api.post('/prices/:id/cancel', allow(...PRECO), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => valores.cancelarPreco(db, req.ctx, id))); }));
api.get('/price-batches', allow(...PRECO), h(async (req, res) => { res.json(await tx(req, (db) => valores.lotes(db, req.ctx))); }));
api.post('/price-batches/:id/cancel', allow(...PRECO), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => valores.desfazerLote(db, req.ctx, id))); }));
api.get('/price-rules', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => { res.json(await tx(req, (db) => valores.verRegras(db, req.ctx))); }));
api.put('/price-rules', allow('admin'), h(async (req, res) => { const b = valores.regrasSchema.parse(req.body); res.json(await tx(req, (db) => valores.salvarRegras(db, req.ctx, b))); }));
api.get('/price-patients', allow(...PRECO), h(async (req, res) => { res.json(await tx(req, (db) => valores.pacientes(db))); }));
api.put('/price-patients', allow(...PRECO), h(async (req, res) => { const b = valores.pacienteSchema.parse(req.body); res.json(await tx(req, (db) => valores.tabelaDoPaciente(db, req.ctx, b))); }));

api.get('/catalog', allow(...BOT_AND_STAFF, 'farmacia', 'faturamento'), h(async (req, res) => {
  const bot = req.ctx.isBot;
  res.json(await tx(req, async (db) => ({
    especialidades: (await db.query(`SELECT id, code AS codigo, name AS nome FROM specialties ORDER BY name`)).rows,
    procedimentos: (await db.query(
      `SELECT p.id, p.code AS codigo, p.name AS nome, p.appointment_type AS tipo, p.default_subtype AS subtipo,
              s.code AS especialidade, p.duration_minutes AS duracao_minutos, p.room_kind AS tipo_sala, p.exam_modality AS modalidade, p.bot_bookable AS agendavel_pelo_whatsapp,
              p.requires_pharma_validation AS exige_validacao_farmaceutica, pr.title AS preparo
         FROM procedures p LEFT JOIN specialties s ON s.id = p.specialty_id LEFT JOIN preparos pr ON pr.id = p.preparo_id
        WHERE p.active ORDER BY p.appointment_type, p.name`)).rows,
    protocolos_terapeuticos: (await db.query(
      `SELECT t.id, t.code AS codigo, t.name AS nome, p.code AS procedimento,
              t.premedication_minutes + t.infusion_minutes + t.observation_minutes AS duracao_minutos, t.requires_bed AS exige_leito
         FROM therapy_protocols t JOIN procedures p ON p.id = t.procedure_id ORDER BY t.code`)).rows,
    profissionais: (await db.query(
      `SELECT pf.id, pf.name AS nome, pf.kind AS categoria, s.code AS especialidade FROM professionals pf
         LEFT JOIN specialties s ON s.id = pf.specialty_id WHERE pf.active ${bot ? "AND pf.kind = 'medico'" : ''} ORDER BY pf.name`)).rows,
    convenios: (await db.query(
      `SELECT i.id, i.name AS nome, i.kind AS tipo,
              coalesce(json_agg(json_build_object('id', pl.id, 'nome', pl.name)) FILTER (WHERE pl.id IS NOT NULL), '[]') AS planos
         FROM insurers i LEFT JOIN insurance_plans pl ON pl.insurer_id = i.id WHERE i.active GROUP BY i.id ORDER BY i.name`)).rows,
    unidades: await unidades.paraPaciente(db),   // vazio com uma só; o agente pergunta em qual o paciente quer e manda ?unidade= na busca
    salas: bot ? undefined : (await db.query(`SELECT id, name AS nome, kind AS tipo FROM rooms WHERE active AND in_branch(branch_id) ORDER BY name`)).rows,
  })));
}));

api.get('/availability', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const q = availabilityQuerySchema.parse(req.query);
  res.json(await tx(req, (db) => getAvailability(db, req.ctx, q)));
  lba.processarEmSegundoPlano(req.ctx);   // vagas vencidas da liberação automática (ADR-194)
}));

api.post('/appointments', allow(...BOT_AND_STAFF), idempotency({ requiredForBot: true }), h(async (req, res) => {
  const body = createAppointmentSchema.parse(req.body);
  const dto = await tx(req, (db) => createAppointment(db, req.ctx, body));
  res.status(201).json(publicView(dto));
}));

// ---- agenda multidisciplinar (jornadas)
api.get('/pathways', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => jornadas.listarJornadas(db))); }));
api.post('/pathways', allow('admin'), h(async (req, res) => {
  const b = jornadas.jornadaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => jornadas.criarJornada(db, req.ctx, b)));
}));
api.patch('/pathways/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = jornadas.alterarJornadaSchema.parse(req.body);
  res.json(await tx(req, async (db) => {
    if (b.esperas_min) await jornadas.definirEsperas(db, req.ctx, id, b.esperas_min);
    return b.ativo === undefined ? jornadas.obterJornada(db, id) : jornadas.ativarJornada(db, req.ctx, id, b.ativo);
  }));
}));
api.get('/pathways/:codigo/availability', allow('recepcao'), h(async (req, res) => {
  const q = jornadas.jornadaDispSchema.parse(req.query);
  res.json(await tx(req, (db) => jornadas.disponibilidadeJornada(db, req.ctx, String(req.params.codigo), q)));
}));
api.post('/pathways/:codigo/appointments', allow('recepcao'), idempotency(), h(async (req, res) => {
  const b = jornadas.agendarJornadaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => jornadas.agendarJornada(db, req.ctx, String(req.params.codigo), b)));
}));
api.get('/appointment-groups/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => jornadas.obterGrupo(db, req.ctx, id)));
}));
api.post('/appointment-groups/:id/reschedule', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = jornadas.reagendarGrupoSchema.parse(req.body);
  res.json(await tx(req, (db) => jornadas.reagendarGrupo(db, req.ctx, id, b)));
}));
api.post('/appointment-groups/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = z.object({ motivo: z.string().trim().min(3).max(300) }).parse(req.body);
  res.json(await tx(req, (db) => jornadas.cancelarGrupo(db, req.ctx, id, b.motivo)));
}));

api.get('/appointments/patient', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const q = z.object({ telefone: z.string().optional(), cpf: z.string().optional(), prontuario: z.string().optional(),
                       incluir_passados: z.enum(['true', 'false']).optional() }).parse(req.query);
  if (req.ctx.isBot && !q.telefone && !q.cpf)
    throw new AppError(400, 'IDENTIFICACAO_OBRIGATORIA', 'O agente deve informar o telefone da conversa ou o CPF');
  res.json(await tx(req, (db) => listByPatient(db, req.ctx, { ...q, incluir_passados: q.incluir_passados === 'true' })));
}));

api.get('/appointments/:id/preparo', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const o = ownershipSchema.parse(req.query);
  res.json(await tx(req, async (db) => {
    const dto = await getAppointment(db, req.ctx, id);
    if (req.ctx.isBot) {
      const { _internal } = dto;
      const phoneOk = o.telefone && _internal.phone?.endsWith(o.telefone.replace(/\D/g, '').slice(-11));
      const cpfOk = o.cpf && _internal.cpf === o.cpf.replace(/\D/g, '');
      if (!phoneOk && !cpfOk) throw new AppError(403, 'ACESSO_NEGADO', 'Agendamento não pertence ao paciente desta conversa');
    }
    const chegada = await chg.chegada(db, req.ctx, dto.id);   // ADR-244
    const base = dto.preparo?.texto_whatsapp ?? (chegada ? 'Este atendimento não exige preparo especial.' : 'Este atendimento não exige preparo especial. Chegue com 15 minutos de antecedência.');
    return {
      agendamento_id: dto.id, protocolo: dto.protocolo, procedimento: dto.procedimento.nome,
      inicio_local: dto.inicio_local, local: dto.local, preparo: dto.preparo, chegada,
      mensagem_whatsapp: chegada ? `${base}\nChegue às ${chegada.hora_local} (${chegada.minutos_antes} min antes: ${chegada.motivo}).` : base,
    };
  }));
}));

api.patch('/appointments/:id/confirm', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ownershipSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => confirmAppointment(db, req.ctx, id, b)));
}));

api.patch('/appointments/:id/cancel', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cancelSchema.parse(req.body);
  res.json(await tx(req, (db) => cancelAppointment(db, req.ctx, id, b)));
}));

api.patch('/appointments/:id/reschedule', allow(...BOT_AND_STAFF), idempotency({ requiredForBot: true }), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rescheduleSchema.parse(req.body);
  res.json(await tx(req, (db) => rescheduleAppointment(db, req.ctx, id, b)));
}));

// Remarcação pela tela, reagendar falta ou cancelamento e desfazer engano (ADR-594 a 597)
api.get('/appointments/:id/reschedule-options', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const q = rmt.opcoesSchema.parse(req.query);
  res.json(await tx(req, (db) => rmt.opcoes(db, req.ctx, id, q)));
}));
api.post('/appointments/:id/rebook', allow('recepcao', 'admin'), idempotency(), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rmt.reagendarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rmt.reagendar(db, req.ctx, id, b)));
}));
api.post('/appointments/:id/undo', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rmt.desfazerSchema.parse(req.body);
  res.json(await tx(req, (db) => rmt.desfazer(db, req.ctx, id, b)));
}));

api.post('/waitlist', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const b = waitlistSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => addToWaitlist(db, req.ctx, b)));
}));

// =====================================================================================
// Backoffice (Recepção, Farmácia, Faturamento, Admin) — usado pela Web UI
// =====================================================================================
api.get('/appointments', allow(...STAFF), h(async (req, res) => {
  const q = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), tipo: z.string().optional(), status: z.string().optional() }).parse(req.query);
  const rows = await tx(req, async (db) => (await db.query(
    `SELECT a.id, a.protocol AS protocolo, a.status, a.type AS tipo, a.subtype AS subtipo, a.start_at, a.end_at, a.source AS origem,
            a.pharma_validation_status AS validacao_farmaceutica, a.encaixe_reason AS encaixe_motivo, a.inventory_alerts AS alertas_estoque,
            p.name AS paciente, p.medical_record AS prontuario, pr.name AS procedimento, tp.code AS protocolo_terapeutico,
            pf.name AS profissional, a.professional_id AS profissional_id, r.name AS sala, ch.code AS poltrona, e.name AS equipamento,
            f.status AS status_financeiro, coalesce(i.name, 'Particular') AS convenio,
            a.fraction_number AS fracao, rc.fractions AS fracoes
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       JOIN rooms r ON r.id = a.room_id LEFT JOIN professionals pf ON pf.id = a.professional_id
       LEFT JOIN chairs ch ON ch.id = a.chair_id LEFT JOIN equipments e ON e.id = a.equipment_id
       LEFT JOIN therapy_protocols tp ON tp.id = a.therapy_protocol_id
       LEFT JOIN financial_records f ON f.appointment_id = a.id LEFT JOIN insurers i ON i.id = f.insurer_id
       LEFT JOIN radiotherapy_courses rc ON rc.id = a.radiotherapy_course_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1::date AND ($3::text IS NULL OR a.type::text = $3)
        AND ($4::text IS NULL OR a.status::text = $4) AND in_branch(a.branch_id)
      ORDER BY a.start_at, r.name`, [q.data, req.ctx.timezone, q.tipo || null, q.status || null])).rows);
  res.json({ data: q.data, agendamentos: rows.map((r: any) => ({ ...r, inicio_local: fmtLocal(r.start_at, req.ctx.timezone) })) });
}));

// Pacientes (recepção): busca, cadastro e edição
// endereço pelo CEP para o cadastro (ADR-525): o servidor consulta o ViaCEP; a página não fala com sites de fora
api.get('/cep/:cep', allow(...STAFF), h(async (req, res) => { res.json(await buscarCep(String(req.params.cep))); }));
api.get('/patients', allow(...STAFF), h(async (req, res) => {
  const q = z.union([z.object({ prontuario: z.string().trim().min(2).max(40) }).strict(), z.object({ nascimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD'), busca: z.string().trim().max(120).default('') }).strict(),
    z.object({ busca: z.string().trim().min(2, 'digite ao menos 2 caracteres') })]).parse(req.query);
  // o prontuário exato vem do seletor de paciente, que já achou a pessoa pelo CPF ou nome (ADR-516)
  res.json({ pacientes: await tx(req, (db) => ('prontuario' in q ? patientByRecord(db, q.prontuario) : searchPatients(db, q.busca, 'nascimento' in q ? q.nascimento : undefined))) });
}));

// possível cadastro duplicado, antes de salvar (ADR-526): aviso, não bloqueio
api.get('/patients/duplicados', allow(...STAFF), h(async (req, res) => {
  const q = duplicadosSchema.parse(req.query);
  res.json({ possiveis: await tx(req, (db) => possiveisDuplicados(db, q)) });
}));

api.get('/patients/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => getPatient(db, id)));
}));

// ---------------------------------------------------------------- paciente: leva ADR-534 a 545 (migration 245)
const STAFF_FRENTE = ['recepcao', 'admin'] as const;
// ---- recepção, leva ADR-546 a 556: totem, ficha impressa, cartão, duplicados, carteirinhas, contato, comunicações, termos
api.get('/kiosks', allow('admin'), h(async (req, res) => { res.json(await tx(req, (db) => rx.totens(db))); }));
api.post('/kiosks', allow('admin'), h(async (req, res) => {
  const b = rx.totemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rx.criarTotem(db, req.ctx, b, process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`)));
}));
api.post('/kiosks/:id/revoke', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rx.revogarTotem(db, req.ctx, id)));
}));
api.get('/appointments/:id/faa', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.type('html').send(await tx(req, (db) => rx.paginaFaa(db, req.ctx, id)));
}));
api.get('/patients/:id/cartao', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  res.type('html').send(await tx(req, (db) => rx.paginaCartao(db, req.ctx, id)));
}));
api.get('/patient-duplicates', allow('admin'), h(async (req, res) => {
  const q = rx.varreduraSchema.parse(req.query);
  res.json(await tx(req, (db) => rx.varreduraDuplicados(db, q)));
}));
api.post('/patient-duplicates/dismiss', allow('admin'), h(async (req, res) => {
  const b = rx.dispensaSchema.parse(req.body);
  res.json(await tx(req, (db) => rx.dispensarPar(db, req.ctx, b)));
}));
api.get('/insurance-cards/expiring', allow(...STAFF), h(async (req, res) => {
  const q = rx.carteirinhasSchema.parse(req.query);
  res.json(await tx(req, (db) => rx.carteirinhasAVencer(db, req.ctx, q)));
}));
api.get('/birthdays', allow(...STAFF), h(async (req, res) => {
  const q = rx.aniversarioSchema.parse(req.query);
  res.json(await tx(req, (db) => rx.aniversariantes(db, req.ctx, q)));
}));
api.post('/patients/:id/mensagens', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rx.mensagemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rx.registrarMensagem(db, req.ctx, id, b)));
}));
api.get('/patients/:id/contato', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rx.contato(db, id)));
}));
api.put('/patients/:id/contato', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rx.contatoSchema.parse(req.body);
  res.json(await tx(req, (db) => rx.gravarContato(db, req.ctx, id, b)));
}));
api.get('/patients/:id/comunicacoes', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rx.comunicacoes(db, id)));
}));
api.get('/patients/:id/termos', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rx.termos(db, req.ctx, id)));
}));
api.get('/reception/registration-quality', allow('admin'), h(async (req, res) => {
  const q = rx.qualidadeSchema.parse(req.query);
  res.json(await tx(req, (db) => rx.qualidadeCadastro(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- recepção e fila, leva ADR-557 a 566
api.post('/queue/panels/:id/voice', allow('admin'), h(async (req, res) => {   // ADR-557
  const id = uuidParam(req); const b = rf.vozSchema.parse(req.body);
  res.json(await tx(req, (db) => rf.alterarVoz(db, req.ctx, id, b)));
}));
api.post('/queue/walk-in', allow('recepcao'), h(async (req, res) => {   // ADR-558
  const b = rf.espontaneaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rf.chegadaEspontanea(db, req.ctx, b)));
}));
api.get('/queue/wait-limits', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rf.limitesEspera(db))); }));   // ADR-559
api.put('/queue/wait-limits', allow('admin'), h(async (req, res) => {
  const b = rf.limitesSchema.parse(req.body);
  res.json(await tx(req, (db) => rf.gravarLimites(db, req.ctx, b)));
}));
api.get('/queue/tickets/:id/impressao', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {   // ADR-560
  const id = uuidParam(req);
  const html = await tx(req, (db) => rf.paginaSenha(db, req.ctx, id, process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`));
  res.type('html').setHeader('Cache-Control', 'no-store').send(html);
}));
api.get('/reports/patient-origin', allow('admin'), h(async (req, res) => {   // ADR-562
  const q = rf.origemSchema.parse(req.query);
  res.json(await tx(req, (db) => rf.relatorioOrigem(db, req.ctx, q)));
}));
api.get('/insurer-waiting-periods', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => carc.lista(db))); }));   // ADR-563
api.post('/insurer-waiting-periods', allow('admin'), h(async (req, res) => {
  const b = carc.carenciaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => carc.criar(db, req.ctx, b)));
}));
api.post('/insurer-waiting-periods/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => carc.desativar(db, req.ctx, id)));
}));
api.get('/professional-delays', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rf.atrasos(db, req.ctx))); }));   // ADR-564
api.post('/professional-delays', allow(...STAFF_FRENTE), h(async (req, res) => {
  const b = rf.atrasoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rf.registrarAtraso(db, req.ctx, b)));
}));
api.post('/professional-delays/:id/clear', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rf.encerrarAtraso(db, req.ctx, id)));
}));
api.get('/professional-delays/:id/patients', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rf.pacientesDoAtraso(db, req.ctx, id)));
}));
api.get('/first-visit-kits', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rf.kits(db))); }));   // ADR-565
api.put('/first-visit-kits', allow('admin'), h(async (req, res) => {
  const b = rf.kitSchema.parse(req.body);
  res.json(await tx(req, (db) => rf.gravarKit(db, req.ctx, b)));
}));
api.get('/appointments/:id/kit', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rf.kitDoAgendamento(db, req.ctx, id)));
}));
api.post('/kiosks/:id/survey', allow('admin'), h(async (req, res) => {   // ADR-566
  const id = uuidParam(req); const b = rf.pesquisaSchema.parse(req.body);
  res.json(await tx(req, (db) => rf.alterarPesquisa(db, req.ctx, id, b)));
}));
api.get('/kiosk-feedback', allow('admin'), h(async (req, res) => {
  const q = rf.resultadoSchema.parse(req.query);
  res.json(await tx(req, (db) => rf.resultadoPesquisa(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- recepção, leva ADR-567 a 577
api.get('/reception-calls', allow(...STAFF_FRENTE), h(async (req, res) => {   // ADR-567
  const q = rm.ligacoesSchema.parse(req.query);
  res.json(await tx(req, (db) => rm.ligacoes(db, req.ctx, q)));
}));
api.post('/reception-calls', allow(...STAFF_FRENTE), h(async (req, res) => {
  const b = rm.ligacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rm.registrarLigacao(db, req.ctx, b)));
}));
api.get('/reports/reception-calls', allow('admin'), h(async (req, res) => {
  const q = rm.relLigacoesSchema.parse(req.query);
  res.json(await tx(req, (db) => rm.relatorioLigacoes(db, req.ctx, q)));
}));
api.get('/message-templates', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rm.modelos(db))); }));   // ADR-568
api.put('/message-templates', allow('admin'), h(async (req, res) => {
  const b = rm.modeloSchema.parse(req.body);
  res.json(await tx(req, (db) => rm.gravarModelo(db, req.ctx, b)));
}));
api.post('/message-templates/:id/render', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req); const b = rm.usoModeloSchema.parse(req.body);
  res.json(await tx(req, (db) => rm.usarModelo(db, req.ctx, id, b)));
}));
api.get('/room-map', allow(...STAFF), h(async (req, res) => {   // ADR-569
  const q = rm.mapaSchema.parse(req.query);
  res.json(await tx(req, (db) => rm.mapaSalas(db, req.ctx, q)));
}));
api.get('/room-map/impressao', allow(...STAFF), h(async (req, res) => {
  const q = rm.mapaSchema.parse(req.query);
  res.type('html').setHeader('Cache-Control', 'no-store').send(await tx(req, (db) => rm.mapaSalasHtml(db, req.ctx, q)));
}));
api.get('/appointments-not-arrived', allow(...STAFF_FRENTE), h(async (req, res) => {   // ADR-570
  const q = rm.naoChegaramSchema.parse(req.query);
  res.json(await tx(req, (db) => rm.naoChegaram(db, req.ctx, q)));
}));
api.get('/patients/:id/registration-history', allow(...STAFF), h(async (req, res) => {   // ADR-571
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rm.historicoCadastro(db, id)));
}));
api.get('/procedure-required-docs', allow(...STAFF), h(async (req, res) => {   // ADR-572
  const proc = typeof req.query.procedimento_id === 'string' ? z.string().uuid().parse(req.query.procedimento_id) : undefined;
  res.json(await tx(req, (db) => rm.docsConfig(db, proc)));
}));
api.put('/procedure-required-docs', allow('admin'), h(async (req, res) => {
  const b = rm.docSchema.parse(req.body);
  res.json(await tx(req, (db) => rm.gravarDoc(db, req.ctx, b)));
}));
api.get('/appointments/:id/required-docs', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rm.docsDoAgendamento(db, id)));
}));
api.post('/appointments/:id/required-docs', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req); const b = rm.conferirDocsSchema.parse(req.body);
  res.json(await tx(req, (db) => rm.conferirDocs(db, req.ctx, id, b)));
}));
api.post('/patients/:id/contact-checked', allow(...STAFF_FRENTE), h(async (req, res) => {   // ADR-573
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rm.conferirContato(db, req.ctx, id)));
}));
api.post('/patients/:id/booking-restriction', allow(...STAFF_FRENTE), h(async (req, res) => {   // ADR-574
  const id = uuidParam(req); const b = rm.restricaoSchema.parse(req.body);
  res.json(await tx(req, (db) => rm.restringir(db, req.ctx, id, b)));
}));
api.get('/queue/desks', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rm.guiches(db))); }));   // ADR-575
api.post('/queue/desks', allow('admin'), h(async (req, res) => {
  const b = rm.guicheNovoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rm.criarGuiche(db, req.ctx, b)));
}));
api.post('/queue/desks/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rm.desativarGuiche(db, req.ctx, id)));
}));
api.put('/queue/desk-stage', allow('admin'), h(async (req, res) => {
  const b = rm.etapaGuicheSchema.parse(req.body);
  res.json(await tx(req, (db) => rm.etapaGuiche(db, req.ctx, b)));
}));
api.post('/queue/desk-next', allow('recepcao', 'farmacia'), h(async (req, res) => {
  const b = ch.guicheSchema.parse(req.body);
  res.json(await tx(req, (db) => ch.proximoGuiche(db, req.ctx, b)));
}));
api.post('/queue/tickets/:id/desk-call', allow('recepcao', 'farmacia'), h(async (req, res) => {
  const id = uuidParam(req); const b = ch.guicheSchema.parse(req.body);
  res.json(await tx(req, (db) => ch.chamarGuiche(db, req.ctx, id, b)));
}));
api.post('/queue/tickets/:id/desk-release', allow('recepcao', 'farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ch.liberarGuiche(db, req.ctx, id)));
}));
api.get('/reports/length-of-stay', allow('admin'), h(async (req, res) => {   // ADR-576
  const q = rm.permanenciaSchema.parse(req.query);
  res.json(await tx(req, (db) => rm.permanencia(db, req.ctx, q)));
}));
api.get('/reports/wait-by-hour', allow('admin'), h(async (req, res) => {   // ADR-577
  const q = rm.esperaHoraSchema.parse(req.query);
  res.json(await tx(req, (db) => rm.esperaPorHora(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- recepção, leva ADR-578 a 585
api.post('/queue/tickets/:id/transfer', allow('recepcao', 'admin'), h(async (req, res) => {   // ADR-579
  const id = uuidParam(req); const b = ch.transferirSchema.parse(req.body);
  res.json(await tx(req, (db) => ch.transferir(db, req.ctx, id, b)));
}));
api.get('/panel-notices', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rt.avisosTv(db, req.ctx))); }));   // ADR-580
api.post('/panel-notices', allow('admin'), h(async (req, res) => {
  const b = rt.avisoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rt.criarAvisoTv(db, req.ctx, b)));
}));
api.post('/panel-notices/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rt.desativarAvisoTv(db, req.ctx, id)));
}));
api.get('/queue/turn-notice', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => fav.configAvisoVez(db))); }));   // ADR-581
api.put('/queue/turn-notice', allow('admin'), h(async (req, res) => {
  const b = fav.avisoVezSchema.parse(req.body);
  res.json(await tx(req, (db) => fav.definirAvisoVez(db, req.ctx, b)));
}));
api.get('/reception-handovers', allow(...STAFF_FRENTE), h(async (req, res) => { res.json(await tx(req, (db) => rt.passagens(db))); }));   // ADR-582
api.post('/reception-handovers', allow(...STAFF_FRENTE), h(async (req, res) => {
  const b = rt.passagemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rt.passarTurno(db, req.ctx, b)));
}));
api.post('/reception-handovers/:id/ack', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req); const b = rt.cienciaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => rt.darCiencia(db, req.ctx, id, b)));
}));
api.get('/appointments-pending-issues', allow(...STAFF), h(async (req, res) => {   // ADR-583
  const q = rt.pendenciasSchema.parse(req.query);
  res.json(await tx(req, (db) => rt.pendenciasDoDia(db, req.ctx, q)));
}));
api.get('/reports/no-show-by-hour', allow('admin'), h(async (req, res) => {   // ADR-584
  const q = rt.faltasHoraSchema.parse(req.query);
  res.json(await tx(req, (db) => rt.faltasPorHora(db, req.ctx, q)));
}));
api.get('/courtesy-requests', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {   // ADR-585
  const q = rt.cortesiasSchema.parse(req.query);
  res.json(await tx(req, (db) => rt.cortesias(db, q)));
}));
api.post('/courtesy-requests', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const b = rt.cortesiaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rt.pedirCortesia(db, req.ctx, b)));
}));
api.post('/courtesy-requests/:id/decide', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = rt.decisaoSchema.parse(req.body);
  res.json(await tx(req, (db) => rt.decidirCortesia(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- fila, guichê e caixa, leva ADR-586 a 593
api.get('/queue/rules', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => fg.regras(db))); }));   // ADR-587
api.put('/queue/rules', allow('admin'), h(async (req, res) => {
  const b = fg.regrasSchema.parse(req.body);
  res.json(await tx(req, (db) => fg.definirRegras(db, req.ctx, b)));
}));
api.get('/queue/day-close', allow(...STAFF), h(async (req, res) => {   // ADR-586
  const q = fg.encerramentoSchema.parse(req.query);
  res.json(await tx(req, (db) => fg.encerramento(db, req.ctx, q)));
}));
api.post('/queue/day-close', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = fg.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => fg.encerrarDia(db, req.ctx, b)));
}));
api.post('/queue/panels/:id/wait', allow('admin'), h(async (req, res) => {   // ADR-589
  const id = uuidParam(req); const b = fg.esperaTvSchema.parse(req.body);
  res.json(await tx(req, (db) => fg.esperaNaTv(db, req.ctx, id, b)));
}));
api.get('/queue/desk-pauses', allow(...STAFF), h(async (req, res) => {   // ADR-590
  const q = fg.pausasSchema.parse(req.query);
  res.json(await tx(req, (db) => fg.pausas(db, req.ctx, q)));
}));
api.post('/queue/desks/:id/pause', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = fg.pausaSchema.parse(req.body);
  res.json(await tx(req, (db) => fg.pausar(db, req.ctx, id, b)));
}));
api.post('/queue/desks/:id/resume', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => fg.retomar(db, req.ctx, id)));
}));
api.get('/room-messages', allow(...STAFF), h(async (req, res) => {   // ADR-591
  const q = fg.recadosSchema.parse(req.query);
  res.json(await tx(req, (db) => fg.recados(db, req.ctx, q)));
}));
api.post('/room-messages', allow(...STAFF), h(async (req, res) => {
  const b = fg.recadoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => fg.enviarRecado(db, req.ctx, b)));
}));
api.post('/room-messages/:id/read', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => fg.lerRecado(db, req.ctx, id)));
}));
api.post('/room-messages/:id/reply', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = fg.respostaSchema.parse(req.body);
  res.json(await tx(req, (db) => fg.responderRecado(db, req.ctx, id, b)));
}));
api.get('/cashier-queue', allow('recepcao', 'faturamento'), h(async (req, res) => { res.json(await tx(req, (db) => fg.filaDoCaixa(db, req.ctx))); }));   // ADR-592
api.post('/queue/tickets/:id/cashier-call', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = fg.chamarCaixaSchema.parse(req.body);
  res.json(await tx(req, (db) => fg.chamarCaixa(db, req.ctx, id, b)));
}));
api.get('/reception-desk-roster', allow(...STAFF), h(async (req, res) => {   // ADR-593
  const q = fg.escalaSchema.parse(req.query);
  res.json(await tx(req, (db) => fg.escala(db, q)));
}));
api.post('/reception-desk-roster', allow('admin'), h(async (req, res) => {
  const b = fg.escalarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => fg.escalar(db, req.ctx, b)));
}));
api.post('/reception-desk-roster/:id/remove', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => fg.tirarDaEscala(db, req.ctx, id)));
}));
api.put('/reception-desk-roster/coverage', allow('admin'), h(async (req, res) => {
  const b = fg.coberturaSchema.parse(req.body);
  res.json(await tx(req, (db) => fg.definirCobertura(db, req.ctx, b)));
}));
// Fila e recepção, leva 8 (ADR-598 a 604)
api.post('/queue/tickets/:id/assisted', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fa.assistidaSchema.parse(req.body);
  res.json(await tx(req, (db) => fa.assistida(db, req.ctx, id, b)));
}));
api.post('/queue/tickets/:id/return', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fa.voltaSchema.parse(req.body);
  res.json(await tx(req, (db) => fa.voltarSala(db, req.ctx, id, b)));
}));
api.post('/queue/tickets/:id/give-up', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fa.desistenciaSchema.parse(req.body);
  res.json(await tx(req, (db) => fa.desistir(db, req.ctx, id, b)));
}));
api.get('/queue/give-ups', allow('recepcao', 'admin'), h(async (req, res) => {
  const q = fa.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => fa.desistencias(db, req.ctx, q)));
}));
api.get('/queue/priority-wait', allow('recepcao', 'admin'), h(async (req, res) => {
  const q = fa.relatorioSchema.parse(req.query);
  res.json(await tx(req, (db) => fa.esperaPrioritarios(db, req.ctx, q)));
}));
api.get('/professional-presence', allow(...STAFF), h(async (req, res) => {
  const q = fa.presencaQuerySchema.parse(req.query);
  res.json(await tx(req, (db) => fa.presenca(db, req.ctx, q)));
}));
api.post('/professional-presence', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = fa.presencaSchema.parse(req.body);
  res.json(await tx(req, (db) => fa.registrarPresenca(db, req.ctx, b)));
}));
api.get('/counter-services', allow(...STAFF), h(async (req, res) => {
  const q = fa.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => fa.balcao(db, req.ctx, q)));
}));
api.post('/counter-services', allow(...STAFF), h(async (req, res) => {
  const b = fa.balcaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => fa.registrarBalcao(db, req.ctx, b)));
}));
const base = (req: any) => process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
api.post('/patients/:id/unificar', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = pex2.unificarSchema.parse(req.body);
  res.json(await tx(req, (db) => pex2.unificar(db, req.ctx, id, b)));
}));
api.get('/patients/:id/foto', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const f = await tx(req, (db) => pex2.foto(db, id));
  res.type(f.mime).set('Cache-Control', 'private, max-age=300').set('ETag', `"${f.sha256}"`).send(f.conteudo);
}));
api.post('/patients/:id/foto', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req); const b = pex2.fotoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pex2.gravarFoto(db, req.ctx, id, b)));
}));
api.post('/patients/:id/foto/remover', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pex2.removerFoto(db, req.ctx, id)));
}));
api.get('/patients/:id/anexos', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json({ anexos: await tx(req, (db) => pex2.anexos(db, id, req.query.todos === '1')), tipos: pex2.TIPOS_ANEXO });
}));
api.post('/patients/:id/anexos', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req); const b = pex2.anexoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pex2.anexar(db, req.ctx, id, b)));
}));
api.get('/patients/:id/anexos/:anexo', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const anexo = z.string().uuid().parse(req.params.anexo);
  const f = await tx(req, async (db) => { const a = await pex2.arquivoAnexo(db, id, anexo);
    await audit(db, req.ctx, { entity: 'patient', entityId: id, action: 'anexo_visto', diff: { anexo_id: anexo } }); return a; });
  res.type(f.mime).set('Content-Disposition', `inline; filename="${encodeURIComponent(f.nome)}"`).send(f.conteudo);
}));
api.post('/patients/:id/anexos/:anexo/retirar', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req); const anexo = z.string().uuid().parse(req.params.anexo); const b = pex2.retirarAnexoSchema.parse(req.body);
  res.json(await tx(req, (db) => pex2.retirarAnexo(db, req.ctx, id, anexo, b)));
}));
api.get('/patients/:id/alertas', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json({ alertas: await tx(req, (db) => pex2.alertas(db, id)), tipos: pex2.ALERTAS });
}));
api.post('/patients/:id/alertas', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req); const b = pex2.alertaSchema.parse(req.body);
  res.status(201).json({ alertas: await tx(req, (db) => pex2.criarAlerta(db, req.ctx, id, b)) });
}));
api.post('/patients/:id/alertas/:alerta/retirar', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req); const alerta = z.string().uuid().parse(req.params.alerta);
  res.json({ alertas: await tx(req, (db) => pex2.retirarAlerta(db, req.ctx, id, alerta)) });
}));
api.get('/patients/:id/elegibilidade', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const q = pex2.elegSchema.parse(req.query);
  res.json(await tx(req, (db) => pex2.elegibilidade(db, req.ctx, id, q)));
}));
api.get('/patients/:id/linha-do-tempo', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json({ eventos: await tx(req, (db) => pex2.linhaDoTempo(db, req.ctx, id)) });
}));
api.get('/pre-cadastros', allow(...STAFF_FRENTE), h(async (req, res) => {
  res.json({ pre_cadastros: await tx(req, (db) => pex2.listaPreCadastros(db)) });
}));
api.post('/pre-cadastros', allow(...STAFF_FRENTE), h(async (req, res) => {
  const b = pex2.preCriarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pex2.criarPreCadastro(db, req.ctx, b, base(req))));
}));
api.post('/pre-cadastros/:id/conferir', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req); const b = pex2.conferirPreSchema.parse(req.body);
  res.json(await tx(req, (db) => pex2.conferirPreCadastro(db, req.ctx, id, b)));
}));
api.post('/pre-cadastros/:id/cancelar', allow(...STAFF_FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pex2.cancelarPreCadastro(db, req.ctx, id)));
}));
api.get('/reception/productivity', allow('admin'), h(async (req, res) => {
  const q = pex2.prodSchema.parse(req.query);
  res.json(await tx(req, (db) => pex2.produtividade(db, req.ctx, q)));
}));
api.get('/patients-incomplete', allow(...STAFF), h(async (req, res) => {
  const q = pex2.incSchema.parse(req.query);
  res.json(await tx(req, (db) => pex2.incompletos(db, req.ctx, q)));
}));

// ficha do paciente (ADR-528) e indicadores de comparecimento (ADR-532)
api.get('/patients/:id/ficha', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => fichaPac.ficha(db, req.ctx, id)));
}));
api.get('/patients/:id/indicadores', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => fichaPac.indicadores(db, req.ctx, id)));
}));

// histórico de agendamentos do paciente (ADR-223)
api.get('/patients/:id/appointments', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const q = hpc.historicoSchema.parse(req.query);
  res.json(await tx(req, (db) => hpc.historico(db, id, q, req.ctx)));
}));

api.post('/patients', allow('recepcao'), h(async (req, res) => {
  const b = patientCreateSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => createPatient(db, req.ctx, b)));
}));

api.patch('/patients/:id', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = patientUpdateSchema.parse(req.body);
  res.json(await tx(req, (db) => updatePatient(db, req.ctx, id, b)));
}));

api.get('/appointments/:id', allow(...STAFF, 'api_bot_whatsapp'), h(async (req, res) => {
  const id = uuidParam(req);
  if (req.ctx.isBot) throw new AppError(403, 'ACESSO_NEGADO', 'Use GET /appointments/patient com o telefone do paciente');
  res.json(await tx(req, async (db) => publicView(await getAppointment(db, req.ctx, id))));
}));
// ADR-679: agendamento antigo ou acesso vencido; não recria link revogado ou bloqueado
api.post('/appointments/:id/portal-link', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, async (db) => {
    const r = await portalSvc.garantirLinkDoAgendamento(db, req.ctx, id);
    return { ...publicView(await getAppointment(db, req.ctx, id)), portal_impedimento: r?.bloqueado ?? null };
  }));
}));

api.patch('/appointments/:id/status', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = statusSchema.parse(req.body);
  res.json(await tx(req, (db) => changeStatus(db, req.ctx, id, b)));
}));

api.patch('/appointments/:id/pharma-validation', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pharmaSchema.parse(req.body);
  res.json(await tx(req, async (db) => {
    const pend = b.status === 'validado' ? await prescricaoPendente(db, id) : undefined;
    if (pend) throw new AppError(422, 'PRESCRICAO_PENDENTE', `Há a prescrição de quimioterapia ${pend} pendente: valide-a na aba Prescrição de QT (dupla checagem das doses)`);
    return pharmaValidate(db, req.ctx, id, b);
  }));
}));

api.patch('/appointments/:id/authorization', allow('faturamento', 'recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = authorizationSchema.parse(req.body);
  res.json(await tx(req, (db) => updateAuthorization(db, req.ctx, id, b)));
}));

api.get('/inventory', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => listarItens(db)));
}));

// Contagem de estoque / inventário cíclico (ADR-669)
api.get('/inventory/counts', allow(...STAFF), h(async (req, res) => {
  const q = contagem.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => contagem.listar(db, q)));
}));

api.post('/inventory/counts', allow('farmacia'), h(async (req, res) => {
  const b = contagem.abrirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => contagem.abrir(db, req.ctx, b)));
}));

api.get('/inventory/counts/:id', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => contagem.ver(db, uuidParam(req))));
}));

api.post('/inventory/counts/:id/lines/:lineId', allow('farmacia'), h(async (req, res) => {
  const b = contagem.contarSchema.parse(req.body);
  const lineId = z.string().uuid().parse(req.params.lineId);
  res.json(await tx(req, (db) => contagem.contar(db, req.ctx, uuidParam(req), lineId, b)));
}));

api.post('/inventory/counts/:id/close', allow('farmacia'), h(async (req, res) => {
  const b = contagem.fecharSchema.parse(req.body);
  res.json(await tx(req, (db) => contagem.fechar(db, req.ctx, uuidParam(req), b)));
}));

api.post('/inventory/counts/:id/cancel', allow('farmacia'), h(async (req, res) => {
  const b = contagem.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => contagem.cancelar(db, req.ctx, uuidParam(req), b)));
}));

// transferência de estoque entre unidades (ADR-729)
api.get('/stock-transfers', allow(...STAFF), h(async (req, res) => { const q = teu.listaSchema.parse(req.query); res.json(await tx(req, (db) => teu.listar(db, q))); }));
api.get('/stock-transfers/options', allow('farmacia'), h(async (req, res) => { const q = teu.opcoesSchema.parse(req.query); res.json(await tx(req, (db) => teu.opcoes(db, q))); }));
api.get('/stock-transfers/:id', allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => teu.ver(db, id))); }));
api.post('/stock-transfers', allow('farmacia'), h(async (req, res) => { const b = teu.pedirSchema.parse(req.body); res.status(201).json(await tx(req, (db) => teu.pedir(db, req.ctx, b))); }));
api.post('/stock-transfers/:id/send', allow('farmacia'), h(async (req, res) => { const id = uuidParam(req), b = teu.enviarSchema.parse(req.body ?? {}); res.json(await tx(req, (db) => teu.enviar(db, req.ctx, id, b))); }));
api.post('/stock-transfers/:id/receive', allow('farmacia'), h(async (req, res) => { const id = uuidParam(req), b = teu.receberSchema.parse(req.body ?? {}); res.json(await tx(req, (db) => teu.receber(db, req.ctx, id, b))); }));
api.post('/stock-transfers/:id/cancel', allow('farmacia'), h(async (req, res) => { const id = uuidParam(req), b = teu.cancelarSchema.parse(req.body); res.json(await tx(req, (db) => teu.cancelar(db, req.ctx, id, b))); }));

api.post('/inventory/:id/entries', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = z.object({ quantidade: z.number().positive(), lote: z.string().optional(), validade: z.string().optional(),
                       nota: z.string().optional(), unidade_id: z.string().uuid().optional() }).parse(req.body);
  res.status(201).json(await tx(req, async (db) => {
    const { rowCount } = await db.query(`SELECT 1 FROM inventory_items WHERE id = $1 FOR UPDATE`, [id]);
    if (!rowCount) throw new AppError(404, 'NAO_ENCONTRADO', 'Item não encontrado');
    const loteId = await entrada(db, req.ctx, id, b.quantidade, { lote: b.lote, validade: b.validade, nota: b.nota, unidade: b.unidade_id });
    await audit(db, req.ctx, { entity: 'inventory_item', entityId: id, action: 'entrada', reason: b.nota, diff: b });
    const { rows: [it] } = await db.query(`SELECT id, code FROM inventory_items WHERE id = $1`, [id]), s = await saldoDoItem(db, id);
    return { ...it, quantity_on_hand: s.saldo, quantity_reserved: s.reservado, lote_id: loteId };
  }));
}));

api.get('/inventory/expiring', allow(...STAFF), h(async (req, res) => {
  const q = z.object({ dias: z.coerce.number().int().min(0).max(365).default(30) }).parse(req.query);
  res.json(await tx(req, async (db) => ({ dias: q.dias, lotes: await lotesVencendo(db, q.dias, req.ctx.timezone) })));
}));

api.get('/inventory/:id/lots', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lotesDoItem(db, id)));
}));

api.post('/inventory/lots/:id/discard', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = z.object({ motivo: z.string().trim().min(3) }).parse(req.body);
  res.json(await tx(req, (db) => descartarLote(db, req.ctx, id, b.motivo)));
}));

api.patch('/inventory/:id', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = z.object({ cota_diaria: z.number().positive().nullable().optional(), minimo: z.number().min(0).max(1_000_000).nullable().optional(), unidade_id: z.string().uuid().optional(),
                       prazo_dias: z.number().int().min(0).max(180).nullable().optional(), cobertura_dias: z.number().int().min(1).max(180).nullable().optional() })
    .strict().refine((x) => Object.keys(x).length > 0, 'Nada a alterar').refine((x) => x.minimo !== null || x.unidade_id, 'Só o mínimo de uma unidade volta ao automático')
    .refine((x) => !x.unidade_id || (x.minimo !== undefined && Object.keys(x).length === 2), 'Por unidade, só o mínimo').parse(req.body);
  const { cota_diaria, unidade_id, ...rep } = b;
  res.json(await tx(req, async (db) => {
    const r = Object.keys(rep).length ? { reposicao: await definirReposicao(db, req.ctx, id, rep, unidade_id) } : {};
    return cota_diaria !== undefined ? { ...await definirCota(db, req.ctx, id, cota_diaria), ...r } : r;
  }));
}));

// ---------------------------------------------------------------- livro de medicamentos controlados (ADR-699)
api.get('/controlled', allow('farmacia'), h(async (req, res) => { res.json(await tx(req, (db) => ctl.painel(db, req.ctx))); }));
api.post('/controlled/book', allow('farmacia'), h(async (req, res) => {
  const b = ctl.livroSchema.parse(req.body);
  const html = await tx(req, (db) => ctl.livroImpresso(db, req.ctx, b));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="livro-controlados-${b.de}-${b.ate}.html"`);
  res.send(html);
}));
api.post('/controlled/check', allow('farmacia'), h(async (req, res) => {
  const b = ctl.conferirSchema.parse(req.body);
  res.json(await tx(req, (db) => ctl.conferir(db, req.ctx, b)));
}));
api.get('/controlled/items/:id', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req), q = ctl.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => ctl.livroDoItem(db, req.ctx, id, q)));
}));
api.put('/controlled/items/:id', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req), b = ctl.definirSchema.parse(req.body);
  res.json(await tx(req, (db) => ctl.definir(db, req.ctx, id, b)));
}));
api.post('/controlled/lots/:id/loss', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req), b = ctl.perdaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ctl.perda(db, req.ctx, id, b)));
}));
api.post('/controlled/lots/:id/output', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req), b = ctl.saidaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ctl.saida(db, req.ctx, id, b)));
}));

api.get('/financial', allow(...STAFF), h(async (req, res) => {
  const q = z.object({ status: z.string().optional() }).parse(req.query);
  res.json(await tx(req, async (db) => ({ registros: (await db.query(
    `SELECT f.id, f.status, f.guide_number AS guia, f.authorization_number AS senha, f.amount_expected AS valor_previsto,
            f.copay_amount AS coparticipacao, f.warnings AS avisos, coalesce(i.name,'Particular') AS convenio, pl.name AS plano,
            a.id AS agendamento_id, a.protocol AS protocolo, a.start_at, a.status AS status_agendamento, p.name AS paciente, pr.name AS procedimento, f.billed_at AS pago_em, ${tes.BAIXA_SQL} AS baixa_retroativa
       FROM financial_records f JOIN appointments a ON a.id = f.appointment_id JOIN patients p ON p.id = f.patient_id
       JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN insurers i ON i.id = f.insurer_id LEFT JOIN insurance_plans pl ON pl.id = f.plan_id
      WHERE ($1::text IS NULL OR f.status::text = $1) AND in_branch(a.branch_id) ORDER BY a.start_at DESC LIMIT 200`, [q.status || null])).rows })));
}));

api.patch('/financial/:id/payment', allow('faturamento', 'recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = z.object({ forma: z.enum(['pix', 'cartao', 'dinheiro', 'boleto']), motivo: z.string().optional(), cartao: car.cartaoVendaSchema.optional() }).parse(req.body);
  res.json(await tx(req, (db) => tes.pagamentoFinanceiro(db, req.ctx, id, b)));
}));

api.get('/waitlist', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, async (db) => ({ fila: (await db.query(
    `SELECT w.id, w.status, w.priority AS prioridade, w.type AS tipo, w.preferred_period AS periodo, w.source AS origem,
            w.created_at, w.notified_at, p.name AS paciente, p.phone_whatsapp AS telefone, pr.name AS procedimento, s.name AS especialidade,
            w.clinical_deadline AS prazo_clinico, w.deadline_reason AS motivo_prazo
       FROM waitlist w JOIN patients p ON p.id = w.patient_id LEFT JOIN procedures pr ON pr.id = w.procedure_id
       LEFT JOIN specialties s ON s.id = w.specialty_id
      WHERE w.status IN ('aguardando','notificado')
      ORDER BY CASE WHEN w.clinical_deadline IS NOT NULL AND w.clinical_deadline <= (now() AT TIME ZONE $1)::date + w.deadline_alert_days THEN 0 ELSE 1 END,
               CASE w.priority WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 ELSE 2 END, w.clinical_deadline NULLS LAST, w.created_at`, [req.ctx.timezone])).rows })));
}));

api.get('/audit', allow('recepcao', 'faturamento', 'farmacia'), h(async (req, res) => {
  const q = z.object({ entidade_id: z.string().optional(), papel: z.enum(['suporte']).optional(), limite: z.coerce.number().int().max(500).default(100) }).parse(req.query);
  res.json(await tx(req, async (db) => ({ eventos: (await db.query(
    `SELECT id, created_at, entity AS entidade, entity_id AS entidade_id, action AS acao, old_status AS status_anterior,
            new_status AS status_novo, reason AS motivo, origin AS origem,
            -- segurança do paciente: notificação não punitiva, o autor só aparece para o admin
            CASE WHEN entity = 'safety_event' AND $3 <> 'admin' THEN NULL ELSE actor_name END AS ator, request_id, diff
       -- filtro "ações do suporte" (ADR-620): o autor guarda o papel entre parênteses
       FROM audit_logs WHERE ($1::text IS NULL OR entity_id = $1)
         AND ($4::text IS NULL OR actor_name LIKE '% (' || $4 || ')') ORDER BY id DESC LIMIT $2`,
    [q.entidade_id ?? null, q.limite, req.ctx.role, q.papel ?? null])).rows })));
}));

// Gestão (menu Croft): indicadores, leitos, centro cirúrgico e relatórios
api.get('/indicators', allow(...STAFF), h(async (req, res) => {
  const q = periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => indicadores(db, req.ctx, q)));
}));

api.get('/beds/map', allow(...STAFF), h(async (req, res) => {
  const q = diaSchema.parse(req.query);
  res.json(await tx(req, (db) => mapaLeitos(db, req.ctx, q)));
}));

api.patch('/bed-reservations/:id', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = reservaLeitoSchema.parse(req.body);
  res.json(await tx(req, (db) => mudarReservaLeito(db, req.ctx, id, b)));
}));

api.get('/surgeries/map', allow(...STAFF), h(async (req, res) => {
  const q = diaSchema.parse(req.query);
  res.json(await tx(req, (db) => mapaCirurgico(db, req.ctx, q)));
}));

api.patch('/surgeries/:id/rpa', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => enviarRpa(db, req.ctx, id)));
}));

// só nomes (agenda, faltas...): o id de um laudo (uuid) segue para GET /reports/:id
api.get('/reports/:tipo([a-z_]+)', allow(...STAFF), h(async (req, res) => {
  const q = relatorioSchema.parse(req.query);
  const out = await tx(req, (db) => relatorioCsv(db, req.ctx, String(req.params.tipo), q));
  res.set('content-type', 'text/csv; charset=utf-8')
     .set('content-disposition', `attachment; filename="${out.nome}"`)
     .set('cache-control', 'no-store')
     .set('x-total-linhas', String(out.linhas))
     .send(out.csv);
}));

// Radioterapia: plano de tratamento com as frações em dias úteis (só a equipe agenda; o bot não)
api.get('/radiotherapy/courses', allow(...STAFF), h(async (req, res) => {
  const q = listaCursosSchema.parse(req.query);
  res.json(await tx(req, (db) => listarCursos(db, req.ctx, q)));
}));

api.get('/radiotherapy/courses/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterCurso(db, req.ctx, id)));
}));

api.post('/radiotherapy/courses', allow('recepcao'), idempotency(), h(async (req, res) => {
  const b = cursoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarCurso(db, req.ctx, b)));
}));

api.post('/radiotherapy/courses/:id/replace-missing', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => reporFracoes(db, req.ctx, id)));
}));

api.patch('/radiotherapy/courses/:id/suspend', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = suspenderSchema.parse(req.body);
  res.json(await tx(req, (db) => suspenderCurso(db, req.ctx, id, b)));
}));

// Time-out de posicionamento de cada fração (ADR-670)
api.get('/radiotherapy/fractions/:id/timeout', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rtTimeout.verPorFracao(db, uuidParam(req))));
}));

api.post('/radiotherapy/fractions/:id/timeout', allow(...STAFF), h(async (req, res) => {
  const b = rtTimeout.timeoutSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rtTimeout.registrar(db, req.ctx, uuidParam(req), b)));
}));

// Feriados e bloqueios de agenda (valem para a busca de horários, o bot, o LigaZap, o encaixe e a radioterapia)
api.get('/blocks', allow(...STAFF), h(async (req, res) => {
  const q = listaBloqueiosSchema.parse(req.query);
  res.json(await tx(req, (db) => listarBloqueios(db, req.ctx, q)));
}));

api.post('/blocks', allow('recepcao'), h(async (req, res) => {
  const b = bloqueioSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarBloqueio(db, req.ctx, b)));
}));

api.post('/blocks/recurring', allow('recepcao'), h(async (req, res) => {   // ADR-627: bloqueio recorrente por dias da semana
  const b = bloqueioRecorrenteSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarBloqueioRecorrente(db, req.ctx, b)));
}));

// abertura da grade do profissional (ADR-605) e secretária por médico (ADR-606)
api.get('/schedule-grid', allow(...STAFF), h(async (req, res) => {
  const q = grade.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => grade.listar(db, req.ctx, q)));
}));
api.get('/schedule-grid/history', allow(...STAFF), h(async (req, res) => {   // ADR-617
  const q = grade.historicoSchema.parse(req.query);
  res.json(await tx(req, (db) => grade.historico(db, req.ctx, q)));
}));
api.get('/schedule-grid/occupancy', allow(...STAFF), h(async (req, res) => {   // ADR-614
  const q = grade.ocupacaoSchema.parse(req.query);
  res.json(await tx(req, (db) => grade.ocupacao(db, req.ctx, q)));
}));
api.get('/schedule-grid/idle', allow(...STAFF), h(async (req, res) => {   // ADR-625: painel de grades ociosas
  const q = grade.ocupacaoSchema.parse(req.query);
  res.json(await tx(req, (db) => grade.gradesOciosas(db, req.ctx, q)));
}));
api.get('/schedule-board', allow(...STAFF), h(async (req, res) => {   // ADR-624: quadro de horários do mês
  const q = grade.quadroSchema.parse(req.query);
  res.json(await tx(req, (db) => grade.quadroHorarios(db, req.ctx, q)));
}));
api.post('/schedule-grid/preview', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = grade.gradeSchema.parse(req.body);
  res.json(await tx(req, (db) => grade.previa(db, req.ctx, b)));
}));
api.post('/schedule-grid/copy', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = grade.copiarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => grade.copiar(db, req.ctx, b)));
}));
api.post('/schedule-grid', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = grade.gradeSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => grade.criar(db, req.ctx, b)));
}));
api.patch('/schedule-grid/:id', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = grade.editarSchema.parse(req.body);
  res.json(await tx(req, (db) => grade.editar(db, req.ctx, id, b)));
}));
api.post('/schedule-grid/:id/end', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = grade.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => grade.encerrar(db, req.ctx, id, b)));
}));
api.get('/agenda-delegates', allow('recepcao', 'admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => grade.delegados(db, req.ctx)));
}));
api.post('/agenda-delegates', allow('admin'), h(async (req, res) => {
  const b = grade.delegarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => grade.delegar(db, req.ctx, b)));
}));
api.post('/agenda-delegates/:id/end', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => grade.encerrarDelegacao(db, req.ctx, id)));
}));
// fechamento da agenda do dia (ADR-609)
api.get('/agenda-close', allow('recepcao', 'admin'), h(async (req, res) => {
  const q = fch.fechamentoQuerySchema.parse(req.query);
  res.json(await tx(req, (db) => fch.fechamento(db, req.ctx, q)));
}));
api.post('/agenda-close', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = fch.fecharSchema.parse(req.body);
  res.json(await tx(req, (db) => fch.fechar(db, req.ctx, b)));
}));

api.post('/blocks/remove', allow('recepcao'), h(async (req, res) => {
  const b = removerSchema.parse(req.body);
  res.json(await tx(req, (db) => removerBloqueios(db, req.ctx, b)));
}));

api.get('/holidays', allow(...STAFF), h(async (req, res) => {
  const q = feriadosSchema.parse(req.query);
  res.json(await tx(req, (db) => listarFeriados(db, req.ctx, q)));
}));

api.post('/holidays/apply', allow('recepcao'), h(async (req, res) => {
  const b = aplicarFeriadosSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => aplicarFeriados(db, req.ctx, b)));
}));

// Feriados locais do hospital (ADR-629): estaduais, municipais e próprios, além dos nacionais
api.get('/holidays/local', allow(...STAFF), h(async (req, res) => {
  const q = feriadosSchema.parse(req.query);
  res.json(await tx(req, (db) => listarFeriadosLocais(db, req.ctx, q)));
}));
api.post('/holidays/local', allow('recepcao'), h(async (req, res) => {
  const b = feriadoLocalSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarFeriadoLocal(db, req.ctx, b)));
}));
api.post('/holidays/local/apply', allow('recepcao'), h(async (req, res) => {
  const b = aplicarLocalSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => aplicarFeriadosLocais(db, req.ctx, b)));
}));
api.post('/holidays/local/:id/deactivate', allow('recepcao'), h(async (req, res) => {
  res.json(await tx(req, (db) => desativarFeriadoLocal(db, req.ctx, uuidParam(req))));
}));

// SUS APAC (oncologia): a recepção solicita; o faturamento registra a decisão do gestor, encerra e exporta a competência
api.get('/apac', allow(...STAFF), h(async (req, res) => {
  const q = listaApacSchema.parse(req.query);
  res.json(await tx(req, (db) => listarApacs(db, req.ctx, q)));
}));

api.get('/apac/export', allow('faturamento'), h(async (req, res) => {
  const q = exportarSchema.parse(req.query);
  const out = await tx(req, (db) => exportarCompetencia(db, req.ctx, q));
  res.set('content-type', 'text/csv; charset=utf-8').set('content-disposition', `attachment; filename="${out.nome}"`)
     .set('cache-control', 'no-store').set('x-total-linhas', String(out.linhas)).send(out.csv);
}));

// SUS BPA: produção ambulatorial do mês (faturamento); fechar a competência é do faturamento, reabrir só do admin
api.get('/bpa', allow('faturamento'), h(async (req, res) => {
  const q = competenciaSchema.parse(req.query);
  res.json(await tx(req, (db) => producaoBpa(db, req.ctx, q.competencia)));
}));
api.get('/bpa/export', allow('faturamento'), h(async (req, res) => {
  const q = exportarBpaSchema.parse(req.query);
  const out = await tx(req, (db) => exportarBpa(db, req.ctx, q));
  res.set('content-type', 'text/csv; charset=utf-8').set('content-disposition', `attachment; filename="${out.nome}"`)
     .set('cache-control', 'no-store').set('x-total-linhas', String(out.linhas)).send(out.csv);
}));
api.post('/bpa/close', allow('faturamento'), h(async (req, res) => {
  const b = competenciaSchema.parse(req.body);
  res.json(await tx(req, (db) => fecharBpa(db, req.ctx, b.competencia)));
}));
api.post('/bpa/reopen', allow('admin'), h(async (req, res) => {
  const b = competenciaSchema.merge(reabrirSchema).parse(req.body);
  res.json(await tx(req, (db) => reabrirBpa(db, req.ctx, b.competencia, b)));
}));
api.get('/bpa/setup', allow('faturamento'), h(async (req, res) => {
  res.json(await tx(req, (db) => cadastroSus(db)));
}));
api.patch('/bpa/setup/procedures/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = procedimentoSusSchema.parse(req.body);
  res.json(await tx(req, (db) => atualizarProcedimentoSus(db, req.ctx, id, b)));
}));
api.patch('/bpa/setup/professionals/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = profissionalSusSchema.parse(req.body);
  res.json(await tx(req, (db) => atualizarProfissionalSus(db, req.ctx, id, b)));
}));

api.patch('/bpa/setup/patients/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pacienteSusSchema.parse(req.body);
  res.json(await tx(req, (db) => atualizarPacienteSus(db, req.ctx, id, b)));
}));

api.get('/apac/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterApac(db, req.ctx, id)));
}));

api.post('/apac', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const b = solicitarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => solicitarApac(db, req.ctx, b)));
}));

api.patch('/apac/:id/authorize', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = autorizarSchema.parse(req.body);
  res.json(await tx(req, (db) => autorizarApac(db, req.ctx, id, b)));
}));

api.patch('/apac/:id/deny', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = negarSchema.parse(req.body);
  res.json(await tx(req, (db) => negarApac(db, req.ctx, id, b)));
}));

api.patch('/apac/:id/close', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => encerrarApac(db, req.ctx, id, b)));
}));

// Manutenção de equipamentos: OS com parada tira o equipamento da agenda (bloqueio); planos de preventiva são do admin
api.get('/maintenance', allow(...STAFF), h(async (req, res) => {
  const q = listaOsSchema.parse(req.query);
  res.json(await tx(req, (db) => painelManutencao(db, req.ctx, q)));
}));

api.get('/maintenance/orders/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterOs(db, req.ctx, id)));
}));

api.post('/maintenance/orders', allow('recepcao'), h(async (req, res) => {
  const b = osSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => abrirOs(db, req.ctx, b)));
}));

const acaoOs = <S extends z.ZodTypeAny>(rota: string, schema: S, fn: (db: any, ctx: any, id: string, b: z.infer<S>) => Promise<unknown>) =>
  api.patch(`/maintenance/orders/:id/${rota}`, allow('recepcao'), h(async (req, res) => {
    const id = uuidParam(req);
    const b = schema.parse(req.body ?? {});
    res.json(await tx(req, (db) => fn(db, req.ctx, id, b)));
  }));
acaoOs('start', iniciarSchema, iniciarOs);
acaoOs('extend', prorrogarSchema, prorrogarOs);
acaoOs('finish', concluirSchema, concluirOs);
acaoOs('cancel', cancelarSchema, cancelarOs);

api.post('/maintenance/plans', allow('admin'), h(async (req, res) => {
  const b = planoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarPlano(db, req.ctx, b)));
}));

api.patch('/maintenance/plans/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = planoAtivoSchema.parse(req.body);
  res.json(await tx(req, (db) => ativarPlano(db, req.ctx, id, b)));
}));

// Gestão de laudos: fila dos exames realizados (id = agendamento do exame); liberar sem achado crítico avisa o paciente
api.get('/reports', allow(...STAFF), h(async (req, res) => {
  const q = listaLaudosSchema.parse(req.query);
  res.json(await tx(req, (db) => listarLaudos(db, req.ctx, q)));
}));

api.get('/reports/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterLaudo(db, req.ctx, id)));
}));

const acaoLaudo = <S extends z.ZodTypeAny>(rota: string, schema: S, fn: (db: any, ctx: any, id: string, b: z.infer<S>) => Promise<unknown>) =>
  api.post(`/reports/:id/${rota}`, allow('recepcao'), h(async (req, res) => {
    const id = uuidParam(req);
    const b = schema.parse(req.body ?? {});
    res.json(await tx(req, (db) => fn(db, req.ctx, id, b)));
  }));
acaoLaudo('start', iniciarLaudoSchema, iniciarLaudo);
acaoLaudo('release', liberarLaudoSchema, liberarLaudo);
acaoLaudo('deliver', entregarLaudoSchema, entregarLaudo);

// Arquivo do laudo (PDF) no portal do paciente (ADR-652): :id é o agendamento do exame
api.get('/reports/:id/files', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lpor.listar(db, req.ctx, id)));
}));
api.post('/reports/:id/files', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lpor.anexarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lpor.anexar(db, req.ctx, id, b)));
}));
api.get('/report-files/:id/download', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const f = await tx(req, async (db) => { const a = await lpor.arquivoStaff(db, req.ctx, id);
    await audit(db, req.ctx, { entity: 'exam_report_file', entityId: id, action: 'visto' }); return a; });
  res.type(f.mime).set('Content-Disposition', `inline; filename="${encodeURIComponent(f.nome)}"`).send(f.conteudo);
}));
api.post('/report-files/:id/portal', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lpor.portalSchema.parse(req.body);
  res.json(await tx(req, (db) => lpor.definirPortal(db, req.ctx, id, b)));
}));
api.post('/report-files/:id/remove', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lpor.removerSchema.parse(req.body);
  res.json(await tx(req, (db) => lpor.remover(db, req.ctx, id, b)));
}));

// Glosas e recursos (faturamento): glosa do demonstrativo → recurso no prazo → decisão da operadora, ou aceite
api.get('/denials', allow('faturamento'), h(async (req, res) => {
  const q = listaGlosasSchema.parse(req.query);
  res.json(await tx(req, (db) => listarGlosas(db, req.ctx, q)));
}));

api.get('/denials/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterGlosa(db, req.ctx, id)));
}));

api.post('/denials', allow('faturamento'), h(async (req, res) => {
  const b = glosaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => registrarGlosa(db, req.ctx, b)));
}));

const acaoGlosa = <S extends z.ZodTypeAny>(rota: string, schema: S, fn: (db: any, ctx: any, id: string, b: z.infer<S>) => Promise<unknown>) =>
  api.post(`/denials/:id/${rota}`, allow('faturamento'), h(async (req, res) => {
    const id = uuidParam(req);
    const b = schema.parse(req.body ?? {});
    res.json(await tx(req, (db) => fn(db, req.ctx, id, b)));
  }));
acaoGlosa('appeal', recursoSchema, recorrerGlosa);
acaoGlosa('accept', aceiteSchema, aceitarGlosa);
acaoGlosa('decision', decisaoSchema, decidirRecurso);
acaoGlosa('resubmit', reapresentarSchema, reapresentarGlosa);   // reapresentação de conta glosada (ADR-659)
// Reapresentações de conta de convênio (ADR-659)
api.get('/resubmissions', allow('faturamento'), h(async (req, res) => {
  const q = listaReapresentacoesSchema.parse(req.query);
  res.json(await tx(req, (db) => listarReapresentacoes(db, req.ctx, q)));
}));
api.post('/resubmissions/:id/complete', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = concluirReapresentacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => concluirReapresentacao(db, req.ctx, id, b)));
}));
api.post('/resubmissions/:id/cancel', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = cancelarReapresentacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => cancelarReapresentacao(db, req.ctx, id, b)));
}));

// Compras (farmácia/almoxarifado): solicitação → aprovação do admin → envio → recebimento com entrada no estoque
api.get('/suppliers', allow('farmacia'), h(async (req, res) => { res.json(await tx(req, (db) => listarFornecedores(db))); }));
api.post('/suppliers', allow('farmacia'), h(async (req, res) => {
  const b = fornecedorSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarFornecedor(db, req.ctx, b)));
}));
api.patch('/suppliers/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fornecedorAtivoSchema.parse(req.body);
  res.json(await tx(req, (db) => ativarFornecedor(db, req.ctx, id, b)));
}));
api.get('/purchase-orders', allow('farmacia'), h(async (req, res) => {
  const q = listaPedidosSchema.parse(req.query);
  res.json(await tx(req, (db) => listarPedidos(db, req.ctx, q)));
}));
api.get('/purchase-orders/suggestion', allow('farmacia'), h(async (req, res) => {   // ADR-700: consumo, agenda, prazo e validade
  const q = pvc.previsaoSchema.parse(req.query);
  res.json(await tx(req, (db) => pvc.sugestaoCompra(db, req.ctx, q)));
}));
api.get('/purchase-orders/:id', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterPedido(db, req.ctx, id)));
}));
api.post('/purchase-orders', allow('farmacia'), h(async (req, res) => {
  const b = pedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarPedido(db, req.ctx, b)));
}));
const acaoPedido = <S extends z.ZodTypeAny>(rota: string, papeis: Parameters<typeof allow>, schema: S,
                                            fn: (db: any, ctx: any, id: string, b: z.infer<S>) => Promise<unknown>) =>
  api.post(`/purchase-orders/:id/${rota}`, allow(...papeis), h(async (req, res) => {
    const id = uuidParam(req);
    const b = schema.parse(req.body ?? {});
    res.json(await tx(req, (db) => fn(db, req.ctx, id, b)));
  }));
acaoPedido('approve', ['admin'], aprovarSchema, aprovarPedido);
acaoPedido('send', ['farmacia'], enviarSchema, enviarPedido);
acaoPedido('receive', ['farmacia'], receberSchema, receberPedido);
acaoPedido('cancel', ['farmacia'], cancelarPedidoSchema, cancelarPedido);

// Contas a pagar (financeiro = papel faturamento): títulos do pedido de compra ou avulsos, pagamento; cancelar é do admin
api.get('/payables', allow('faturamento'), h(async (req, res) => {
  const q = listaTitulosSchema.parse(req.query);
  res.json(await tx(req, (db) => listarTitulos(db, req.ctx, q)));
}));
api.post('/payables', allow('faturamento'), h(async (req, res) => {
  const b = tituloSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lancarTitulo(db, req.ctx, b)));
}));
api.post('/payables/from-order/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = doPedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lancarDoPedido(db, req.ctx, id, b)));
}));
// LGPD (ADR-086): pedidos do titular (recepção registra, admin responde), consentimentos e relatório do titular
api.get('/privacy/requests', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const q = lgpd.listaPedidosSchema.parse(req.query);
  res.json(await tx(req, (db) => lgpd.listarPedidos(db, req.ctx, q)));
}));
api.post('/privacy/requests', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const b = lgpd.pedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lgpd.registrarPedido(db, req.ctx, b)));
}));
api.get('/privacy/requests/:id', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lgpd.verPedido(db, req.ctx, id)));
}));
api.post('/privacy/requests/:id/answer', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lgpd.respostaSchema.parse(req.body);
  res.json(await tx(req, (db) => lgpd.responderPedido(db, req.ctx, id, b)));
}));
api.get('/privacy/patients/:prontuario/consents', allow('recepcao', 'faturamento'), h(async (req, res) => {
  res.json(await tx(req, (db) => lgpd.consentimentos(db, String(req.params.prontuario))));
}));
api.post('/privacy/patients/:prontuario/consents', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const b = lgpd.consentimentoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lgpd.registrarConsentimento(db, req.ctx, String(req.params.prontuario), b)));
}));
api.get('/privacy/patients/:prontuario/report', allow('admin'), h(async (req, res) => {
  const r = await tx(req, (db) => lgpd.relatorioTitular(db, req.ctx, String(req.params.prontuario)));
  if (req.query.download) res.set('content-disposition', `attachment; filename="dados-titular-${String(req.params.prontuario).replace(/[^\w-]/g, '')}.json"`);
  res.json(r);
}));
// cobrança de particulares (ADR-085): carteira, contatos e promessas, lembrete pelo LigaZap, régua e desconto
api.get('/collections', allow('faturamento'), h(async (req, res) => {
  const q = cob.carteiraSchema.parse(req.query);
  res.json(await tx(req, (db) => cob.carteira(db, req.ctx, q)));
}));
api.post('/collections/reminders', allow('faturamento'), h(async (req, res) => {
  const b = cob.reguaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => cob.regua(db, req.ctx, b)));
}));
api.get('/collections/patients/:prontuario', allow('faturamento', 'recepcao'), h(async (req, res) => {
  res.json(await tx(req, (db) => cob.detalhe(db, req.ctx, String(req.params.prontuario))));
}));
api.post('/collections/patients/:prontuario/contacts', allow('faturamento', 'recepcao'), h(async (req, res) => {
  const b = cob.contatoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cob.registrarContato(db, req.ctx, String(req.params.prontuario), b)));
}));
api.post('/collections/patients/:prontuario/reminder', allow('faturamento', 'recepcao'), h(async (req, res) => {
  res.json(await tx(req, (db) => cob.enviarLembrete(db, req.ctx, String(req.params.prontuario))));
}));
api.post('/financial/:id/discount', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cob.descontoSchema.parse(req.body);
  res.json(await tx(req, (db) => cob.darDesconto(db, req.ctx, id, b)));
}));
// PIX de cobrança (ADR-656): chave do hospital e BR Code copia-e-cola no lembrete/carta/portal
api.get('/pix-billing/settings', allow('faturamento', 'recepcao'), h(async (req, res) => {
  res.json(await tx(req, (db) => pixcob.config(db)));
}));
api.post('/pix-billing/settings', allow('faturamento'), h(async (req, res) => {
  const b = pixcob.configSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pixcob.definir(db, req.ctx, b)));
}));
api.post('/pix-billing/settings/deactivate', allow('faturamento'), h(async (req, res) => {
  res.json(await tx(req, (db) => pixcob.desativar(db, req.ctx)));
}));
// Acordo de parcelamento (ADR-657)
api.get('/collections/patients/:prontuario/agreement', allow('faturamento', 'recepcao'), h(async (req, res) => {
  res.json(await tx(req, (db) => cob.verAcordo(db, req.ctx, String(req.params.prontuario))));
}));
api.post('/collections/patients/:prontuario/agreement', allow('faturamento'), h(async (req, res) => {
  const b = cob.acordoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cob.criarAcordo(db, req.ctx, String(req.params.prontuario), b)));
}));
api.post('/collections/patients/:prontuario/agreement/installments/:n/pay', allow('faturamento'), h(async (req, res) => {
  const n = z.coerce.number().int().min(1).max(36).parse(req.params.n);
  const b = cob.parcelaPagaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => cob.marcarParcela(db, req.ctx, String(req.params.prontuario), n, b)));
}));
api.post('/collections/patients/:prontuario/agreement/cancel', allow('faturamento'), h(async (req, res) => {
  const b = cob.cancelarAcordoSchema.parse(req.body);
  res.json(await tx(req, (db) => cob.cancelarAcordo(db, req.ctx, String(req.params.prontuario), b)));
}));
// DMED (ADR-084): responsável financeiro do paciente, prévia do ano e arquivo do PGD
api.get('/patients/by-record/:prontuario/payer', allow('recepcao', 'faturamento'), h(async (req, res) => {
  res.json(await tx(req, (db) => dmed.verResponsavel(db, String(req.params.prontuario))));
}));
api.put('/patients/by-record/:prontuario/payer', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const b = dmed.responsavelSchema.parse(req.body);
  res.json(await tx(req, (db) => dmed.definirResponsavel(db, req.ctx, String(req.params.prontuario), b)));
}));
api.delete('/patients/by-record/:prontuario/payer', allow('recepcao', 'faturamento'), h(async (req, res) => {
  res.json(await tx(req, (db) => dmed.removerResponsavel(db, req.ctx, String(req.params.prontuario))));
}));
api.get('/dmed', allow('faturamento'), h(async (req, res) => {
  const { ano } = dmed.anoSchema.parse(req.query);
  res.json(await tx(req, (db) => dmed.previa(db, req.ctx, ano)));
}));
api.post('/dmed/file', allow('faturamento'), h(async (req, res) => {
  const b = dmed.arquivoSchema.parse(req.body);
  const out = await tx(req, (db) => dmed.arquivo(db, req.ctx, b));
  res.set('content-type', 'text/plain; charset=iso-8859-1').set('content-disposition', `attachment; filename="${out.nome}"`)
     .set('x-total-responsaveis', String(out.responsaveis)).set('x-sha256', out.sha256).send(out.conteudo);
}));
// NFS-e (ADR-087): DPS montada aqui, emitida no Emissor Nacional; número e chave voltam para cá
api.get('/nfse/config', allow('faturamento'), h(async (req, res) => { res.json(await tx(req, (db) => nfse.verConfig(db, req.ctx))); }));
api.put('/nfse/config', allow('admin'), h(async (req, res) => {
  const b = nfse.configSchema.parse(req.body);
  res.json(await tx(req, (db) => nfse.salvarConfig(db, req.ctx, b)));
}));
api.get('/nfse', allow('faturamento'), h(async (req, res) => {
  const q = nfse.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => nfse.listar(db, req.ctx, q)));
}));
api.post('/nfse', allow('faturamento'), h(async (req, res) => {
  const b = nfse.gerarSchema.parse(req.body);
  const out = await tx(req, (db) => nfse.gerar(db, req.ctx, b));
  res.status(out.simulacao ? 200 : 201).json(out);
}));
api.get('/nfse/book', allow('faturamento'), h(async (req, res) => {
  const { mes } = nfse.mesSchema.parse(req.query);
  const out = await tx(req, (db) => nfse.livro(db, req.ctx, mes));
  res.set('content-type', 'text/csv; charset=utf-8').set('content-disposition', `attachment; filename="${out.nome}"`)
     .set('x-total-notas', String(out.notas)).send(out.conteudo);
}));
api.get('/nfse/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => nfse.ver(db, req.ctx, id)));
}));
api.post('/nfse/:id/issued', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = nfse.emitidaSchema.parse(req.body);
  res.json(await tx(req, (db) => nfse.registrarEmissao(db, req.ctx, id, b)));
}));
api.post('/nfse/:id/cancel', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = nfse.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => nfse.cancelar(db, req.ctx, id, b)));
}));
// escala de plantão (ADR-088): o admin monta a escala; a equipe consulta; o faturamento fecha o mês
const VE_ESCALA = ['recepcao', 'farmacia', 'faturamento'] as const;
api.get('/duty/setup', allow(...VE_ESCALA), h(async (req, res) => { res.json(await tx(req, (db) => esc.cadastro(db))); }));
api.post('/duty/sectors', allow('admin'), h(async (req, res) => {
  const b = esc.setorSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => esc.criarSetor(db, req.ctx, b)));
}));
api.patch('/duty/sectors/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = esc.editarSetorSchema.parse(req.body);
  res.json(await tx(req, (db) => esc.editarSetor(db, req.ctx, id, b)));
}));
api.post('/duty/shift-types', allow('admin'), h(async (req, res) => {
  const b = esc.turnoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => esc.criarTurno(db, req.ctx, b)));
}));
api.patch('/duty/shift-types/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = esc.editarTurnoSchema.parse(req.body);
  res.json(await tx(req, (db) => esc.editarTurno(db, req.ctx, id, b)));
}));
api.put('/duty/requirements', allow('admin'), h(async (req, res) => {
  const b = esc.coberturaSchema.parse(req.body);
  res.json(await tx(req, (db) => esc.definirCobertura(db, req.ctx, b)));
}));
api.get('/duty', allow(...VE_ESCALA), h(async (req, res) => {
  const q = esc.escalaQuerySchema.parse(req.query);
  res.json(await tx(req, (db) => esc.escala(db, req.ctx, q)));
}));
api.get('/duty/now', allow(...VE_ESCALA), h(async (req, res) => { res.json(await tx(req, (db) => esc.agora(db, req.ctx))); }));
api.post('/duty/shifts', allow('admin'), h(async (req, res) => {
  const b = esc.escalarSchema.parse(req.body);
  const out = await tx(req, (db) => esc.escalar(db, req.ctx, b));
  res.status(out.simulacao ? 200 : 201).json(out);
}));
api.post('/duty/shifts/confirm', allow('admin'), h(async (req, res) => {
  const b = esc.confirmarSchema.parse(req.body);
  res.json(await tx(req, (db) => esc.confirmar(db, req.ctx, b)));
}));
api.post('/duty/shifts/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = esc.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => esc.cancelar(db, req.ctx, id, b)));
}));
api.post('/duty/shifts/:id/swap', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = esc.trocaSchema.parse(req.body);
  res.json(await tx(req, (db) => esc.trocar(db, req.ctx, id, b)));
}));
api.post('/duty/shifts/:id/exchange', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = esc.permutaSchema.parse(req.body);
  res.json(await tx(req, (db) => esc.permutar(db, req.ctx, id, b)));
}));
api.get('/duty/closings', allow('faturamento'), h(async (req, res) => {
  const q = esc.fechamentosQuerySchema.parse(req.query);
  res.json(await tx(req, (db) => esc.listarFechamentos(db, q)));
}));
api.post('/duty/closings', allow('faturamento'), h(async (req, res) => {
  const b = esc.fechamentoSchema.parse(req.body);
  const out = await tx(req, (db) => esc.fechar(db, req.ctx, b));
  res.status(out.simulacao ? 200 : 201).json(out);
}));
api.post('/duty/closings/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = esc.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => esc.cancelarFechamento(db, req.ctx, id, b)));
}));
// teleconsulta (ADR-089): a recepção transforma a consulta e envia o link; o médico entra e encerra
const baseLink = (req: Request) => process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
api.get('/telehealth/config', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => tele.verConfig(db, req.ctx))); }));
api.put('/telehealth/config', allow('admin'), h(async (req, res) => {
  const b = tele.configSchema.parse(req.body);
  res.json(await tx(req, (db) => tele.salvarConfig(db, req.ctx, b)));
}));
api.get('/telehealth', allow(...STAFF), h(async (req, res) => {
  const q = tele.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => tele.listar(db, req.ctx, q)));
}));
api.post('/telehealth', allow('recepcao'), h(async (req, res) => {
  const b = tele.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tele.criar(db, req.ctx, b, baseLink(req))));
}));
api.get('/telehealth/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tele.ver(db, id)));
}));
api.post('/telehealth/:id/link', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tele.reenviar(db, req.ctx, id, baseLink(req))));
}));
api.post('/telehealth/:id/start', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tele.iniciar(db, req.ctx, id)));
}));
api.post('/telehealth/:id/end', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tele.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => tele.encerrar(db, req.ctx, id, b)));
}));
api.post('/telehealth/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tele.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => tele.cancelar(db, req.ctx, id, b)));
}));

// Portal do paciente (ADR-090): link pessoal sem senha; a recepção gera pelo prontuário e o agente pelo telefone da conversa
api.post('/portal/links', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const b = portalSvc.linkSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => portalSvc.gerarLink(db, req.ctx, b, baseLink(req))));
}));
api.get('/portal/links', allow(...STAFF), h(async (req, res) => {
  const q = portalSvc.listaLinksSchema.parse(req.query);
  res.json(await tx(req, (db) => portalSvc.listarLinks(db, q)));
}));
api.post('/portal/links/:id/revoke', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = portalSvc.revogarSchema.parse(req.body);
  res.json(await tx(req, (db) => portalSvc.revogarLink(db, req.ctx, id, b)));
}));

// Assinatura eletrônica de documentos pelo paciente (ADR-091)
api.get('/signature/templates', allow(...STAFF), h(async (req, res) => {
  const q = assSvc.listaModelosSchema.parse(req.query);
  res.json(await tx(req, (db) => assSvc.listarModelos(db, q)));
}));
api.post('/signature/templates', allow('admin'), h(async (req, res) => {
  const b = assSvc.modeloSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => assSvc.criarModelo(db, req.ctx, b)));
}));
api.patch('/signature/templates/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = assSvc.editarModeloSchema.parse(req.body);
  res.json(await tx(req, (db) => assSvc.editarModelo(db, req.ctx, id, b)));
}));
api.get('/signatures', allow(...STAFF), h(async (req, res) => {
  const q = assSvc.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => assSvc.listar(db, q)));
}));
api.post('/signatures', allow('recepcao'), h(async (req, res) => {
  const b = assSvc.solicitarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => assSvc.solicitar(db, req.ctx, b, baseLink(req))));
}));
api.get('/signatures/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => assSvc.ver(db, id)));
}));
api.get('/signatures/:id/receipt', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const c = await tx(req, (db) => assSvc.comprovante(db, req.ctx, id));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="${c.nome}"`);
  res.send(c.html);
}));
api.post('/signatures/:id/link', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => assSvc.reenviar(db, req.ctx, id, baseLink(req))));
}));
api.post('/signatures/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = assSvc.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => assSvc.cancelar(db, req.ctx, id, b)));
}));
// recebíveis de cartão: maquininhas (admin cadastra) e agenda de recebíveis (ADR-082)
api.get('/card/acquirers', allow('faturamento', 'recepcao'), h(async (req, res) => { res.json(await tx(req, (db) => car.listarMaquininhas(db))); }));
api.post('/card/acquirers', allow('admin'), h(async (req, res) => {
  const b = car.maquininhaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => car.criarMaquininha(db, req.ctx, b)));
}));
api.patch('/card/acquirers/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = car.editarMaquininhaSchema.parse(req.body);
  res.json(await tx(req, (db) => car.editarMaquininha(db, req.ctx, id, b)));
}));
api.get('/card/receivables', allow('faturamento'), h(async (req, res) => {
  const q = car.listaRecebiveisSchema.parse(req.query);
  res.json(await tx(req, (db) => car.listarRecebiveis(db, req.ctx, q)));
}));
// antecipação de recebíveis (ADR-083): simular/criar, listar, cancelar a que ainda não foi creditada
api.get('/card/advances', allow('faturamento'), h(async (req, res) => {
  const q = car.listaAntecipacoesSchema.parse(req.query);
  res.json(await tx(req, (db) => car.listarAntecipacoes(db, req.ctx, q)));
}));
api.post('/card/advances', allow('faturamento'), h(async (req, res) => {
  const b = car.antecipacaoSchema.parse(req.body);
  const r = await tx(req, (db) => car.antecipar(db, req.ctx, b));
  res.status(r.simulacao ? 200 : 201).json(r);
}));
api.post('/card/advances/:id/cancel', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = car.cancelarAntecipacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => car.cancelarAntecipacao(db, req.ctx, id, b)));
}));
// conferência das vendas da adquirente (ADR-092): importa o relatório da maquininha e confere com as vendas do sistema
api.post('/card/sales/imports', allow('faturamento'), h(async (req, res) => {
  const b = vad.importarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => vad.importar(db, req.ctx, b)));
}));
api.get('/card/sales/imports', allow('faturamento'), h(async (req, res) => {
  const q = vad.listaImportsSchema.parse(req.query);
  res.json(await tx(req, (db) => vad.listarImportacoes(db, q)));
}));
api.post('/card/sales/imports/:id/undo', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = vad.desfazerSchema.parse(req.body);
  res.json(await tx(req, (db) => vad.desfazerImportacao(db, req.ctx, id, b)));
}));
api.get('/card/sales/reconciliation', allow('faturamento'), h(async (req, res) => {
  const q = vad.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => vad.relatorio(db, req.ctx, q)));
}));
api.post('/card/sales/reconciliation', allow('faturamento'), h(async (req, res) => {
  const b = vad.periodoSchema.parse(req.body);
  res.json(await tx(req, (db) => vad.reconferir(db, req.ctx, b)));
}));
api.post('/card/sales/lines/:id/resolve', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = vad.resolverSchema.parse(req.body);
  res.json(await tx(req, (db) => vad.resolver(db, req.ctx, id, b)));
}));
// retenções na fonte das notas de serviço e guias de recolhimento (ADR-081); antes de /payables/:id
api.get('/payables/withholdings', allow('faturamento'), h(async (req, res) => {
  const q = ret.listaRetencoesSchema.parse(req.query);
  res.json(await tx(req, (db) => ret.listarRetencoes(db, req.ctx, q)));
}));
api.get('/payables/withholdings.csv', allow('faturamento'), h(async (req, res) => {
  const q = ret.listaRetencoesSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.retencoesPagarCsv(db, req.ctx, q.competencia)));
}));
api.post('/payables/withholdings/guides', allow('faturamento'), h(async (req, res) => {
  const b = ret.gerarGuiasSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ret.gerarGuias(db, req.ctx, b)));
}));
api.post('/payables/:id/pay', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pagarSchema.parse(req.body);
  res.json(await tx(req, (db) => pagarTitulo(db, req.ctx, id, b)));
}));
api.post('/payables/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cancelarTituloSchema.parse(req.body);
  res.json(await tx(req, (db) => cancelarTitulo(db, req.ctx, id, b)));
}));

// Retorno de convênio: a receber por convênio e idade, demonstrativos de pagamento (faturamento); estorno é do admin
api.get('/receivables', allow('faturamento'), h(async (req, res) => {
  const q = recebiveisSchema.parse(req.query);
  res.json(await tx(req, (db) => listarRecebiveis(db, req.ctx, q)));
}));
api.get('/insurer-payments', allow('faturamento'), h(async (req, res) => {
  const q = listaRetornosSchema.parse(req.query);
  res.json(await tx(req, (db) => listarRetornos(db, req.ctx, q)));
}));
api.get('/insurer-payments/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterRetorno(db, req.ctx, id)));
}));
api.post('/insurer-payments', allow('faturamento'), h(async (req, res) => {
  const b = retornoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => registrarRetorno(db, req.ctx, b)));
}));
api.post('/insurer-payments/:id/reverse', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = estornoSchema.parse(req.body);
  res.json(await tx(req, (db) => estornarRetorno(db, req.ctx, id, b)));
}));

// Cadastro de convênios (faturamento/admin): convênios e SUS, planos e tabela de cobertura por procedimento
// ------------------------------------------------------------------ TISS: guia SP/SADT e resposta da operadora (ADR-063)
api.get('/tiss/config', allow('faturamento', 'recepcao'), h(async (req, res) => { res.json(await tx(req, (db) => tiss.lerConfig(db))); }));
api.put('/tiss/config', allow('admin'), h(async (req, res) => {
  const b = tiss.configSchema.parse(req.body);
  res.json(await tx(req, (db) => tiss.salvarConfig(db, req.ctx, b)));
}));
api.get('/tiss/pendentes', allow('faturamento', 'recepcao'), h(async (req, res) => {
  const q = z.object({ convenio_id: z.string().uuid().optional() }).parse(req.query);
  res.json(await tx(req, (db) => tiss.pendentes(db, q.convenio_id)));
}));
api.post('/tiss/guias', allow('faturamento', 'recepcao'), h(async (req, res) => {
  const b = tiss.gerarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tiss.gerarGuia(db, req.ctx, b)));
}));
api.get('/tiss/guias', allow('faturamento', 'recepcao'), h(async (req, res) => {
  const q = tiss.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => tiss.listarGuias(db, q)));
}));
api.get('/tiss/guias/:id', allow('faturamento', 'recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tiss.obterGuia(db, id)));
}));
api.get('/tiss/guias/:id/xml', allow('faturamento', 'recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const f = await tx(req, (db) => tiss.xmlDaGuia(db, id));
  res.attachment(f.nome).set('Content-Type', 'application/xml; charset=ISO-8859-1').send(f.corpo);   // attachment() troca o tipo: vem antes
}));
api.post('/tiss/respostas', allow('faturamento', 'recepcao'), h(async (req, res) => {
  const b = tiss.respostaSchema.parse(req.body);
  res.json(await tx(req, (db) => tiss.importarResposta(db, req.ctx, b)));
}));

// lote de faturamento TISS (ADR-064): só faturamento (e admin)
api.get('/tiss/faturamento', allow('faturamento'), h(async (req, res) => {
  const q = tissLotes.prontasSchema.parse(req.query);
  res.json(await tx(req, (db) => tissLotes.contasProntas(db, q)));
}));
api.post('/tiss/lotes', allow('faturamento'), h(async (req, res) => {
  const b = tissLotes.loteSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tissLotes.gerarLote(db, req.ctx, b)));
}));
api.get('/tiss/lotes', allow('faturamento'), h(async (req, res) => {
  const q = tissLotes.lotesSchema.parse(req.query);
  res.json(await tx(req, (db) => tissLotes.listarLotes(db, q)));
}));
api.get('/tiss/lotes/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tissLotes.obterLote(db, id)));
}));
api.get('/tiss/lotes/:id/xml', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const f = await tx(req, (db) => tissLotes.xmlDoLote(db, id));
  res.attachment(f.nome).set('Content-Type', 'application/xml; charset=ISO-8859-1').send(f.corpo);
}));
api.post('/tiss/lotes/:id/protocolo', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tissLotes.protocoloSchema.parse(req.body);
  res.json(await tx(req, (db) => tissLotes.registrarProtocolo(db, req.ctx, id, b)));
}));
api.post('/tiss/lotes/:id/recusa', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tissLotes.recusaSchema.parse(req.body);
  res.json(await tx(req, (db) => tissLotes.registrarRecusa(db, req.ctx, id, b)));
}));
api.post('/tiss/lotes/:id/cancelar', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tissLotes.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => tissLotes.cancelarLote(db, req.ctx, id, b)));
}));
// painel do faturamento de convênios (ADR-067)
api.get('/faturamento/painel', allow('faturamento'), h(async (req, res) => {
  const q = painelFaturamentoSchema.parse(req.query);
  res.json(await tx(req, (db) => painelFaturamento(db, req.ctx, q)));
}));
// exportação em planilha (CSV) das telas financeiras (ADR-071)
const enviarCsv = (res: any, a: { nome: string; csv: string; linhas: number }) =>
  res.set('content-type', 'text/csv; charset=utf-8').set('content-disposition', `attachment; filename="${a.nome}"`)
     .set('cache-control', 'no-store').set('x-total-linhas', String(a.linhas)).send(a.csv);
api.get('/faturamento/painel.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.painelCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.painelCsv(db, req.ctx, q)));
}));
api.get('/faturamento/glosas/analise.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.analiseCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.analiseCsv(db, req.ctx, q)));
}));
api.get('/bank/accounts/:id/statement.csv', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const q = exp.extratoCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.extratoCsv(db, req.ctx, id, q)));
}));
api.get('/accounting/reports/withholdings.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.retencoesCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.retencoesCsv(db, req.ctx, q)));
}));
api.get('/accounting/entries.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.diarioCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.diarioCsv(db, req.ctx, q)));
}));
api.get('/accounting/reports/trial-balance.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.balanceteCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.balanceteCsv(db, req.ctx, q)));
}));
api.get('/accounting/reports/ledger.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.razaoCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.razaoCsv(db, req.ctx, q)));
}));
api.get('/accounting/reports/income.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.dreCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.dreCsv(db, req.ctx, q)));
}));
api.get('/accounting/reports/balance-sheet.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.balancoCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.balancoCsv(db, req.ctx, q)));
}));
// pacote do contador: diário, balancete, DRE, balanço, retenções e banco × contabilidade num ZIP (ADR-079)
api.get('/accounting/package.zip', allow('faturamento'), h(async (req, res) => {
  const q = exp.pacoteSchema.parse(req.query);
  const p = await tx(req, (db) => exp.pacoteContador(db, req.ctx, q));
  res.set('content-type', 'application/zip').set('content-disposition', `attachment; filename="${p.nome}"`).set('cache-control', 'no-store')
     .set('x-total-arquivos', String(p.arquivos)).set('x-avisos', String(p.avisos.length)).send(p.corpo);
}));
// honorários médicos: regras, prévia, apuração com título em contas a pagar e extrato do profissional (ADR-080)
api.get('/honorarios/regras', allow('faturamento'), h(async (req, res) => {
  const q = hon.listaRegrasSchema.parse(req.query);
  res.json(await tx(req, (db) => hon.listarRegras(db, q)));
}));
api.post('/honorarios/regras', allow('faturamento'), h(async (req, res) => {
  const b = hon.regraSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => hon.criarRegra(db, req.ctx, b)));
}));
api.post('/honorarios/regras/:id/encerrar', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = hon.encerrarRegraSchema.parse(req.body);
  res.json(await tx(req, (db) => hon.encerrarRegra(db, req.ctx, id, b)));
}));
api.get('/honorarios/previa', allow('faturamento'), h(async (req, res) => {
  const q = hon.previaSchema.parse(req.query);
  res.json(await tx(req, (db) => hon.previa(db, req.ctx, q)));
}));
api.get('/honorarios/apuracoes', allow('faturamento'), h(async (req, res) => {
  const q = hon.listaApuracoesSchema.parse(req.query);
  res.json(await tx(req, (db) => hon.listarApuracoes(db, q)));
}));
api.post('/honorarios/apuracoes', allow('faturamento'), h(async (req, res) => {
  const b = hon.apurarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => hon.apurar(db, req.ctx, b)));
}));
api.get('/honorarios/apuracoes/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => hon.obterApuracao(db, req.ctx, id)));
}));
api.get('/honorarios/apuracoes/:id/extrato.csv', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  enviarCsv(res, await tx(req, (db) => exp.honorariosCsv(db, req.ctx, id)));
}));
// Repasse por eixo (ADR-637): visão analítica do repasse médico por forma de recebimento e por profissional
api.get('/repasse/eixos', allow('faturamento', 'admin'), h(async (req, res) => {
  const q = rpe.eixosSchema.parse(req.query);
  res.json(await tx(req, (db) => rpe.porEixo(db, req.ctx, q)));
}));
// Hub de dashboards analíticos por área (ADR-638)
api.get('/dashboards/hub', allow('faturamento', 'admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => hubd.hub(db, req.ctx)));
}));
api.post('/honorarios/apuracoes/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = hon.cancelarApuracaoSchema.parse(req.body);
  res.json(await tx(req, (db) => hon.cancelarApuracao(db, req.ctx, id, b)));
}));
// orçamento particular (ADR-094): recepção ou faturamento propõe; o paciente aceita pelo link; aceito, vira agendamento
api.get('/quotes', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const q = orp.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => orp.listar(db, req.ctx, q)));
}));
api.post('/quotes', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const b = orp.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => orp.criar(db, req.ctx, b, baseLink(req))));
}));
api.get('/quotes/:id', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.setHeader('Cache-Control', 'no-store');
  res.json(await tx(req, (db) => orp.ver(db, req.ctx, id)));
}));
api.post('/quotes/:id/link', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.setHeader('Cache-Control', 'no-store');
  res.json(await tx(req, (db) => orp.novoLink(db, req.ctx, id, baseLink(req))));
}));
api.post('/quotes/:id/cancel', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = orp.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => orp.cancelar(db, req.ctx, id, b)));
}));
api.post('/quotes/items/:id/link', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = orp.vincularSchema.parse(req.body);
  res.json(await tx(req, (db) => orp.vincular(db, req.ctx, id, b)));
}));
api.post('/quotes/links/:id/unlink', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = orp.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => orp.desvincular(db, req.ctx, id, b)));
}));

// ---- atestado médico e declaração de comparecimento (ADR-096)
api.get('/medical-documents', allow(...STAFF), h(async (req, res) => {
  const q = atd.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => atd.listar(db, q, req.ctx.timezone)));
}));
api.post('/medical-documents', allow('recepcao'), h(async (req, res) => {
  const b = atd.emitirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => atd.emitir(db, req.ctx, b)));
}));
api.get('/medical-documents/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => atd.ver(db, req.ctx, id)));
}));
api.get('/medical-documents/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const d = await tx(req, (db) => atd.ver(db, req.ctx, id));
  const url = `${baseLink(req)}/verificar/${d.verificacao}`;
  res.type('html').setHeader('Content-Disposition', `attachment; filename="${d.codigo}.html"`);
  res.send(atd.paginaImpressa(d, req.ctx.tenantName, req.ctx.timezone, url));
}));
api.post('/medical-documents/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = atd.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => atd.cancelar(db, req.ctx, id, b)));
}));

// ---- receituário ambulatorial (ADR-097)
api.get('/prescriptions/config', allow(...STAFF), h(async (req, res) => { res.json({ emitente: await tx(req, (db) => rec.verConfig(db)) }); }));
api.put('/prescriptions/config', allow('admin'), h(async (req, res) => {
  const b = rec.configSchema.parse(req.body);
  res.json({ emitente: await tx(req, (db) => rec.salvarConfig(db, req.ctx, b)) });
}));
api.get('/prescriptions', allow(...STAFF), h(async (req, res) => {
  const q = rec.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => rec.listar(db, q)));
}));
api.post('/prescriptions', allow('recepcao'), h(async (req, res) => {
  const b = rec.emitirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rec.emitir(db, req.ctx, b)));
}));
api.get('/prescriptions/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rec.ver(db, id)));
}));
api.get('/prescriptions/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const r = await tx(req, (db) => rec.ver(db, id));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="${r.codigo}.html"`);
  res.send(rec.paginaImpressa(r, req.ctx.tenantName, req.ctx.timezone, `${baseLink(req)}/verificar/${r.verificacao}`));
}));
api.post('/prescriptions/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rec.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => rec.cancelar(db, req.ctx, id, b)));
}));
// ---------------------------------------------------------------- encaminhamento (ADR-101)
api.get('/referrals', allow(...STAFF), h(async (req, res) => {
  const q = encm.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => encm.listar(db, req.ctx, q)));
}));
api.post('/referrals', allow('recepcao'), h(async (req, res) => {
  const b = encm.emitirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => encm.emitir(db, req.ctx, b)));
}));
api.get('/referrals/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => encm.ver(db, req.ctx, id)));
}));
api.get('/referrals/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const r = await tx(req, (db) => encm.ver(db, req.ctx, id));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="${r.codigo}.html"`);
  res.send(encm.paginaImpressa(r, req.ctx.tenantName, req.ctx.timezone, `${baseLink(req)}/verificar/${r.verificacao}`));
}));
api.post('/referrals/:id/counter-referral', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = encm.contrarreferenciaSchema.parse(req.body);
  res.json(await tx(req, (db) => encm.contrarreferir(db, req.ctx, id, b)));
}));
api.post('/referrals/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = encm.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => encm.cancelar(db, req.ctx, id, b)));
}));
// ---------------------------------------------------------------- pedido de exames (ADR-102)
api.get('/exam-requests', allow(...STAFF), h(async (req, res) => {
  const q = pex.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => pex.listar(db, req.ctx, q)));
}));
api.post('/exam-requests', allow('recepcao'), h(async (req, res) => {
  const b = pex.emitirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pex.emitir(db, req.ctx, b)));
}));
api.get('/exam-requests/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pex.ver(db, req.ctx, id)));
}));
api.get('/exam-requests/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const r = await tx(req, (db) => pex.ver(db, req.ctx, id));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="${r.codigo}.html"`);
  res.send(pex.paginaImpressa(r, req.ctx.tenantName, req.ctx.timezone, `${baseLink(req)}/verificar/${r.verificacao}`));
}));
api.post('/exam-requests/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pex.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => pex.cancelar(db, req.ctx, id, b)));
}));
// ---------------------------------------------------------------- relatório médico (ADR-103)
api.get('/medical-reports', allow(...STAFF), h(async (req, res) => {
  const q = rlm.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => rlm.listar(db, req.ctx, q)));
}));
api.post('/medical-reports', allow('recepcao'), h(async (req, res) => {
  const b = rlm.emitirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rlm.emitir(db, req.ctx, b)));
}));
api.get('/medical-reports/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rlm.ver(db, req.ctx, id)));
}));
api.get('/medical-reports/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const r = await tx(req, (db) => rlm.ver(db, req.ctx, id));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="${r.codigo}.html"`);
  res.send(rlm.paginaImpressa(r, req.ctx.tenantName, req.ctx.timezone, `${baseLink(req)}/verificar/${r.verificacao}`));
}));
api.post('/medical-reports/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rlm.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => rlm.cancelar(db, req.ctx, id, b)));
}));
// ---------------------------------------------------------------- quem acessou o prontuário (ADR-692)
api.post('/record-accesses/justify', allow(...STAFF), h(async (req, res) => {
  const b = acpr.justificarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => acpr.justificar(db, req.ctx, b)));
}));
api.get('/record-accesses', allow('admin'), h(async (req, res) => {
  const q = acpr.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => acpr.listar(db, req.ctx, q)));
}));
api.get('/record-accesses/alerts', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, async (db) => ({ alertas: await acpr.alertas(db, req.ctx), regras: await acpr.config(db) })));
}));
api.post('/record-accesses/alerts/review', allow('admin'), h(async (req, res) => {
  const b = acpr.revisarSchema.parse(req.body);
  res.json(await tx(req, (db) => acpr.revisar(db, req.ctx, b)));
}));
api.put('/record-accesses/settings', allow('admin'), h(async (req, res) => {
  const b = acpr.configSchema.parse(req.body);
  res.json(await tx(req, (db) => acpr.salvarConfig(db, req.ctx, b)));
}));
// ---------------------------------------------------------------- importar por planilha (ADR-693)
api.get('/imports', allow('admin'), h(async (req, res) => { res.json(await tx(req, (db) => impo.listar(db))); }));
api.post('/imports', allow('admin'), h(async (req, res) => {
  const b = impo.conferirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => impo.conferir(db, req.ctx, b)));
}));
api.get('/imports/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const q = impo.verSchema.parse(req.query);
  res.json(await tx(req, (db) => impo.ver(db, id, q)));
}));
api.post('/imports/:id/confirm', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = impo.confirmarSchema.parse(req.body);
  res.json(await tx(req, (db) => impo.confirmar(db, req.ctx, id, b)));
}));
api.post('/imports/:id/run', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => impo.continuar(db, req.ctx, id)));
}));
api.post('/imports/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => impo.cancelar(db, req.ctx, id)));
}));
// ---------------------------------------------------------------- médicos encaminhadores e carta de retorno (ADR-694)
api.get('/referring-physicians', allow(...STAFF), h(async (req, res) => {
  const q = encd.relatorioSchema.parse(req.query);
  res.json(await tx(req, (db) => encd.relatorio(db, req.ctx, q)));
}));
api.post('/referring-physicians', allow('recepcao'), h(async (req, res) => {
  const b = encd.medicoCriarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => encd.criar(db, req.ctx, b)));
}));
api.patch('/referring-physicians/:id', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = encd.medicoEditarSchema.parse(req.body);
  res.json(await tx(req, (db) => encd.editar(db, req.ctx, id, b)));
}));
api.get('/patient-referrals', allow(...STAFF), h(async (req, res) => {
  const q = encd.encListaSchema.parse(req.query);
  res.json(await tx(req, (db) => encd.encaminhados(db, req.ctx, q)));
}));
api.post('/patient-referrals', allow('recepcao'), h(async (req, res) => {
  const b = encd.registrarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => encd.registrar(db, req.ctx, b)));
}));
api.post('/patient-referrals/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = encd.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => encd.cancelarEnc(db, req.ctx, id, b)));
}));
api.post('/patient-referrals/:id/letters', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = encd.cartaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => encd.emitirCarta(db, req.ctx, id, b)));
}));
api.get('/referral-letters/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => encd.verCarta(db, req.ctx, id)));
}));
api.get('/referral-letters/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const c = await tx(req, (db) => encd.verCarta(db, req.ctx, id));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="${c.codigo}.html"`);
  res.send(encd.paginaImpressa(c, req.ctx.tenantName, req.ctx.timezone, `${baseLink(req)}/verificar/${c.verificacao}`));
}));
api.post('/referral-letters/:id/sent', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = encd.envioSchema.parse(req.body);
  res.json(await tx(req, (db) => encd.registrarEnvio(db, req.ctx, id, b)));
}));
api.post('/referral-letters/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = encd.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => encd.cancelarCarta(db, req.ctx, id, b)));
}));
// ---------------------------------------------------------------- sumário de alta verificável (ADR-650)
api.get('/discharge-summaries', allow(...STAFF), h(async (req, res) => {
  const q = alta.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => alta.listar(db, req.ctx, q)));
}));
api.post('/discharge-summaries', allow('recepcao'), h(async (req, res) => {
  const b = alta.emitirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => alta.emitir(db, req.ctx, b)));
}));
api.get('/discharge-summaries/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => alta.ver(db, req.ctx, id)));
}));
api.get('/discharge-summaries/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const r = await tx(req, (db) => alta.ver(db, req.ctx, id));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="${r.codigo}.html"`);
  res.send(alta.paginaImpressa(r, req.ctx.tenantName, req.ctx.timezone, `${baseLink(req)}/verificar/${r.verificacao}`));
}));
api.post('/discharge-summaries/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = alta.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => alta.cancelar(db, req.ctx, id, b)));
}));
// ---------------------------------------------------------------- atualização de cadastro pelo portal (ADR-651)
api.get('/patient-update-requests', allow(...STAFF), h(async (req, res) => {
  const q = atcad.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => atcad.listar(db, req.ctx, q)));
}));
api.post('/patient-update-requests/:id/apply', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => atcad.aplicar(db, req.ctx, id)));
}));
api.post('/patient-update-requests/:id/reject', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = atcad.recusarSchema.parse(req.body);
  res.json(await tx(req, (db) => atcad.recusar(db, req.ctx, id, b)));
}));
// ---------------------------------------------------------------- questionário pré-consulta (ADR-100)
api.get('/pre-visits', allow(...STAFF), h(async (req, res) => {
  const q = pre.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => pre.listar(db, req.ctx, q)));
}));
api.get('/pre-visits/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pre.ver(db, id)));
}));
api.put('/pre-visits/:id', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pre.respostasSchema.parse(req.body);
  res.json(await tx(req, (db) => pre.responderPelaRecepcao(db, req.ctx, id, b)));
}));
api.post('/pre-visits/:id/review', allow('recepcao', 'farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pre.revisarSchema.parse(req.body);
  res.json(await tx(req, (db) => pre.revisar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- painel de chamada (ADR-099)
const FRENTE = ['recepcao', 'farmacia'] as const;
api.get('/queue', allow(...STAFF), h(async (req, res) => {
  const q = ch.filaSchema.parse(req.query);
  // pronto para chamar (ADR-610): o que trava o atendimento de cada senha que ainda vai ser chamada
  res.json(await tx(req, async (db) => { const f = await ch.fila(db, req.ctx, q); return { ...f, senhas: await fch.comPendencias(db, req.ctx, f.senhas) }; }));
}));
api.post('/queue/tickets', allow('recepcao'), h(async (req, res) => {
  const b = ch.chegadaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ch.chegada(db, req.ctx, b)));
}));
api.post('/queue/next', allow(...FRENTE), h(async (req, res) => {
  const b = ch.proximoSchema.parse(req.body);
  res.json(await tx(req, async (db) => { const r: any = await ch.proximo(db, req.ctx, b); return r?.agendamento ? (await fch.comPendencias(db, req.ctx, [r]))[0] : r; }));
}));
api.post('/queue/tickets/:id/call', allow(...FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ch.chamarSchema.parse(req.body ?? {});
  res.json(await tx(req, async (db) => { const r: any = await ch.chamar(db, req.ctx, id, b); return r?.agendamento ? (await fch.comPendencias(db, req.ctx, [r]))[0] : r; }));
}));
api.post('/queue/tickets/:id/start', allow(...FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ch.iniciar(db, req.ctx, id)));
}));
api.post('/queue/tickets/:id/open', allow(...FRENTE), h(async (req, res) => {   // consultório ágil (ADR-660): chamar/iniciar e abrir a ficha num passo
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ch.abrir(db, req.ctx, id)));
}));
api.post('/queue/tickets/:id/absent', allow(...FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ch.ausente(db, req.ctx, id)));
}));
api.post('/queue/tickets/:id/requeue', allow(...FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ch.voltar(db, req.ctx, id)));
}));
api.post('/queue/tickets/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ch.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => ch.cancelar(db, req.ctx, id, b)));
}));
api.get('/queue/panels', allow('admin'), h(async (req, res) => { res.json(await tx(req, (db) => ch.paineis(db))); }));
api.post('/queue/panels', allow('admin'), h(async (req, res) => {
  const b = ch.painelSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ch.criarPainel(db, req.ctx, b, baseLink(req))));
}));
api.post('/queue/panels/:id/self-checkin', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ch.painelChegadaSchema.parse(req.body);
  res.json(await tx(req, (db) => ch.alterarChegada(db, req.ctx, id, b)));
}));
api.post('/queue/tickets/:id/priority', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ch.prioridadeSchema.parse(req.body);
  res.json(await tx(req, (db) => ch.definirPrioridade(db, req.ctx, id, b)));
}));
api.post('/queue/panels/:id/revoke', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ch.revogarPainel(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- diário de sintomas (ADR-105)
api.get('/symptom-reports', allow(...STAFF), h(async (req, res) => {
  const q = ds.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => ds.listar(db, q)));
}));
api.post('/symptom-reports', allow(...FRENTE), h(async (req, res) => {
  const b = ds.relatoEquipeSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ds.relatarPelaEquipe(db, req.ctx, b)));
}));
api.get('/symptom-reports/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ds.ver(db, id)));
}));
api.post('/symptom-reports/:id/contact', allow(...FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ds.contatoSchema.parse(req.body);
  res.json(await tx(req, (db) => ds.registrarContato(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- busca ativa de faltosos (ADR-106)
api.get('/no-shows', allow(...STAFF), h(async (req, res) => {
  const q = ba.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => ba.listar(db, q)));
}));
api.get('/no-shows/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ba.ver(db, id)));
}));
api.post('/no-shows/:id/attempts', allow(...FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ba.tentativaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ba.registrarTentativa(db, req.ctx, id, b)));
}));
api.post('/no-shows/:id/outcome', allow(...FRENTE), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ba.desfechoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ba.registrarDesfecho(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- reunião multidisciplinar (ADR-107)
const RMD = ['recepcao', 'admin'] as const;
api.get('/tumor-boards', allow(...STAFF), h(async (req, res) => {
  const q = rmd.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => rmd.listar(db, q)));
}));
api.post('/tumor-boards', allow(...RMD), h(async (req, res) => {
  const b = rmd.reuniaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rmd.criar(db, req.ctx, b)));
}));
api.get('/tumor-boards/pending', allow(...STAFF), h(async (req, res) => {
  const q = rmd.pendentesSchema.parse(req.query);
  res.json(await tx(req, (db) => rmd.pendentes(db, q)));
}));
api.get('/tumor-boards/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rmd.ver(db, id)));
}));
api.get('/tumor-boards/:id/minutes', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const r = await tx(req, (db) => rmd.ver(db, id));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="ata-${r.codigo}.html"`);
  res.send(rmd.ata(r, req.ctx.tenantName, req.ctx.timezone));
}));
api.post('/tumor-boards/:id/cases', allow(...RMD), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rmd.casoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rmd.incluirCaso(db, req.ctx, id, b)));
}));
api.post('/tumor-boards/:id/start', allow(...RMD), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rmd.abrirSchema.parse(req.body);
  res.json(await tx(req, (db) => rmd.abrir(db, req.ctx, id, b)));
}));
api.post('/tumor-boards/:id/close', allow(...RMD), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rmd.encerrar(db, req.ctx, id)));
}));
api.post('/tumor-boards/:id/cancel', allow(...RMD), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rmd.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => rmd.cancelar(db, req.ctx, id, b)));
}));
api.post('/tumor-board-cases/:id/decision', allow(...RMD), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rmd.decisaoSchema.parse(req.body);
  res.json(await tx(req, (db) => rmd.decidir(db, req.ctx, id, b)));
}));
api.post('/tumor-board-cases/:id/postpone', allow(...RMD), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rmd.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => rmd.adiar(db, req.ctx, id, b)));
}));
api.post('/tumor-board-cases/:id/implementation', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rmd.execucaoSchema.parse(req.body);
  res.json(await tx(req, (db) => rmd.executar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- estadiamento e RHC (ADR-108)
const RHC = ['recepcao', 'admin'] as const;
api.get('/cancer-cases', allow(...STAFF), h(async (req, res) => {
  const q = rhc.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => rhc.listar(db, req.ctx, q)));
}));
api.get('/cancer-cases/indicators', allow(...STAFF), h(async (req, res) => {
  const q = rhc.anoSchema.parse(req.query);
  res.json(await tx(req, (db) => rhc.indicadores(db, req.ctx, q)));
}));
api.get('/cancer-cases/export', allow(...RHC), h(async (req, res) => {
  const q = rhc.anoSchema.parse(req.query);
  const out = await tx(req, (db) => rhc.exportar(db, req.ctx, q));
  res.set('content-type', 'text/csv; charset=utf-8').set('content-disposition', `attachment; filename="${out.nome}"`)
     .set('cache-control', 'no-store').set('x-total-linhas', String(out.linhas)).send(out.csv);
}));
api.post('/cancer-cases', allow(...RHC), h(async (req, res) => {
  const b = rhc.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rhc.criar(db, req.ctx, b)));
}));
api.get('/cancer-cases/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rhc.ver(db, req.ctx, id)));
}));
api.patch('/cancer-cases/:id', allow(...RHC), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rhc.alterarSchema.parse(req.body);
  res.json(await tx(req, (db) => rhc.alterar(db, req.ctx, id, b)));
}));
api.post('/cancer-cases/:id/close', allow(...RHC), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rhc.fechar(db, req.ctx, id)));
}));
api.post('/cancer-cases/:id/reopen', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rhc.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => rhc.reabrir(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- cuidados paliativos (ADR-109)
const PAL = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/palliative', allow(...STAFF), h(async (req, res) => {
  const q = pal.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => pal.listar(db, q)));
}));
api.get('/palliative/patient', allow(...STAFF), h(async (req, res) => {
  const q = pal.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => pal.paciente(db, q)));
}));
api.post('/palliative', allow(...PAL), h(async (req, res) => {
  const b = pal.acompanhamentoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pal.iniciar(db, req.ctx, b)));
}));
api.post('/palliative/assessments', allow(...PAL), h(async (req, res) => {
  const b = pal.avaliacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pal.avaliar(db, req.ctx, b)));
}));
api.post('/palliative/directives', allow(...PAL), h(async (req, res) => {
  const b = pal.diretivaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pal.registrarDiretiva(db, req.ctx, b)));
}));
api.post('/palliative/directives/:id/revoke', allow(...PAL), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pal.revogarSchema.parse(req.body);
  res.json(await tx(req, (db) => pal.revogarDiretiva(db, req.ctx, id, b)));
}));
api.patch('/palliative/:id', allow(...PAL), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pal.alterarSchema.parse(req.body);
  res.json(await tx(req, (db) => pal.alterar(db, req.ctx, id, b)));
}));
api.post('/palliative/:id/close', allow(...PAL), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pal.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => pal.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- conciliação medicamentosa (ADR-110)
const CMD = ['farmacia', 'admin'] as const;
api.get('/med-reconciliations', allow(...STAFF), h(async (req, res) => {
  const q = cmd.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => cmd.listar(db, q)));
}));
api.post('/med-reconciliations', allow(...CMD), h(async (req, res) => {
  const b = cmd.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cmd.criar(db, req.ctx, b)));
}));
api.get('/med-reconciliations/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cmd.ver(db, id)));
}));
api.post('/med-reconciliations/:id/items', allow(...CMD), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cmd.itemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cmd.incluirItem(db, req.ctx, id, b)));
}));
api.post('/med-reconciliations/:id/conclude', allow(...CMD), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cmd.concluirSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => cmd.concluir(db, req.ctx, id, b)));
}));
api.post('/med-reconciliations/:id/cancel', allow(...CMD), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cmd.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => cmd.cancelar(db, req.ctx, id, b)));
}));
api.patch('/med-reconciliation-items/:id', allow(...CMD), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cmd.alterarItemSchema.parse(req.body);
  res.json(await tx(req, (db) => cmd.alterarItem(db, req.ctx, id, b)));
}));
api.post('/med-reconciliation-items/:id/remove', allow(...CMD), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cmd.removerSchema.parse(req.body);
  res.json(await tx(req, (db) => cmd.removerItem(db, req.ctx, id, b)));
}));
api.post('/med-reconciliation-items/:id/response', allow('farmacia', 'recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cmd.respostaSchema.parse(req.body);
  res.json(await tx(req, (db) => cmd.responder(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- farmacovigilância (ADR-111)
const FV_NOTIFICA = ['recepcao', 'farmacia', 'admin'] as const;
const FV = ['farmacia', 'admin'] as const;
api.get('/adverse-reactions', allow(...STAFF), h(async (req, res) => {
  const q = fv.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => fv.listar(db, q)));
}));
api.get('/adverse-reactions/indicators', allow(...STAFF), h(async (req, res) => {
  const q = fv.anoSchema.parse(req.query);
  res.json(await tx(req, (db) => fv.indicadores(db, req.ctx, q)));
}));
api.get('/adverse-reactions/export', allow(...FV), h(async (req, res) => {
  const q = fv.anoSchema.parse(req.query);
  const out = await tx(req, (db) => fv.exportar(db, req.ctx, q));
  res.set('content-type', 'text/csv; charset=utf-8').set('content-disposition', `attachment; filename="${out.nome}"`)
     .set('cache-control', 'no-store').set('x-total-linhas', String(out.linhas)).send(out.csv);
}));
api.post('/adverse-reactions', allow(...FV_NOTIFICA), h(async (req, res) => {
  const b = fv.notificarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => fv.notificar(db, req.ctx, b)));
}));
api.get('/adverse-reactions/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => fv.ver(db, id)));
}));
api.post('/adverse-reactions/:id/assess', allow(...FV), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fv.avaliarSchema.parse(req.body);
  res.json(await tx(req, (db) => fv.avaliar(db, req.ctx, id, b)));
}));
api.post('/adverse-reactions/:id/submit', allow(...FV), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fv.enviarSchema.parse(req.body);
  res.json(await tx(req, (db) => fv.enviar(db, req.ctx, id, b)));
}));
api.post('/adverse-reactions/:id/discard', allow(...FV), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fv.descartarSchema.parse(req.body);
  res.json(await tx(req, (db) => fv.descartar(db, req.ctx, id, b)));
}));
api.post('/adverse-reactions/:id/outcome', allow(...FV_NOTIFICA), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fv.desfechoSchema.parse(req.body);
  res.json(await tx(req, (db) => fv.atualizarDesfecho(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- escalas de risco: Morse e Braden (ADR-112)
const ER = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/risk-assessments', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => er.fila(db)));
}));
api.get('/risk-assessments/patient', allow(...STAFF), h(async (req, res) => {
  const q = er.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => er.doPaciente(db, q)));
}));
api.post('/risk-assessments', allow(...ER), h(async (req, res) => {
  const b = er.avaliarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => er.avaliar(db, req.ctx, b)));
}));
api.post('/risk-followups/:id/close', allow(...ER), h(async (req, res) => {
  const id = uuidParam(req);
  const b = er.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => er.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- cateter de longa permanência (ADR-113)
const CVC = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/vascular-devices', allow(...STAFF), h(async (req, res) => {
  const q = cvc.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => cvc.listar(db, q)));
}));
api.post('/vascular-devices', allow(...CVC), h(async (req, res) => {
  const b = cvc.implanteSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cvc.implantar(db, req.ctx, b)));
}));
api.get('/vascular-devices/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cvc.ver(db, id)));
}));
api.post('/vascular-devices/:id/events', allow(...CVC), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cvc.registroSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cvc.registrar(db, req.ctx, id, b)));
}));
api.post('/vascular-devices/:id/remove', allow(...CVC), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cvc.retiradaSchema.parse(req.body);
  res.json(await tx(req, (db) => cvc.retirar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- pesquisa clínica (ADR-114)
const PQC = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/clinical-trials', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => pqc.listar(db, req.ctx)));
}));
api.post('/clinical-trials', allow('admin'), h(async (req, res) => {
  const b = pqc.estudoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pqc.criar(db, req.ctx, b)));
}));
api.get('/clinical-trials/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pqc.ver(db, req.ctx, id)));
}));
api.post('/clinical-trials/:id/status', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pqc.situacaoEstudoSchema.parse(req.body);
  res.json(await tx(req, (db) => pqc.mudarSituacao(db, req.ctx, id, b)));
}));
api.post('/clinical-trials/:id/screenings', allow(...PQC), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pqc.triagemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pqc.triar(db, req.ctx, id, b)));
}));
api.post('/trial-visits/:id', allow(...PQC), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pqc.visitaSchema.parse(req.body);
  res.json(await tx(req, (db) => pqc.registrarVisita(db, req.ctx, id, b)));
}));
api.post('/trial-participants/:id/adverse-events', allow(...PQC), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pqc.eventoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pqc.registrarEvento(db, req.ctx, id, b)));
}));
api.post('/trial-adverse-events/:id/report', allow(...PQC), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pqc.comunicarSchema.parse(req.body);
  res.json(await tx(req, (db) => pqc.comunicarEvento(db, req.ctx, id, b)));
}));
api.post('/trial-participants/:id/end', allow(...PQC), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pqc.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => pqc.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- oncogenética (ADR-115)
const OGN = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/genetic-assessments', allow(...STAFF), h(async (req, res) => {
  const q = ogn.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => ogn.listar(db, q)));
}));
api.post('/genetic-assessments', allow(...OGN), h(async (req, res) => {
  const b = ogn.triagemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ogn.triar(db, req.ctx, b)));
}));
api.get('/genetic-assessments/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ogn.ver(db, id)));
}));
api.post('/genetic-assessments/:id/refer', allow(...OGN), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ogn.encaminharSchema.parse(req.body);
  res.json(await tx(req, (db) => ogn.encaminhar(db, req.ctx, id, b)));
}));
api.post('/genetic-assessments/:id/counseling', allow(...OGN), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ogn.aconselhamentoSchema.parse(req.body);
  res.json(await tx(req, (db) => ogn.aconselhar(db, req.ctx, id, b)));
}));
api.post('/genetic-assessments/:id/result', allow(...OGN), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ogn.resultadoSchema.parse(req.body);
  res.json(await tx(req, (db) => ogn.registrarResultado(db, req.ctx, id, b)));
}));
api.post('/genetic-assessments/:id/decline', allow(...OGN), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ogn.recusaSchema.parse(req.body);
  res.json(await tx(req, (db) => ogn.recusar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- controle da dor oncológica (ADR-116)
const DOR = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/pain', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dor.fila(db)));
}));
api.get('/pain/patient', allow(...STAFF), h(async (req, res) => {
  const q = dor.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => dor.doPaciente(db, q)));
}));
api.get('/pain/convert', allow(...STAFF), h(async (req, res) => {
  res.json(dor.converter(dor.conversaoSchema.parse(req.query)));
}));
api.post('/pain/plans', allow(...DOR), h(async (req, res) => {
  const b = dor.planoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => dor.prescrever(db, req.ctx, b)));
}));
api.post('/pain/plans/:id/close', allow(...DOR), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dor.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => dor.encerrar(db, req.ctx, id, b)));
}));
api.post('/pain/assessments', allow(...DOR), h(async (req, res) => {
  const b = dor.avaliacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => dor.avaliar(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- sobrevida (ADR-712)
api.get('/survival', allow(...STAFF), h(async (req, res) => {
  const q = sobrevida.curvasSchema.parse(req.query);
  res.json(await tx(req, (db) => sobrevida.curvas(db, req.ctx, q)));
}));
api.get('/survival/overdue', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => sobrevida.semContato(db, req.ctx)));
}));
api.get('/survival/patient', allow(...STAFF), h(async (req, res) => {
  const q = sobrevida.buscaSchema.parse(req.query);
  res.json(await tx(req, (db) => sobrevida.doPaciente(db, req.ctx, q)));
}));
api.post('/survival/cases/:id/contacts', allow(...RHC), h(async (req, res) => {
  const id = uuidParam(req), b = sobrevida.contatoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sobrevida.registrar(db, req.ctx, id, b)));
}));
api.post('/survival/contacts/:id/void', allow(...RHC), h(async (req, res) => {
  const id = uuidParam(req), b = sobrevida.anularSchema.parse(req.body);
  res.json(await tx(req, (db) => sobrevida.anular(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- regulação do SUS (ADR-713)
const REGULA = ['recepcao', 'faturamento', 'admin'] as const;
api.get('/regulation/requests', allow(...REGULA), h(async (req, res) => {
  const q = regulacao.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => regulacao.listar(db, req.ctx, q)));
}));
api.post('/regulation/requests', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = regulacao.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => regulacao.criar(db, req.ctx, b)));
}));
api.post('/regulation/import', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = regulacao.planilhaSchema.parse(req.body);
  res.json(await tx(req, (db) => regulacao.planilha(db, req.ctx, b)));
}));
api.get('/regulation/requests/:id', allow(...REGULA), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => regulacao.ver(db, req.ctx, id)));
}));
api.patch('/regulation/requests/:id', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = regulacao.alterarSchema.parse(req.body);
  res.json(await tx(req, (db) => regulacao.alterar(db, req.ctx, id, b)));
}));
api.put('/regulation/requests/:id/appointment', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = regulacao.vincularSchema.parse(req.body);
  res.json(await tx(req, (db) => regulacao.vincular(db, req.ctx, id, b)));
}));
api.post('/regulation/requests/:id/complete', allow(...REGULA), h(async (req, res) => {
  const id = uuidParam(req), b = regulacao.baixaSchema.parse(req.body);
  res.json(await tx(req, (db) => regulacao.baixa(db, req.ctx, id, b)));
}));
api.post('/regulation/requests/:id/return', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = regulacao.devolverSchema.parse(req.body);
  res.json(await tx(req, (db) => regulacao.devolver(db, req.ctx, id, b)));
}));
api.post('/regulation/requests/:id/reopen', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), b = regulacao.reabrirSchema.parse(req.body);
  res.json(await tx(req, (db) => regulacao.reabrir(db, req.ctx, id, b)));
}));
api.get('/regulation/offers', allow(...REGULA), h(async (req, res) => {
  const q = regulacao.vagasSchema.parse(req.query);
  res.json(await tx(req, (db) => regulacao.vagas(db, req.ctx, q)));
}));
api.put('/regulation/offers', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = regulacao.ofertaSchema.parse(req.body);
  res.json(await tx(req, (db) => regulacao.ofertar(db, req.ctx, b)));
}));
api.post('/regulation/offers/:id/return', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = regulacao.devolverVagasSchema.parse(req.body);
  res.json(await tx(req, (db) => regulacao.devolverVagas(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- cuidador e luto (ADR-714)
const CUIDA = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/family-care/assessments', allow(...CUIDA), h(async (req, res) => {
  res.json(await tx(req, (db) => cuidador.painel(db)));
}));
api.get('/family-care/patient', allow(...CUIDA), h(async (req, res) => {
  const q = cuidador.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => cuidador.doPaciente(db, q)));
}));
api.post('/family-care/assessments', allow(...CUIDA), h(async (req, res) => {
  const b = cuidador.avaliarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cuidador.avaliar(db, req.ctx, b)));
}));
api.post('/family-care/assessments/:id/review', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req), b = cuidador.revisarSchema.parse(req.body);
  res.json(await tx(req, (db) => cuidador.revisar(db, req.ctx, id, b)));
}));
api.get('/family-care/bereavement', allow(...CUIDA), h(async (req, res) => {
  res.json(await tx(req, (db) => cuidador.luto(db, req.ctx)));
}));
api.post('/family-care/bereavement', allow(...CUIDA), h(async (req, res) => {
  const b = cuidador.abrirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cuidador.abrir(db, req.ctx, b)));
}));
api.post('/family-care/bereavement/:id/contacts', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req), b = cuidador.extraSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cuidador.extra(db, req.ctx, id, b)));
}));
api.post('/family-care/bereavement/:id/close', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req), b = cuidador.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => cuidador.encerrar(db, req.ctx, id, b)));
}));
api.post('/family-care/contacts/:id', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req), b = cuidador.contatoSchema.parse(req.body);
  res.json(await tx(req, (db) => cuidador.registrarContato(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- ligação depois da quimioterapia (ADR-715)
api.get('/chemo-calls', allow(...CUIDA), h(async (req, res) => {
  res.json(await tx(req, (db) => ligacaoQt.painel(db)));
}));
api.post('/chemo-calls/:id', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req), b = ligacaoQt.registrarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ligacaoQt.registrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- medicamento de alto custo (ADR-716)
api.get('/drug-access', allow(...STAFF), h(async (req, res) => {
  const q = altoCusto.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => altoCusto.listar(db, req.ctx, q)));
}));
api.get('/drug-access/patient', allow(...STAFF), h(async (req, res) => {
  const q = altoCusto.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => altoCusto.doPaciente(db, req.ctx, q)));
}));
api.post('/drug-access', allow(...CUIDA), h(async (req, res) => {
  const b = altoCusto.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => altoCusto.criar(db, req.ctx, b)));
}));
api.get('/drug-access/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => altoCusto.ver(db, req.ctx, id)));
}));
api.patch('/drug-access/:id', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req), b = altoCusto.editarSchema.parse(req.body);
  res.json(await tx(req, (db) => altoCusto.editar(db, req.ctx, id, b)));
}));
api.post('/drug-access/:id/steps', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req), b = altoCusto.andamentoSchema.parse(req.body);
  res.json(await tx(req, (db) => altoCusto.andamento(db, req.ctx, id, b)));
}));
api.post('/drug-access/:id/moves', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req), b = altoCusto.movimentoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => altoCusto.movimentar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- dose planejada e realizada (ADR-717)
api.get('/dose-intensity', allow(...STAFF), h(async (req, res) => {
  const q = doseQt.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => doseQt.painel(db, req.ctx, q)));
}));
api.get('/dose-intensity/patient', allow(...STAFF), h(async (req, res) => {
  const q = doseQt.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => doseQt.doPaciente(db, req.ctx, q)));
}));
api.post('/dose-intensity/reasons', allow(...CUIDA), h(async (req, res) => {
  const b = doseQt.motivoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => doseQt.registrarMotivo(db, req.ctx, b)));
}));

// ---- resultados que ninguém leu (ADR-718)
api.get('/result-reads', allow(...STAFF), h(async (req, res) => {
  const q = leituraRes.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => leituraRes.listar(db, req.ctx, q)));
}));
api.get('/result-reads/patient', allow(...STAFF), h(async (req, res) => {
  const q = leituraRes.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => leituraRes.doPaciente(db, req.ctx, q)));
}));
api.put('/result-reads/settings', allow('admin'), h(async (req, res) => {
  const b = leituraRes.configSchema.parse(req.body);
  res.json(await tx(req, (db) => leituraRes.configurar(db, req.ctx, b)));
}));
api.post('/result-reads/:tipo/:id/read', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), tipo = leituraRes.tipoSchema.parse(req.params.tipo);
  const b = leituraRes.leituraSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => leituraRes.ler(db, req.ctx, tipo, id, b)));
}));
api.post('/result-reads/:tipo/:id/forward', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), tipo = leituraRes.tipoSchema.parse(req.params.tipo);
  const b = leituraRes.encaminharSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => leituraRes.encaminhar(db, req.ctx, tipo, id, b)));
}));

// ---- aproveitamento de frascos (ADR-719)
api.get('/vial-sharing', allow(...STAFF), h(async (req, res) => {
  const q = frascos.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => frascos.painel(db, req.ctx, q)));
}));
api.get('/vial-sharing/indicators', allow(...STAFF), h(async (req, res) => {
  const q = frascos.indicadorSchema.parse(req.query);
  res.json(await tx(req, (db) => frascos.indicadores(db, req.ctx, q)));
}));
api.put('/vial-sharing/settings', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = frascos.configSchema.parse(req.body);
  res.json(await tx(req, (db) => frascos.configurar(db, req.ctx, b)));
}));
api.post('/vial-sharing/openings', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = frascos.abrirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => frascos.abrir(db, req.ctx, b)));
}));
api.post('/vial-sharing/openings/:id/discard', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = frascos.descarteSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => frascos.descartar(db, req.ctx, id, b)));
}));
api.post('/vial-sharing/bags/:id', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.status(201).json(await tx(req, (db) => frascos.ligarBolsa(db, req.ctx, id)));
}));

// ---- transferência entre hospitais (ADR-720)
api.get('/hospital-transfers', allow(...STAFF), h(async (req, res) => {
  const q = transfHosp.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => transfHosp.listar(db, req.ctx, q)));
}));
api.get('/hospital-transfers/patient', allow(...STAFF), h(async (req, res) => {
  const q = transfHosp.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => transfHosp.doPaciente(db, req.ctx, q)));
}));
api.get('/hospital-transfers/draft', allow('recepcao', 'admin'), h(async (req, res) => {
  const q = transfHosp.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => transfHosp.rascunho(db, req.ctx, q)));
}));
api.post('/hospital-transfers', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = transfHosp.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => transfHosp.criar(db, req.ctx, b)));
}));
api.get('/hospital-transfers/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => transfHosp.ver(db, req.ctx, id)));
}));
api.get('/hospital-transfers/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.type('html').setHeader('Cache-Control', 'no-store').send(await tx(req, (db) => transfHosp.imprimir(db, req.ctx, id)));
}));
api.patch('/hospital-transfers/:id', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = transfHosp.editarSchema.parse(req.body);
  res.json(await tx(req, (db) => transfHosp.editar(db, req.ctx, id, b)));
}));
api.post('/hospital-transfers/:id/steps', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = transfHosp.passoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => transfHosp.passo(db, req.ctx, id, b)));
}));

// ---- preparo para a cirurgia (ADR-721)
// Pós-operatório, aproveitamento do centro cirúrgico e reinternação (ADR-731 a 733)
api.get('/post-op', allow('recepcao', 'admin'), h(async (req, res) => { res.json(await tx(req, (db) => posOp.painel(db))); }));
api.get('/post-op/patient', allow(...STAFF), h(async (req, res) => {
  const q = posOp.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => posOp.doPaciente(db, q)));
}));
api.post('/post-op/calls/:id/action', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = posOp.condutaSchema.parse(req.body);
  res.json(await tx(req, (db) => posOp.conduta(db, req.ctx, id, b)));
}));
api.post('/post-op/:id/calls', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = posOp.registrarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => posOp.registrar(db, req.ctx, id, b)));
}));
api.get('/surgery-performance', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const q = aproveitaCc.mesSchema.parse(req.query);
  res.json(await tx(req, (db) => aproveitaCc.painel(db, req.ctx, q)));
}));
api.post('/surgery-performance/:id/reason', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = aproveitaCc.motivoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => aproveitaCc.registrarMotivo(db, req.ctx, id, b)));
}));
api.get('/readmissions', allow('recepcao', 'admin'), h(async (req, res) => {
  const q = reinterna.mesSchema.parse(req.query);
  res.json(await tx(req, (db) => reinterna.painel(db, req.ctx, q)));
}));
api.post('/readmissions/:id/review', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = reinterna.analiseSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => reinterna.analisar(db, req.ctx, id, b)));
}));

api.get('/surgery-prep', allow(...STAFF), h(async (req, res) => {
  const q = preparoCir.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => preparoCir.listar(db, req.ctx, q)));
}));
api.get('/surgery-prep/patient', allow(...STAFF), h(async (req, res) => {
  const q = preparoCir.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => preparoCir.doPaciente(db, req.ctx, q)));
}));
api.put('/surgery-prep/settings', allow('admin'), h(async (req, res) => {
  const b = preparoCir.configSchema.parse(req.body);
  res.json(await tx(req, (db) => preparoCir.configurar(db, req.ctx, b)));
}));
api.post('/surgery-prep/meds/:id/confirm', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req);
  const b = preparoCir.confirmarSchema.parse(req.body);
  res.json(await tx(req, (db) => preparoCir.confirmar(db, req.ctx, id, b)));
}));
api.post('/surgery-prep/meds/:id/remove', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req);
  const b = preparoCir.retirarSchema.parse(req.body);
  res.json(await tx(req, (db) => preparoCir.retirar(db, req.ctx, id, b)));
}));
api.get('/surgery-prep/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => preparoCir.ver(db, req.ctx, id)));
}));
api.get('/surgery-prep/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.type('html').setHeader('Cache-Control', 'no-store').send(await tx(req, (db) => preparoCir.imprimir(db, req.ctx, id)));
}));
api.post('/surgery-prep/:id/checks', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = preparoCir.checarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => preparoCir.checar(db, req.ctx, id, b)));
}));
api.post('/surgery-prep/:id/meds', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req);
  const b = preparoCir.remedioSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => preparoCir.incluirRemedio(db, req.ctx, id, b)));
}));

// ---- custo do tratamento por paciente (ADR-722)
api.get('/costs/patients', allow('faturamento'), h(async (req, res) => {
  const q = custoPac.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => custoPac.painel(db, req.ctx, q)));
}));
api.get('/costs/patients/detail', allow('faturamento'), h(async (req, res) => {
  const q = custoPac.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => custoPac.doPaciente(db, req.ctx, q)));
}));
api.get('/costs/patients.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.custoPacienteCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.custoPacienteCsv(db, req.ctx, q)));
}));

// ---- serviço social e direitos do paciente (ADR-723)
api.get('/social-work', allow(...CUIDA), h(async (req, res) => {
  const q = social.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => social.listar(db, req.ctx, q)));
}));
api.get('/social-work/patient', allow(...CUIDA), h(async (req, res) => {
  const q = social.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => social.doPaciente(db, req.ctx, q)));
}));
api.post('/social-work/visits', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = social.atendimentoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => social.atender(db, req.ctx, b)));
}));
api.post('/social-work/benefits', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = social.pedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => social.criar(db, req.ctx, b)));
}));
api.get('/social-work/benefits/:id', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => social.ver(db, req.ctx, id)));
}));
api.patch('/social-work/benefits/:id', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = social.editarSchema.parse(req.body);
  res.json(await tx(req, (db) => social.editar(db, req.ctx, id, b)));
}));
api.post('/social-work/benefits/:id/steps', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = social.passoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => social.passo(db, req.ctx, id, b)));
}));

// ---- recolhimento de lote (ADR-724): a farmácia abre e encerra; quem cuida registra o contato
api.get('/lot-recalls', allow(...CUIDA), h(async (req, res) => {
  const q = recolhe.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => recolhe.listar(db, req.ctx, q)));
}));
api.get('/lot-recalls/search', allow('farmacia'), h(async (req, res) => {
  const q = recolhe.procurarSchema.parse(req.query);
  res.json(await tx(req, (db) => recolhe.procurar(db, req.ctx, q)));
}));
api.post('/lot-recalls', allow('farmacia'), h(async (req, res) => {
  const b = recolhe.abrirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => recolhe.abrir(db, req.ctx, b)));
}));
api.get('/lot-recalls/:id', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => recolhe.ver(db, req.ctx, id)));
}));
api.post('/lot-recalls/:id/contacts', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req);
  const b = recolhe.contatoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => recolhe.contatar(db, req.ctx, id, b)));
}));
api.post('/lot-recalls/:id/close', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = recolhe.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => recolhe.encerrar(db, req.ctx, id, b)));
}));
// ---- reabilitação (ADR-725)
api.get('/rehab', allow(...CUIDA), h(async (req, res) => {
  const q = reab.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => reab.listar(db, req.ctx, q)));
}));
api.get('/rehab/patient', allow(...CUIDA), h(async (req, res) => {
  const q = reab.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => reab.doPaciente(db, req.ctx, q)));
}));
api.post('/rehab', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = reab.planoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => reab.abrir(db, req.ctx, b)));
}));
api.get('/rehab/:id', allow(...CUIDA), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => reab.ver(db, req.ctx, id)));
}));
api.post('/rehab/:id/sessions', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = reab.sessaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => reab.sessao(db, req.ctx, id, b)));
}));
api.post('/rehab/sessions/:id/void', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = reab.anularSchema.parse(req.body);
  res.json(await tx(req, (db) => reab.anular(db, req.ctx, id, b)));
}));
api.post('/rehab/:id/reviews', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = reab.reavaliarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => reab.reavaliar(db, req.ctx, id, b)));
}));
api.post('/rehab/:id/close', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = reab.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => reab.encerrar(db, req.ctx, id, b)));
}));
// ---- dimensionamento da enfermagem (ADR-726)
api.get('/nursing-staffing', allow(...CUIDA), h(async (req, res) => {
  res.json(await tx(req, (db) => dimens.painel(db, req.ctx)));
}));
api.get('/nursing-staffing/history', allow(...CUIDA), h(async (req, res) => {
  const q = dimens.historicoSchema.parse(req.query);
  res.json(await tx(req, (db) => dimens.historico(db, req.ctx, q)));
}));
api.post('/nursing-staffing/classifications', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = dimens.classificarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => dimens.classificar(db, req.ctx, b)));
}));
api.put('/nursing-staffing/settings', allow('admin'), h(async (req, res) => {
  const b = dimens.configSchema.parse(req.body);
  res.json(await tx(req, (db) => dimens.configurar(db, req.ctx, b)));
}));
api.put('/nursing-staffing/units', allow('admin'), h(async (req, res) => {
  const b = dimens.unidadeSchema.parse(req.body);
  res.json(await tx(req, (db) => dimens.ligarUnidade(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- qualidade de vida (ADR-711)
api.get('/quality-of-life', allow(...STAFF), h(async (req, res) => {
  res.json({ ...(await tx(req, (db) => qdv.fila(db))), formulario: qdv.formulario() });
}));
api.get('/quality-of-life/patient', allow(...STAFF), h(async (req, res) => {
  const q = qdv.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => qdv.doPaciente(db, q)));
}));
api.post('/quality-of-life', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const b = qdv.equipeSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => qdv.responderEquipe(db, req.ctx, b)));
}));
api.post('/quality-of-life/:id/review', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = qdv.revisarSchema.parse(req.body);
  res.json(await tx(req, (db) => qdv.revisar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- distress psicossocial (ADR-117)
const DT = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/distress', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dt.fila(db, req.ctx)));
}));
api.get('/distress/patient', allow(...STAFF), h(async (req, res) => {
  const q = dt.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => dt.doPaciente(db, q)));
}));
api.post('/distress/screenings', allow(...DT), h(async (req, res) => {
  const b = dt.triagemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => dt.triar(db, req.ctx, b)));
}));
api.post('/distress/screenings/:id/review', allow(...DT), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dt.revisaoSchema.parse(req.body);
  res.json(await tx(req, (db) => dt.revisar(db, req.ctx, id, b)));
}));
api.post('/distress/referrals/:id/attend', allow(...DT), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dt.atendimentoSchema.parse(req.body);
  res.json(await tx(req, (db) => dt.atender(db, req.ctx, id, b)));
}));
api.post('/distress/referrals/:id/decline', allow(...DT), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dt.recusaSchema.parse(req.body);
  res.json(await tx(req, (db) => dt.recusar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- navegação do paciente (ADR-118)
const NAV = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/navigation', allow(...STAFF), h(async (req, res) => {
  const q = nav.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => nav.listar(db, req.ctx, q)));
}));
api.get('/navigation/patient', allow(...STAFF), h(async (req, res) => {
  const q = nav.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => nav.doPaciente(db, req.ctx, q)));
}));
api.get('/navigation/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => nav.ver(db, req.ctx, id)));
}));
api.post('/navigation', allow(...NAV), h(async (req, res) => {
  const b = nav.aberturaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => nav.abrir(db, req.ctx, b)));
}));
api.post('/navigation/:id/milestones', allow(...NAV), h(async (req, res) => {
  const id = uuidParam(req);
  const b = nav.marcoSchema.parse(req.body);
  res.json(await tx(req, (db) => nav.registrarMarco(db, req.ctx, id, b)));
}));
api.post('/navigation/:id/contacts', allow(...NAV), h(async (req, res) => {
  const id = uuidParam(req);
  const b = nav.contatoSchema.parse(req.body);
  res.json(await tx(req, (db) => nav.registrarContato(db, req.ctx, id, b)));
}));
api.post('/navigation/:id/barriers', allow(...NAV), h(async (req, res) => {
  const id = uuidParam(req);
  const b = nav.barreiraSchema.parse(req.body);
  res.json(await tx(req, (db) => nav.registrarBarreira(db, req.ctx, id, b)));
}));
api.post('/navigation-barriers/:id/resolve', allow(...NAV), h(async (req, res) => {
  const id = uuidParam(req);
  const b = nav.resolucaoSchema.parse(req.body);
  res.json(await tx(req, (db) => nav.resolverBarreira(db, req.ctx, id, b)));
}));
api.post('/navigation/:id/close', allow(...NAV), h(async (req, res) => {
  const id = uuidParam(req);
  const b = nav.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => nav.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- oncofertilidade (ADR-119)
const FER = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/fertility', allow(...STAFF), h(async (req, res) => {
  const q = fer.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => fer.listar(db, req.ctx, q)));
}));
api.get('/fertility/patient', allow(...STAFF), h(async (req, res) => {
  const q = fer.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => fer.doPaciente(db, req.ctx, q)));
}));
api.post('/fertility', allow(...FER), h(async (req, res) => {
  const b = fer.aberturaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => fer.abrir(db, req.ctx, b)));
}));
api.post('/fertility/:id/counseling', allow(...FER), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fer.aconselhamentoSchema.parse(req.body);
  res.json(await tx(req, (db) => fer.aconselhar(db, req.ctx, id, b)));
}));
api.post('/fertility/:id/refer', allow(...FER), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fer.encaminhamentoSchema.parse(req.body);
  res.json(await tx(req, (db) => fer.encaminhar(db, req.ctx, id, b)));
}));
api.post('/fertility/:id/preservation', allow(...FER), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fer.preservacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => fer.registrarPreservacao(db, req.ctx, id, b)));
}));
api.post('/fertility/:id/not-done', allow(...FER), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fer.naoRealizadaSchema.parse(req.body);
  res.json(await tx(req, (db) => fer.naoRealizada(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- plano de sobrevivência (ADR-120)
api.get('/survivorship', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => sob.listar(db, req.ctx)));
}));
api.get('/survivorship/late-effects', allow(...STAFF), h(async (req, res) => {
  const q = sob.efeitosSchema.parse(req.query);
  const ag = q.agentes.split(',').map((x) => x.trim()).filter(Boolean);
  const invalidos = ag.filter((a) => !(a in sob.AGENTES));
  if (invalidos.length) throw new AppError(400, 'AGENTE_INVALIDO', `Agente desconhecido: ${invalidos.join(', ')}`);
  res.json({ efeitos: sob.efeitosTardios(ag as (keyof typeof sob.AGENTES)[]) });
}));
api.get('/survivorship/patient', allow(...STAFF), h(async (req, res) => {
  const q = sob.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => sob.doPaciente(db, req.ctx, q)));
}));
api.get('/survivorship/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => sob.ver(db, req.ctx, id)));
}));
api.post('/survivorship', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const b = sob.planoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sob.emitir(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- toxicidade por ciclo (ADR-121)
api.get('/toxicity', allow(...STAFF), h(async (req, res) => {
  const q = tox.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => tox.painel(db, req.ctx, q)));
}));
api.get('/toxicity/patient', allow(...STAFF), h(async (req, res) => {
  const q = tox.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => tox.doPaciente(db, req.ctx, q)));
}));
api.get('/toxicity/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tox.ver(db, req.ctx, id)));
}));
api.post('/toxicity', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const b = tox.avaliacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tox.avaliar(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- consentimento para quimioterapia (ADR-122)
const TCQ = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/chemo-consents', allow(...STAFF), h(async (req, res) => {
  const q = tcq.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => tcq.listar(db, req.ctx, q)));
}));
api.get('/chemo-consents/patient', allow(...STAFF), h(async (req, res) => {
  const q = tcq.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => tcq.doPaciente(db, req.ctx, q)));
}));
api.get('/chemo-consents/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tcq.ver(db, req.ctx, id)));
}));
api.get('/chemo-consents/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const c = await tx(req, (db) => tcq.ver(db, req.ctx, id));
  res.type('html').setHeader('Content-Disposition', `attachment; filename="${c.codigo}.html"`);
  res.send(tcq.paginaImpressa(c, req.ctx.tenantName, req.ctx.timezone));
}));
api.post('/chemo-consents', allow(...TCQ), h(async (req, res) => {
  const b = tcq.emitirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tcq.emitir(db, req.ctx, b, baseLink(req))));
}));
api.post('/chemo-consents/:id/paper-signature', allow(...TCQ), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tcq.papelSchema.parse(req.body);
  res.json(await tx(req, (db) => tcq.assinarPapel(db, req.ctx, id, b)));
}));
api.post('/chemo-consents/:id/revoke', allow(...TCQ), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tcq.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => tcq.revogar(db, req.ctx, id, b)));
}));
api.post('/chemo-consents/:id/cancel', allow(...TCQ), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tcq.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => tcq.cancelar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- rastreamento oncológico (ADR-123)
const RAS = ['recepcao', 'farmacia', 'admin'] as const;
api.get('/screening', allow(...STAFF), h(async (req, res) => {
  const q = ras.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => ras.listar(db, req.ctx, q)));
}));
api.get('/screening/candidates', allow(...STAFF), h(async (req, res) => {
  const q = ras.candidatosSchema.parse(req.query);
  res.json(await tx(req, (db) => ras.candidatos(db, req.ctx, q)));
}));
api.get('/screening/patient', allow(...STAFF), h(async (req, res) => {
  const q = ras.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => ras.doPaciente(db, req.ctx, q)));
}));
api.get('/screening/participants/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ras.ver(db, req.ctx, id)));
}));
api.post('/screening/participants', allow(...RAS), h(async (req, res) => {
  const b = ras.inscricaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ras.inscrever(db, req.ctx, b)));
}));
api.post('/screening/participants/:id/exams', allow(...RAS), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ras.exameSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ras.registrarExame(db, req.ctx, id, b)));
}));
api.post('/screening/participants/:id/close', allow(...RAS), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ras.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => ras.encerrar(db, req.ctx, id, b)));
}));
api.post('/screening/exams/:id/refer', allow(...RAS), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ras.encaminhamentoSchema.parse(req.body);
  res.json(await tx(req, (db) => ras.encaminhar(db, req.ctx, id, b)));
}));
api.post('/screening/exams/:id/resolve', allow(...RAS), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ras.desfechoSchema.parse(req.body);
  res.json(await tx(req, (db) => ras.concluirInvestigacao(db, req.ctx, id, b)));
}));
api.post('/screening/invitations', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = ras.conviteSchema.parse(req.body);
  res.json(await tx(req, (db) => ras.convidar(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- biomarcadores tumorais (ADR-124)
api.get('/biomarkers', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => bio.listar(db, req.ctx)));
}));
api.get('/biomarkers/catalog', allow(...STAFF), h(async (_req, res) => {
  res.json({ biomarcadores: Object.entries(bio.CATALOGO).map(([codigo, c]) => ({ codigo, nome: c.nome, tipo: c.tipo, categorias: c.categorias?.map(([k, n]) => ({ codigo: k, nome: n })) })),
             metodos: bio.METODOS });
}));
api.get('/biomarkers/patient', allow(...STAFF), h(async (req, res) => {
  const q = bio.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => bio.doPaciente(db, req.ctx, q)));
}));
api.post('/biomarkers', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const b = bio.registroSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => bio.registrar(db, req.ctx, b)));
}));
api.post('/biomarkers/:id/invalidate', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = bio.invalidarSchema.parse(req.body);
  res.json(await tx(req, (db) => bio.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- resposta RECIST (ADR-125)
api.get('/recist', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rct.painel(db, req.ctx)));
}));
api.get('/recist/patient', allow(...STAFF), h(async (req, res) => {
  const q = rct.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => rct.doPaciente(db, req.ctx, q)));
}));
api.get('/recist/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rct.ver(db, req.ctx, id)));
}));
api.post('/recist', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = rct.serieSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rct.criar(db, req.ctx, b)));
}));
api.post('/recist/:id/assessments', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rct.reavaliacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rct.reavaliar(db, req.ctx, id, b)));
}));
api.post('/recist/assessments/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rct.invalidarSchema.parse(req.body);
  res.json(await tx(req, (db) => rct.invalidar(db, req.ctx, id, b)));
}));
api.post('/recist/:id/close', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rct.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => rct.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- manipulação de quimioterapia (ADR-126)
api.get('/compounding', allow(...STAFF), h(async (req, res) => {
  const q = mqt.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => mqt.painel(db, req.ctx, q)));
}));
api.get('/compounding/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => mqt.ver(db, req.ctx, id)));
}));
api.get('/compounding/:id/label', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const m = await tx(req, (db) => mqt.ver(db, req.ctx, id));
  const html = mqt.etiqueta(m, req.ctx.tenantName, req.ctx.timezone);
  res.type('html').setHeader('Content-Disposition', `attachment; filename="${m.codigo}.html"`);
  res.send(html);
}));
api.post('/compounding', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = mqt.preparoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => mqt.preparar(db, req.ctx, b)));
}));
api.post('/compounding/:id/release', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = mqt.liberacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => mqt.liberar(db, req.ctx, id, b)));
}));
api.post('/compounding/:id/discard', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = mqt.descarteSchema.parse(req.body);
  res.json(await tx(req, (db) => mqt.descartar(db, req.ctx, id, b)));
}));
api.post('/compounding/:id/return', allow('farmacia', 'admin'), h(async (req, res) => {   // devolução da bolsa não administrada (ADR-665)
  const id = uuidParam(req);
  const b = mqt.devolucaoSchema.parse(req.body);
  res.json(await tx(req, (db) => mqt.devolver(db, req.ctx, id, b)));
}));
api.post('/compounding/:id/reuse', allow('farmacia', 'admin'), h(async (req, res) => {   // reaproveitar a bolsa devolvida (ADR-665)
  const id = uuidParam(req);
  res.json(await tx(req, (db) => mqt.reaproveitar(db, req.ctx, id)));
}));
// Nota técnica do exame para o laudo (ADR-666)
api.get('/exams/:id/tech-notes', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ntx.listar(db, id)));
}));
api.post('/exams/:id/tech-notes', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ntx.notaSchema.parse(req.body);
  res.json(await tx(req, (db) => ntx.registrar(db, req.ctx, id, b)));
}));
// Acesso venoso periférico à beira do leito (ADR-667)
api.get('/vascular-access', allow(...STAFF), h(async (req, res) => {
  const q = avp.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => avp.painel(db, req.ctx, q)));
}));
api.get('/vascular-access/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => avp.ver(db, id)));
}));
api.post('/vascular-access', allow(...STAFF), h(async (req, res) => {
  const b = avp.puncaoSchema.parse(req.body);
  res.json(await tx(req, (db) => avp.puncionar(db, req.ctx, b)));
}));
api.post('/vascular-access/:id/assess', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = avp.avaliacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => avp.avaliar(db, req.ctx, id, b)));
}));
api.post('/vascular-access/:id/remove', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = avp.retiradaSchema.parse(req.body);
  res.json(await tx(req, (db) => avp.retirar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- marcadores tumorais séricos (ADR-127)
api.get('/serum-markers', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => msr.painel(db, req.ctx)));
}));
api.get('/serum-markers/patient', allow(...STAFF), h(async (req, res) => {
  const q = msr.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => msr.doPaciente(db, req.ctx, q)));
}));
api.post('/serum-markers', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = msr.externoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => msr.registrarExterno(db, req.ctx, b)));
}));
api.post('/serum-markers/review', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = msr.cienciaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => msr.registrarCiencia(db, req.ctx, b)));
}));
api.post('/serum-markers/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = msr.invalidarSchema.parse(req.body);
  res.json(await tx(req, (db) => msr.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- linfedema (ADR-128)
api.get('/lymphedema', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => lnf.painel(db, req.ctx)));
}));
api.get('/lymphedema/patient', allow(...STAFF), h(async (req, res) => {
  const q = lnf.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => lnf.doPaciente(db, req.ctx, q)));
}));
api.get('/lymphedema/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lnf.ver(db, req.ctx, id)));
}));
api.post('/lymphedema', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = lnf.casoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lnf.abrir(db, req.ctx, b)));
}));
api.post('/lymphedema/:id/measurements', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lnf.medidaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lnf.medir(db, req.ctx, id, b)));
}));
api.post('/lymphedema/measurements/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lnf.invalidarSchema.parse(req.body);
  res.json(await tx(req, (db) => lnf.invalidar(db, req.ctx, id, b)));
}));
api.post('/lymphedema/:id/refer', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lnf.encaminharSchema.parse(req.body);
  res.json(await tx(req, (db) => lnf.encaminhar(db, req.ctx, id, b)));
}));
api.post('/lymphedema/:id/close', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lnf.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => lnf.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- cardio-oncologia (ADR-129)
api.get('/cardio-oncology', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => cdo.painel(db, req.ctx)));
}));
api.get('/cardio-oncology/patient', allow(...STAFF), h(async (req, res) => {
  const q = cdo.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => cdo.doPaciente(db, req.ctx, q)));
}));
api.get('/cardio-oncology/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cdo.ver(db, req.ctx, id)));
}));
api.post('/cardio-oncology', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = cdo.casoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cdo.abrir(db, req.ctx, b)));
}));
api.post('/cardio-oncology/:id/echos', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cdo.exameSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cdo.registrarExame(db, req.ctx, id, b)));
}));
api.post('/cardio-oncology/echos/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cdo.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => cdo.invalidar(db, req.ctx, id, b)));
}));
api.post('/cardio-oncology/:id/release', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cdo.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => cdo.liberar(db, req.ctx, id, b)));
}));
api.post('/cardio-oncology/:id/close', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cdo.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => cdo.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- risco de trombose: Khorana (ADR-130)
api.get('/khorana', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => kho.painel(db)));
}));
api.get('/khorana/patient', allow(...STAFF), h(async (req, res) => {
  const q = kho.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => kho.doPaciente(db, q)));
}));
api.get('/khorana/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => kho.ver(db, id)));
}));
api.post('/khorana', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = kho.avaliacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => kho.avaliar(db, req.ctx, b)));
}));
api.post('/khorana/:id/decision', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = kho.decisaoSchema.parse(req.body);
  res.json(await tx(req, (db) => kho.decidir(db, req.ctx, id, b)));
}));
api.post('/khorana/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = kho.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => kho.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- profilaxia com G-CSF (ADR-131)
api.get('/gcsf', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => gcs.painel(db)));
}));
api.get('/gcsf/patient', allow(...STAFF), h(async (req, res) => {
  const q = gcs.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => gcs.doPaciente(db, q)));
}));
api.get('/gcsf/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => gcs.ver(db, id)));
}));
api.put('/gcsf/protocols/:id/risk', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = gcs.riscoProtocoloSchema.parse(req.body);
  res.json(await tx(req, (db) => gcs.definirRiscoProtocolo(db, req.ctx, id, b)));
}));
api.post('/gcsf', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = gcs.avaliacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => gcs.avaliar(db, req.ctx, b)));
}));
api.post('/gcsf/:id/decision', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = gcs.decisaoSchema.parse(req.body);
  res.json(await tx(req, (db) => gcs.decidir(db, req.ctx, id, b)));
}));
api.post('/gcsf/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = gcs.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => gcs.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- triagem geriátrica G8 (ADR-132)
api.get('/g8', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => g8.painel(db)));
}));
api.get('/g8/patient', allow(...STAFF), h(async (req, res) => {
  const q = g8.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => g8.doPaciente(db, q)));
}));
api.get('/g8/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => g8.ver(db, id)));
}));
api.post('/g8', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = g8.triagemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => g8.triar(db, req.ctx, b)));
}));
api.post('/g8/:id/refer', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = g8.encaminharSchema.parse(req.body);
  res.json(await tx(req, (db) => g8.encaminhar(db, req.ctx, id, b)));
}));
api.post('/g8/:id/cga', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = g8.agaSchema.parse(req.body);
  res.json(await tx(req, (db) => g8.registrarAga(db, req.ctx, id, b)));
}));
api.post('/g8/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = g8.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => g8.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- hepatite B antes da QT (ADR-133)
api.get('/hbv-screenings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => hbv.painel(db)));
}));
api.get('/hbv-screenings/patient', allow(...STAFF), h(async (req, res) => {
  const q = hbv.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => hbv.doPaciente(db, q)));
}));
api.get('/hbv-screenings/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => hbv.ver(db, id)));
}));
api.post('/hbv-screenings', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = hbv.triagemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => hbv.triar(db, req.ctx, b)));
}));
api.post('/hbv-screenings/:id/decision', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = hbv.decisaoSchema.parse(req.body);
  res.json(await tx(req, (db) => hbv.decidir(db, req.ctx, id, b)));
}));
api.post('/hbv-screenings/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = hbv.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => hbv.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- síndrome de lise tumoral (ADR-134)
api.get('/tumor-lysis', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => slt.painel(db)));
}));
api.get('/tumor-lysis/patient', allow(...STAFF), h(async (req, res) => {
  const q = slt.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => slt.doPaciente(db, q)));
}));
api.get('/tumor-lysis/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => slt.ver(db, id)));
}));
api.post('/tumor-lysis', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = slt.avaliacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => slt.avaliar(db, req.ctx, b)));
}));
api.post('/tumor-lysis/:id/plan', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = slt.planoSchema.parse(req.body);
  res.json(await tx(req, (db) => slt.planejar(db, req.ctx, id, b)));
}));
api.post('/tumor-lysis/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = slt.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => slt.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- risco emetogênico e antiemético (ADR-135)
api.get('/antiemetics', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => aem.painel(db)));
}));
api.get('/antiemetics/patient', allow(...STAFF), h(async (req, res) => {
  const q = aem.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => aem.doPaciente(db, q)));
}));
api.get('/antiemetics/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => aem.ver(db, id)));
}));
api.put('/antiemetics/protocols/:id/risk', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = aem.riscoProtocoloSchema.parse(req.body);
  res.json(await tx(req, (db) => aem.definirRiscoProtocolo(db, req.ctx, id, b)));
}));
api.post('/antiemetics', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = aem.esquemaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => aem.registrar(db, req.ctx, b)));
}));
api.post('/antiemetics/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = aem.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => aem.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- proteção óssea (ADR-136)
api.get('/bone-agents', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => oss.painel(db, req.ctx)));
}));
api.get('/bone-agents/patient', allow(...STAFF), h(async (req, res) => {
  const q = oss.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => oss.doPaciente(db, req.ctx, q)));
}));
api.get('/bone-agents/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => oss.ver(db, req.ctx, id)));
}));
api.post('/bone-agents', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = oss.cursoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => oss.abrir(db, req.ctx, b)));
}));
api.post('/bone-agents/:id/doses', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = oss.doseSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => oss.aplicar(db, req.ctx, id, b)));
}));
api.post('/bone-agents/doses/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = oss.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => oss.invalidar(db, req.ctx, id, b)));
}));
api.post('/bone-agents/:id/suspend', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = oss.suspenderSchema.parse(req.body);
  res.json(await tx(req, (db) => oss.suspender(db, req.ctx, id, b)));
}));
api.post('/bone-agents/:id/resume', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = oss.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => oss.retomar(db, req.ctx, id, b)));
}));
api.post('/bone-agents/:id/close', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = oss.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => oss.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- imunoterapia: eventos imunomediados (ADR-137)
api.get('/irae', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ira.painel(db)));
}));
api.get('/irae/patient', allow(...STAFF), h(async (req, res) => {
  const q = ira.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => ira.doPaciente(db, q)));
}));
api.get('/irae/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ira.ver(db, id)));
}));
api.post('/irae', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = ira.eventoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ira.registrar(db, req.ctx, b)));
}));
api.post('/irae/:id/resolve', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ira.resolucaoSchema.parse(req.body);
  res.json(await tx(req, (db) => ira.resolver(db, req.ctx, id, b)));
}));
api.post('/irae/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ira.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => ira.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- ECG com QTc (ADR-138)
api.get('/qtc', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => qtc.painel(db)));
}));
api.get('/qtc/patient', allow(...STAFF), h(async (req, res) => {
  const q = qtc.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => qtc.doPaciente(db, q)));
}));
api.get('/qtc/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => qtc.ver(db, id)));
}));
api.post('/qtc', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = qtc.ecgSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => qtc.registrar(db, req.ctx, b)));
}));
api.post('/qtc/:id/release', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = qtc.liberacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => qtc.liberar(db, req.ctx, id, b)));
}));
api.post('/qtc/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = qtc.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => qtc.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- profilaxia anti-infecciosa (ADR-139)
api.get('/infection-prophylaxis', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => pai.painel(db)));
}));
api.get('/infection-prophylaxis/patient', allow(...STAFF), h(async (req, res) => {
  const q = pai.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => pai.doPaciente(db, q)));
}));
api.get('/infection-prophylaxis/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pai.ver(db, id)));
}));
api.post('/infection-prophylaxis', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = pai.planoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pai.registrar(db, req.ctx, b)));
}));
api.post('/infection-prophylaxis/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pai.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => pai.invalidar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- dessensibilização (ADR-140)
api.get('/desensitization', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dss.painel(db)));
}));
api.get('/desensitization/patient', allow(...STAFF), h(async (req, res) => {
  const q = dss.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => dss.doPaciente(db, q)));
}));
api.get('/desensitization/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => dss.ver(db, id)));
}));
api.post('/desensitization', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = dss.planoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => dss.planejar(db, req.ctx, b)));
}));
api.post('/desensitization/:id/sessions', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dss.sessaoSchema.parse(req.body);
  res.json(await tx(req, (db) => dss.registrarSessao(db, req.ctx, id, b)));
}));
api.post('/desensitization/sessions/:id/invalidate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dss.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => dss.invalidarSessao(db, req.ctx, id, b)));
}));
api.post('/desensitization/:id/close', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dss.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => dss.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- plano de ciclos de QT (ADR-141)
api.get('/chemo-cycles', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => cqt.painel(db)));
}));
api.get('/chemo-cycles/patient', allow(...STAFF), h(async (req, res) => {
  const q = cqt.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => cqt.doPaciente(db, q)));
}));
api.put('/chemo-cycles/protocols/:id/schedule', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cqt.protocoloSchema.parse(req.body);
  res.json(await tx(req, (db) => cqt.definirProtocolo(db, req.ctx, id, b)));
}));
api.get('/chemo-cycles/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cqt.ver(db, id)));
}));
api.post('/chemo-cycles', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = cqt.planoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cqt.criar(db, req.ctx, b)));
}));
api.post('/chemo-cycles/:id/postpone', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cqt.adiarSchema.parse(req.body);
  res.json(await tx(req, (db) => cqt.adiar(db, req.ctx, id, b)));
}));
api.post('/chemo-cycles/:id/close', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cqt.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => cqt.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- remarcação em lote (ADR-142)
api.get('/reschedule-batches', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rml.painel(db, req.ctx)));
}));
api.get('/reschedule-batches/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rml.ver(db, req.ctx, id)));
}));
api.post('/reschedule-batches', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = rml.loteSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rml.propor(db, req.ctx, b)));
}));
api.post('/reschedule-batches/:id/confirm', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rml.confirmarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => rml.confirmar(db, req.ctx, id, b)));
}));
api.post('/reschedule-batches/:id/cancel', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rml.cancelar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- risco de falta e confirmação ativa (ADR-143)
api.get('/confirmations', allow(...STAFF), h(async (req, res) => {
  const q = cnf.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => cnf.lista(db, req.ctx, q)));
}));
api.get('/confirmations/:id/calls', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cnf.ligacoes(db, id)));
}));
api.post('/confirmations/:id/calls', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cnf.ligacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cnf.registrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- transporte do paciente (ADR-144)
api.get('/transports', allow(...STAFF), h(async (req, res) => {
  const q = trp.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => trp.painel(db, req.ctx, q)));
}));
api.get('/transports/patient', allow(...STAFF), h(async (req, res) => {
  const q = trp.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => trp.doPaciente(db, req.ctx, q)));
}));
api.get('/transports/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => trp.ver(db, req.ctx, id)));
}));
api.post('/transports', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = trp.pedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => trp.solicitar(db, req.ctx, b)));
}));
api.post('/transports/:id/confirm', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = trp.confirmarSchema.parse(req.body);
  res.json(await tx(req, (db) => trp.confirmar(db, req.ctx, id, b)));
}));
api.post('/transports/:id/done', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => trp.realizar(db, req.ctx, id)));
}));
api.post('/transports/:id/cancel', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = trp.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => trp.cancelar(db, req.ctx, id, b)));
}));
api.post('/transports/:id/move', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = trp.transferirSchema.parse(req.body);
  res.json(await tx(req, (db) => trp.transferir(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- fila cirúrgica (ADR-145)
api.get('/surgical-queue', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => fcr.painel(db, req.ctx)));
}));
api.get('/surgical-queue/patient', allow(...STAFF), h(async (req, res) => {
  const q = fcr.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => fcr.doPaciente(db, req.ctx, q)));
}));
api.get('/surgical-queue/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => fcr.ver(db, req.ctx, id)));
}));
api.post('/surgical-queue', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = fcr.itemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => fcr.incluir(db, req.ctx, b)));
}));
api.post('/surgical-queue/:id/checklist', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fcr.pendenciaSchema.parse(req.body);
  res.json(await tx(req, (db) => fcr.pendencia(db, req.ctx, id, b)));
}));
api.post('/surgical-queue/:id/priority', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fcr.prioridadeSchema.parse(req.body);
  res.json(await tx(req, (db) => fcr.reclassificar(db, req.ctx, id, b)));
}));
api.post('/surgical-queue/:id/schedule', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fcr.agendarSchema.parse(req.body);
  res.json(await tx(req, (db) => fcr.agendar(db, req.ctx, id, b)));
}));
api.post('/surgical-queue/:id/remove', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fcr.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => fcr.retirar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- cotas de vagas por convênio (ADR-146)
api.get('/schedule-quotas', allow(...STAFF), h(async (req, res) => {
  const dias = req.query.dias ? Number(req.query.dias) : undefined;
  res.json(await tx(req, (db) => cta.painel(db, req.ctx, { dias })));
}));
api.post('/schedule-quotas', allow('admin'), h(async (req, res) => {
  const b = cta.cotaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cta.criar(db, req.ctx, b)));
}));
api.post('/schedule-quotas/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cta.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- agendamento recorrente (ADR-147)
api.get('/appointment-series', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ser.painel(db)));
}));
api.get('/appointment-series/patient', allow(...STAFF), h(async (req, res) => {
  const q = ser.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => ser.doPaciente(db, q)));
}));
api.get('/appointment-series/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ser.ver(db, id)));
}));
api.post('/appointment-series', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = ser.serieSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ser.criar(db, req.ctx, b)));
}));
api.post('/appointment-series/:id/change', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ser.alterarSchema.parse(req.body);
  res.json(await tx(req, (db) => ser.alterar(db, req.ctx, id, b)));
}));
api.post('/appointment-series/:id/close', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ser.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => ser.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- overbooking pelo risco de falta (ADR-148)
api.get('/overbooking', allow(...STAFF), h(async (req, res) => {
  const q = ovb.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => ovb.painel(db, req.ctx, q)));
}));
api.post('/overbooking/rules', allow('admin'), h(async (req, res) => {
  const b = ovb.regraSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ovb.criarRegra(db, req.ctx, b)));
}));
api.post('/overbooking/rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ovb.desativarRegra(db, req.ctx, id)));
}));
api.post('/overbooking', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = ovb.encaixeSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ovb.encaixar(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- atendimento em grupo (ADR-149)
api.get('/group-sessions', allow(...STAFF), h(async (req, res) => {
  const q = grp.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => grp.painel(db, req.ctx, q)));
}));
api.get('/group-sessions/patient', allow(...STAFF), h(async (req, res) => {
  const q = grp.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => grp.doPaciente(db, req.ctx, q)));
}));
api.get('/group-sessions/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => grp.ver(db, req.ctx, id)));
}));
api.post('/group-sessions', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = grp.sessaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => grp.criar(db, req.ctx, b)));
}));
api.post('/group-sessions/:id/enroll', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = grp.inscricaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => grp.inscrever(db, req.ctx, id, b)));
}));
api.post('/group-sessions/enrollments/:id/leave', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = grp.saidaSchema.parse(req.body);
  res.json(await tx(req, (db) => grp.sair(db, req.ctx, id, b)));
}));
api.post('/group-sessions/:id/attendance', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = grp.presencaSchema.parse(req.body);
  res.json(await tx(req, (db) => grp.presenca(db, req.ctx, id, b)));
}));
api.post('/group-sessions/:id/cancel', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = grp.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => grp.cancelar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- atraso do profissional (ADR-150)
api.get('/schedule-delays', allow(...STAFF), h(async (req, res) => {
  const q = atr.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => atr.painel(db, req.ctx, q)));
}));
api.post('/schedule-delays', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = atr.atrasoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => atr.registrar(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- indicadores de acesso (ADR-151)
api.get('/access-indicators', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const q = acs.acessoSchema.parse(req.query);
  res.json(await tx(req, (db) => acs.indicadores(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- preferências do paciente (ADR-152)
api.get('/patient-preferences', allow(...STAFF), h(async (req, res) => {
  const q = prf.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => prf.ver(db, req.ctx, q)));
}));
api.put('/patient-preferences', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = prf.prefSchema.parse(req.body);
  res.json(await tx(req, (db) => prf.salvar(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- pedido de encaixe (ADR-153)
api.get('/fit-in-requests', allow(...STAFF), h(async (req, res) => {
  const q = pec.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => pec.lista(db, req.ctx, q)));
}));
api.get('/fit-in-requests/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pec.ver(db, req.ctx, id)));
}));
api.post('/fit-in-requests', allow('api_bot_whatsapp', 'recepcao', 'admin'), h(async (req, res) => {
  const b = pec.pedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pec.criar(db, req.ctx, b)));
}));
// Meu dia: pendências do perfil na tela inicial (ADR-349)
// Leva 4 de interface (ADR-370 a 379)
api.post('/interface-reports', allow(...STAFF), h(async (req, res) => {
  const b = itf4.relatoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => itf4.relatar(db, req.ctx, b)));
}));
api.get('/interface-reports', allow('admin'), h(async (req, res) => {
  const q = itf4.listaRelatosSchema.parse(req.query);
  res.json(await tx(req, (db) => itf4.relatos(db, q)));
}));
api.post('/interface-reports/:id/resolve', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = itf4.resolverRelatoSchema.parse(req.body);
  res.json(await tx(req, (db) => itf4.resolverRelato(db, req.ctx, id, b)));
}));
api.get('/me/interface-reports', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => itf4.meusRelatos(db, req.ctx))); }));   // ADR-689
api.get('/me/activity', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => itf4.minhaAtividade(db, req.ctx))); }));
api.get('/me/sessions', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => itf4.meusAcessos(db, req.ctx))); }));
api.post('/me/sessions/:id/revoke', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => itf4.encerrarAcesso(db, req.ctx, id)));
}));
api.get('/agenda/ocupacao', allow(...STAFF), h(async (req, res) => {
  const q = itf4.ocupacaoSchema.parse(req.query);
  res.json(await tx(req, (db) => itf4.ocupacao(db, req.ctx, q)));
}));
api.get('/appointments/by-protocol/:protocolo', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => itf4.porProtocolo(db, String(req.params.protocolo))));
}));

// Voluntariado, refeitório da equipe e empréstimo de itens (ADR-470 a 479)
const VO = '/support';
api.get(`${VO}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => voluntariado.resumo(db, req.ctx))); }));
api.get(`${VO}/volunteers`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => voluntariado.voluntarios(db, req.ctx))); }));
api.post(`${VO}/volunteers`, allow('admin', 'recepcao'), h(async (req, res) => { const b = voluntariado.voluntarioSchema.parse(req.body); res.status(201).json(await tx(req, (db) => voluntariado.cadastrarVoluntario(db, req.ctx, b))); }));
api.post(`${VO}/volunteers/:id/term`, allow('admin', 'recepcao'), h(async (req, res) => { const id = uuidParam(req); const b = voluntariado.termoSchema.parse(req.body); res.json(await tx(req, (db) => voluntariado.renovarTermo(db, req.ctx, id, b))); }));
api.post(`${VO}/volunteers/:id/deactivate`, allow('admin', 'recepcao'), h(async (req, res) => { const id = uuidParam(req); const b = voluntariado.inativarSchema.parse(req.body); res.json(await tx(req, (db) => voluntariado.inativarVoluntario(db, req.ctx, id, b))); }));
api.get(`${VO}/volunteers/hours`, allow(...STAFF), h(async (req, res) => { const q = voluntariado.horasSchema.parse(req.query); res.json(await tx(req, (db) => voluntariado.horas(db, q))); }));
api.get(`${VO}/shifts`, allow(...STAFF), h(async (req, res) => { const q = voluntariado.listaTurnosSchema.parse(req.query); res.json(await tx(req, (db) => voluntariado.turnos(db, req.ctx, q))); }));
api.post(`${VO}/shifts`, allow('admin', 'recepcao'), h(async (req, res) => { const b = voluntariado.turnoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => voluntariado.criarTurno(db, req.ctx, b))); }));
api.post(`${VO}/shifts/:id/cancel`, allow('admin', 'recepcao'), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => voluntariado.cancelarTurno(db, req.ctx, id))); }));
api.post(`${VO}/shifts/:id/signups`, allow('admin', 'recepcao'), h(async (req, res) => { const id = uuidParam(req); const b = voluntariado.inscreverSchema.parse(req.body); res.status(201).json(await tx(req, (db) => voluntariado.inscrever(db, req.ctx, id, b))); }));
api.post(`${VO}/signups/:id/attendance`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = voluntariado.presencaSchema.parse(req.body); res.json(await tx(req, (db) => voluntariado.presenca(db, req.ctx, id, b))); }));
api.get(`${VO}/meals`, allow(...STAFF), h(async (req, res) => { const q = voluntariado.painelSchema.parse(req.query); res.json(await tx(req, (db) => voluntariado.painelRefeitorio(db, req.ctx, q))); }));
api.post(`${VO}/meals`, allow(...STAFF), h(async (req, res) => { const b = voluntariado.refeicaoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => voluntariado.registrarRefeicao(db, req.ctx, b))); }));
api.get(`${VO}/loan-items`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => voluntariado.itens(db))); }));
api.post(`${VO}/loan-items`, allow('admin'), h(async (req, res) => { const b = voluntariado.itemSchema.parse(req.body); res.status(201).json(await tx(req, (db) => voluntariado.criarItem(db, req.ctx, b))); }));
api.post(`${VO}/loan-items/:id/lend`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = voluntariado.emprestarSchema.parse(req.body); res.status(201).json(await tx(req, (db) => voluntariado.emprestar(db, req.ctx, id, b))); }));
api.post(`${VO}/loan-items/:id/return`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = voluntariado.devolverItemSchema.parse(req.body); res.json(await tx(req, (db) => voluntariado.devolverItem(db, req.ctx, id, b))); }));
api.post(`${VO}/loan-items/:id/release`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = voluntariado.liberarSchema.parse(req.body); res.json(await tx(req, (db) => voluntariado.liberarItem(db, req.ctx, id, b))); }));
api.get(`${VO}/loan-items/:id/history`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => voluntariado.historicoItem(db, id))); }));

// ------------------------------------------------------------------ terceirizados, obras (ICRA) e capelania (ADR-481 a ADR-490)
const TC = '/site-ops';
const OPERA = ['admin', 'recepcao'] as const;
api.get(`${TC}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => terceiros.resumo(db, req.ctx))); }));
api.get(`${TC}/contractors`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => terceiros.terceiros(db, req.ctx))); }));
api.post(`${TC}/companies`, allow('admin'), h(async (req, res) => { const b = terceiros.empresaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => terceiros.cadastrarEmpresa(db, req.ctx, b))); }));
api.post(`${TC}/companies/:id/contract`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = terceiros.contratoSchema.parse(req.body); res.json(await tx(req, (db) => terceiros.renovarContrato(db, req.ctx, id, b))); }));
api.post(`${TC}/workers`, allow(...OPERA), h(async (req, res) => { const b = terceiros.trabalhadorSchema.parse(req.body); res.status(201).json(await tx(req, (db) => terceiros.cadastrarTrabalhador(db, req.ctx, b))); }));
api.post(`${TC}/workers/:id/documents`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = terceiros.documentosSchema.parse(req.body); res.json(await tx(req, (db) => terceiros.atualizarDocumentos(db, req.ctx, id, b))); }));
api.post(`${TC}/workers/:id/deactivate`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = terceiros.inativarSchema.parse(req.body); res.json(await tx(req, (db) => terceiros.inativarTrabalhador(db, req.ctx, id, b))); }));
api.post(`${TC}/workers/:id/enter`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = terceiros.entradaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => terceiros.registrarEntrada(db, req.ctx, id, b))); }));
api.post(`${TC}/workers/:id/exit`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => terceiros.registrarSaida(db, req.ctx, id))); }));
api.get(`${TC}/works`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => terceiros.obras(db, req.ctx))); }));
api.get(`${TC}/works/icra`, allow(...STAFF), h(async (req, res) => {
  const q = z.object({ tipo: z.enum(terceiros.TIPOS_OBRA), grupo_risco: z.enum(terceiros.GRUPOS_RISCO) }).parse(req.query); res.json(terceiros.classeIcra(q.tipo, q.grupo_risco)); }));
api.post(`${TC}/works`, allow(...OPERA), h(async (req, res) => { const b = terceiros.obraSchema.parse(req.body); res.status(201).json(await tx(req, (db) => terceiros.abrirObra(db, req.ctx, b))); }));
api.post(`${TC}/works/:id/approve`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = terceiros.notaSchema.parse(req.body); res.json(await tx(req, (db) => terceiros.liberarObra(db, req.ctx, id, b))); }));
api.post(`${TC}/works/:id/start`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => terceiros.iniciarObra(db, req.ctx, id))); }));
api.post(`${TC}/works/:id/inspections`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = terceiros.inspecaoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => terceiros.inspecionar(db, req.ctx, id, b))); }));
api.post(`${TC}/works/:id/resume`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = terceiros.notaSchema.parse(req.body); res.json(await tx(req, (db) => terceiros.retomarObra(db, req.ctx, id, b))); }));
api.post(`${TC}/works/:id/close`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = terceiros.encerrarObraSchema.parse(req.body); res.json(await tx(req, (db) => terceiros.encerrarObra(db, req.ctx, id, b))); }));
api.get(`${TC}/chaplaincy`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => terceiros.capelania(db))); }));
api.post(`${TC}/chaplaincy`, allow(...STAFF), h(async (req, res) => { const b = terceiros.pedidoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => terceiros.pedirCapelania(db, req.ctx, b))); }));
api.post(`${TC}/chaplaincy/:id/close`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = terceiros.fecharPedidoSchema.parse(req.body); res.json(await tx(req, (db) => terceiros.fecharPedido(db, req.ctx, id, b))); }));
// ------------------------------------------------------------------ necrotério, elevadores e intérpretes (ADR-491 a ADR-500)
const AG = '/building-care';
api.get(`${AG}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => apoiogeral.resumo(db, req.ctx))); }));
api.get(`${AG}/morgue`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => apoiogeral.necroterio(db))); }));
api.post(`${AG}/morgue`, allow(...OPERA), h(async (req, res) => { const b = apoiogeral.entradaCorpoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => apoiogeral.receberCorpo(db, req.ctx, b))); }));
api.post(`${AG}/morgue/:id/release`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = apoiogeral.liberarCorpoSchema.parse(req.body); res.json(await tx(req, (db) => apoiogeral.liberarCorpo(db, req.ctx, id, b))); }));
api.get(`${AG}/elevators`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => apoiogeral.elevadores(db, req.ctx))); }));
api.post(`${AG}/elevators`, allow('admin'), h(async (req, res) => { const b = apoiogeral.elevadorSchema.parse(req.body); res.status(201).json(await tx(req, (db) => apoiogeral.cadastrarElevador(db, req.ctx, b))); }));
api.get(`${AG}/elevators/:id/history`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => apoiogeral.historicoElevador(db, id))); }));
api.post(`${AG}/elevators/:id/maintenance`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = apoiogeral.manutencaoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => apoiogeral.registrarManutencao(db, req.ctx, id, b))); }));
api.post(`${AG}/elevators/:id/incidents`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = apoiogeral.ocorrenciaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => apoiogeral.abrirOcorrencia(db, req.ctx, id, b))); }));
api.post(`${AG}/elevator-incidents/:id/resolve`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = apoiogeral.resolverSchema.parse(req.body); res.json(await tx(req, (db) => apoiogeral.resolverOcorrencia(db, req.ctx, id, b))); }));
api.post(`${AG}/elevators/:id/lock`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = apoiogeral.interdicaoSchema.parse(req.body); res.json(await tx(req, (db) => apoiogeral.interditar(db, req.ctx, id, b))); }));
api.get(`${AG}/interpreters`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => apoiogeral.interpretes(db))); }));
api.post(`${AG}/interpreters`, allow(...STAFF), h(async (req, res) => { const b = apoiogeral.interpreteSchema.parse(req.body); res.status(201).json(await tx(req, (db) => apoiogeral.pedirInterprete(db, req.ctx, b))); }));
api.post(`${AG}/interpreters/:id/confirm`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = apoiogeral.confirmarSchema.parse(req.body); res.json(await tx(req, (db) => apoiogeral.confirmarInterprete(db, req.ctx, id, b))); }));
api.post(`${AG}/interpreters/:id/close`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = apoiogeral.fecharInterpreteSchema.parse(req.body); res.json(await tx(req, (db) => apoiogeral.fecharInterprete(db, req.ctx, id, b))); }));

// ------------------------------------------------------------------ utilidades: energia, água e gás (ADR-506 a 508, 512)
const UT = '/utilities';
api.get(`${UT}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => utilidades.resumo(db, req.ctx))); }));
api.get(`${UT}/meters`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => utilidades.utilidades(db, req.ctx))); }));
api.post(`${UT}/meters`, allow('admin'), h(async (req, res) => { const b = utilidades.medidorSchema.parse(req.body); res.status(201).json(await tx(req, (db) => utilidades.cadastrarMedidor(db, req.ctx, b))); }));
api.post(`${UT}/meters/:id/target`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = utilidades.metaSchema.parse(req.body); res.json(await tx(req, (db) => utilidades.definirMeta(db, req.ctx, id, b))); }));
api.get(`${UT}/meters/:id/readings`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => utilidades.historicoMedidor(db, id))); }));
api.post(`${UT}/meters/:id/readings`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = utilidades.leituraSchema.parse(req.body); res.status(201).json(await tx(req, (db) => utilidades.registrarLeitura(db, req.ctx, id, b))); }));
api.post(`${UT}/readings/:id/justify`, allow(...OPERA), h(async (req, res) => { const id = uuidParam(req); const b = utilidades.justificativaSchema.parse(req.body); res.json(await tx(req, (db) => utilidades.justificar(db, req.ctx, id, b))); }));
// ------------------------------------------------------------------ cessação do tabagismo (ADR-509 a 512)
const TQ = '/smoking-cessation';
api.get(`${TQ}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => tabagismo.resumo(db, req.ctx))); }));
api.get(TQ, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => tabagismo.tabagismo(db, req.ctx))); }));
api.post(TQ, allow(...STAFF), h(async (req, res) => { const b = tabagismo.avaliacaoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => tabagismo.avaliar(db, req.ctx, b))); }));
api.get(`${TQ}/:id/followups`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => tabagismo.historico(db, id))); }));
api.post(`${TQ}/:id/followups`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = tabagismo.acompanhamentoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => tabagismo.acompanhar(db, req.ctx, id, b))); }));
api.post(`${TQ}/:id/close`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = tabagismo.encerrarSchema.parse(req.body); res.json(await tx(req, (db) => tabagismo.encerrar(db, req.ctx, id, b))); }));

// Pertences do paciente, achados e perdidos e uniformes (ADR-460 a 469)
const PV = '/belongings';
api.get(`${PV}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => pertences.resumo(db, req.ctx))); }));
api.get(`${PV}/patient`, allow(...STAFF), h(async (req, res) => { const q = pertences.listaPertencesSchema.parse(req.query); res.json(await tx(req, (db) => pertences.pertences(db, req.ctx, q))); }));
api.post(`${PV}/patient`, allow(...STAFF), h(async (req, res) => { const b = pertences.pertencesSchema.parse(req.body); res.status(201).json(await tx(req, (db) => pertences.guardarPertences(db, req.ctx, b))); }));
api.post(`${PV}/patient/:id/return`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = pertences.devolverPertencesSchema.parse(req.body); res.json(await tx(req, (db) => pertences.devolverPertences(db, req.ctx, id, b))); }));
api.post(`${PV}/patient/:id/to-lost-found`, allow('admin', 'recepcao'), h(async (req, res) => { const id = uuidParam(req); const b = pertences.encaminharSchema.parse(req.body); res.json(await tx(req, (db) => pertences.encaminharAchados(db, req.ctx, id, b))); }));
api.get(`${PV}/lost-found`, allow(...STAFF), h(async (req, res) => { const q = pertences.listaAchadosSchema.parse(req.query); res.json(await tx(req, (db) => pertences.achados(db, req.ctx, q))); }));
api.post(`${PV}/lost-found`, allow(...STAFF), h(async (req, res) => { const b = pertences.achadoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => pertences.registrarAchado(db, req.ctx, b))); }));
api.post(`${PV}/lost-found/:id/return`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = pertences.devolverAchadoSchema.parse(req.body); res.json(await tx(req, (db) => pertences.devolverAchado(db, req.ctx, id, b))); }));
api.post(`${PV}/lost-found/:id/destination`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = pertences.destinoSchema.parse(req.body); res.json(await tx(req, (db) => pertences.destinarAchado(db, req.ctx, id, b))); }));
api.get(`${PV}/uniforms`, allow(...STAFF), h(async (req, res) => { const q = pertences.listaUniformesSchema.parse(req.query); res.json(await tx(req, (db) => pertences.uniformes(db, req.ctx, q))); }));
api.get(`${PV}/uniforms/person`, allow(...STAFF), h(async (req, res) => { const pessoa = String(req.query.pessoa ?? ''); res.json(await tx(req, (db) => pertences.fichaUniforme(db, pessoa))); }));
api.post(`${PV}/uniforms`, allow('admin', 'recepcao'), h(async (req, res) => { const b = pertences.uniformeSchema.parse(req.body); res.status(201).json(await tx(req, (db) => pertences.entregarUniforme(db, req.ctx, b))); }));
api.post(`${PV}/uniforms/:id/close`, allow('admin', 'recepcao'), h(async (req, res) => { const id = uuidParam(req); const b = pertences.encerrarUniformeSchema.parse(req.body); res.json(await tx(req, (db) => pertences.encerrarUniforme(db, req.ctx, id, b))); }));

// Facilidades da equipe: estacionamento, armários e crachás (ADR-450 a 459)
const FC = '/facilities';
api.get(`${FC}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => facilidades.resumo(db, req.ctx))); }));
api.get(`${FC}/parking/spots`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => facilidades.vagas(db))); }));
api.post(`${FC}/parking/spots`, allow('admin'), h(async (req, res) => { const b = facilidades.vagaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => facilidades.criarVaga(db, req.ctx, b))); }));
api.get(`${FC}/parking/permits`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => facilidades.permissoes(db, req.ctx))); }));
api.post(`${FC}/parking/permits`, allow('admin', 'recepcao'), h(async (req, res) => { const b = facilidades.permissaoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => facilidades.autorizarVeiculo(db, req.ctx, b))); }));
api.post(`${FC}/parking/permits/:id/revoke`, allow('admin', 'recepcao'), h(async (req, res) => { const id = uuidParam(req); const b = facilidades.revogarSchema.parse(req.body); res.json(await tx(req, (db) => facilidades.revogarPermissao(db, req.ctx, id, b))); }));
api.get(`${FC}/parking/plate/:placa`, allow(...STAFF), h(async (req, res) => { const placa = String(req.params.placa); res.json(await tx(req, (db) => facilidades.consultarPlaca(db, req.ctx, placa))); }));
api.get(`${FC}/lockers`, allow(...STAFF), h(async (req, res) => { const q = facilidades.listaArmariosSchema.parse(req.query); res.json(await tx(req, (db) => facilidades.armarios(db, q))); }));
api.post(`${FC}/lockers`, allow('admin'), h(async (req, res) => { const b = facilidades.armarioSchema.parse(req.body); res.status(201).json(await tx(req, (db) => facilidades.criarArmario(db, req.ctx, b))); }));
api.post(`${FC}/lockers/:id/assign`, allow('admin', 'recepcao'), h(async (req, res) => { const id = uuidParam(req); const b = facilidades.atribuirSchema.parse(req.body); res.status(201).json(await tx(req, (db) => facilidades.atribuirArmario(db, req.ctx, id, b))); }));
api.post(`${FC}/lockers/:id/return`, allow('admin', 'recepcao'), h(async (req, res) => { const id = uuidParam(req); const b = facilidades.devolverSchema.parse(req.body); res.json(await tx(req, (db) => facilidades.devolverArmario(db, req.ctx, id, b))); }));
api.post(`${FC}/lockers/:id/unblock`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = facilidades.desbloquearSchema.parse(req.body); res.json(await tx(req, (db) => facilidades.desbloquearArmario(db, req.ctx, id, b))); }));
api.get(`${FC}/lockers/:id/history`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => facilidades.historicoArmario(db, id))); }));
api.get(`${FC}/badges`, allow(...STAFF), h(async (req, res) => { const q = facilidades.listaCrachasSchema.parse(req.query); res.json(await tx(req, (db) => facilidades.crachas(db, req.ctx, q))); }));
api.post(`${FC}/badges`, allow('admin', 'recepcao'), h(async (req, res) => { const b = facilidades.crachaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => facilidades.emitirCracha(db, req.ctx, b))); }));
api.post(`${FC}/badges/:id/status`, allow('admin', 'recepcao'), h(async (req, res) => { const id = uuidParam(req); const b = facilidades.statusCrachaSchema.parse(req.body); res.json(await tx(req, (db) => facilidades.mudarCracha(db, req.ctx, id, b))); }));
api.get(`${FC}/badges/check/:codigo`, allow(...STAFF), h(async (req, res) => { const codigo = String(req.params.codigo); res.json(await tx(req, (db) => facilidades.consultarCracha(db, req.ctx, codigo))); }));

// Engajamento da equipe: ideias, reconhecimento e pesquisa de clima anônima (ADR-440 a 449)
const EG = '/engagement';
api.get(`${EG}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => engajamento.resumo(db, req.ctx))); }));
api.get(`${EG}/ideas`, allow(...STAFF), h(async (req, res) => { const q = engajamento.listaIdeiasSchema.parse(req.query); res.json(await tx(req, (db) => engajamento.ideias(db, req.ctx, q))); }));
api.post(`${EG}/ideas`, allow(...STAFF), h(async (req, res) => { const b = engajamento.ideiaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => engajamento.proporIdeia(db, req.ctx, b))); }));
api.post(`${EG}/ideas/:id/vote`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => engajamento.votar(db, req.ctx, id))); }));
api.post(`${EG}/ideas/:id/review`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = engajamento.avaliacaoSchema.parse(req.body); res.json(await tx(req, (db) => engajamento.avaliarIdeia(db, req.ctx, id, b))); }));
api.get(`${EG}/recognitions`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => engajamento.mural(db, req.ctx))); }));
api.post(`${EG}/recognitions`, allow(...STAFF), h(async (req, res) => { const b = engajamento.elogioSchema.parse(req.body); res.status(201).json(await tx(req, (db) => engajamento.reconhecer(db, req.ctx, b))); }));
api.post(`${EG}/recognitions/:id/clap`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => engajamento.aplaudir(db, req.ctx, id))); }));
api.post(`${EG}/recognitions/:id/hide`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = engajamento.ocultarSchema.parse(req.body); res.json(await tx(req, (db) => engajamento.ocultar(db, req.ctx, id, b))); }));
api.get(`${EG}/surveys`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => engajamento.pesquisas(db, req.ctx))); }));
api.post(`${EG}/surveys`, allow('admin'), h(async (req, res) => { const b = engajamento.pesquisaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => engajamento.criarPesquisa(db, req.ctx, b))); }));
api.post(`${EG}/surveys/:id/answer`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = engajamento.respostaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => engajamento.responder(db, req.ctx, id, b))); }));
api.post(`${EG}/surveys/:id/close`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => engajamento.encerrarPesquisa(db, req.ctx, id))); }));
api.get(`${EG}/surveys/:id/results`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => engajamento.resultado(db, req.ctx, id))); }));

// Documentos da qualidade e reuniões de comissões (ADR-430 a 439)
const Q = '/quality';
api.get(`${Q}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => qualidadeDocs.resumo(db, req.ctx))); }));
api.get(`${Q}/documents`, allow(...STAFF), h(async (req, res) => { const q = qualidadeDocs.listaSchema.parse(req.query); res.json(await tx(req, (db) => qualidadeDocs.documentos(db, req.ctx, q))); }));
api.post(`${Q}/documents`, allow(...STAFF), h(async (req, res) => { const b = qualidadeDocs.documentoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => qualidadeDocs.criarDocumento(db, req.ctx, b))); }));
api.patch(`${Q}/documents/:id`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = qualidadeDocs.docPatchSchema.parse(req.body); res.json(await tx(req, (db) => qualidadeDocs.editarDocumento(db, req.ctx, id, b))); }));
api.post(`${Q}/documents/:id/versions`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = qualidadeDocs.versaoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => qualidadeDocs.novaVersao(db, req.ctx, id, b))); }));
api.get(`${Q}/versions/:id`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => qualidadeDocs.lerVersao(db, req.ctx, id))); }));
api.patch(`${Q}/versions/:id`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = qualidadeDocs.versaoSchema.parse(req.body); res.json(await tx(req, (db) => qualidadeDocs.editarRascunho(db, req.ctx, id, b))); }));
api.post(`${Q}/versions/:id/discard`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => qualidadeDocs.descartarRascunho(db, req.ctx, id))); }));
api.post(`${Q}/versions/:id/approve`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => qualidadeDocs.aprovarVersao(db, req.ctx, id))); }));
api.post(`${Q}/versions/:id/read`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => qualidadeDocs.confirmarLeitura(db, req.ctx, id))); }));
api.get(`${Q}/versions/:id/reads`, allow('admin'), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => qualidadeDocs.leituras(db, id))); }));
api.get(`${Q}/meetings`, allow(...STAFF), h(async (req, res) => { const q = qualidadeDocs.listaReunioesSchema.parse(req.query); res.json(await tx(req, (db) => qualidadeDocs.reunioes(db, req.ctx, q))); }));
api.post(`${Q}/meetings`, allow(...STAFF), h(async (req, res) => { const b = qualidadeDocs.reuniaoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => qualidadeDocs.criarReuniao(db, req.ctx, b))); }));
api.patch(`${Q}/meetings/:id`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = qualidadeDocs.ataSchema.parse(req.body); res.json(await tx(req, (db) => qualidadeDocs.editarAta(db, req.ctx, id, b))); }));
api.post(`${Q}/meetings/:id/close`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => qualidadeDocs.encerrarAta(db, req.ctx, id))); }));
api.post(`${Q}/meetings/:id/actions`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = qualidadeDocs.encaminhamentoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => qualidadeDocs.criarEncaminhamento(db, req.ctx, id, b))); }));
api.get(`${Q}/actions`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => qualidadeDocs.encaminhamentosPendentes(db, req.ctx))); }));
api.post(`${Q}/actions/:id/close`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = qualidadeDocs.fecharEncSchema.parse(req.body); res.json(await tx(req, (db) => qualidadeDocs.fecharEncaminhamento(db, req.ctx, id, b))); }));

// Gestão administrativa: documentos regulatórios, frota e ausências da equipe (ADR-420 a 429)
const GA = '/admin-ops';
api.get(`${GA}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => gestaoAdm.resumo(db, req.ctx))); }));
api.get(`${GA}/documents`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => gestaoAdm.documentos(db, req.ctx))); }));
api.post(`${GA}/documents`, allow('admin'), h(async (req, res) => {
  const b = gestaoAdm.documentoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => gestaoAdm.criarDocumento(db, req.ctx, b)));
}));
api.patch(`${GA}/documents/:id`, allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = gestaoAdm.documentoPatchSchema.parse(req.body); res.json(await tx(req, (db) => gestaoAdm.editarDocumento(db, req.ctx, id, b)));
}));
api.post(`${GA}/documents/:id/renew`, allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = gestaoAdm.renovacaoSchema.parse(req.body); res.json(await tx(req, (db) => gestaoAdm.renovarDocumento(db, req.ctx, id, b)));
}));
api.get(`${GA}/documents/:id/renewals`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => gestaoAdm.renovacoes(db, id))); }));
api.get(`${GA}/vehicles`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => gestaoAdm.veiculos(db, req.ctx))); }));
api.post(`${GA}/vehicles`, allow('admin'), h(async (req, res) => {
  const b = gestaoAdm.veiculoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => gestaoAdm.criarVeiculo(db, req.ctx, b)));
}));
api.patch(`${GA}/vehicles/:id`, allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = gestaoAdm.veiculoPatchSchema.parse(req.body); res.json(await tx(req, (db) => gestaoAdm.editarVeiculo(db, req.ctx, id, b)));
}));
api.get(`${GA}/vehicles/:id/history`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => gestaoAdm.historicoVeiculo(db, id))); }));
api.post(`${GA}/vehicles/:id/checkout`, allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = gestaoAdm.saidaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => gestaoAdm.saida(db, req.ctx, id, b)));
}));
api.post(`${GA}/vehicles/:id/checkin`, allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = gestaoAdm.retornoSchema.parse(req.body); res.json(await tx(req, (db) => gestaoAdm.retorno(db, req.ctx, id, b)));
}));
api.post(`${GA}/vehicles/:id/fuel`, allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = gestaoAdm.abastecimentoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => gestaoAdm.abastecer(db, req.ctx, id, b)));
}));
api.post(`${GA}/vehicles/:id/service`, allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = gestaoAdm.revisaoSchema.parse(req.body); res.json(await tx(req, (db) => gestaoAdm.registrarRevisao(db, req.ctx, id, b)));
}));
api.get(`${GA}/absences`, allow(...STAFF), h(async (req, res) => {
  const q = gestaoAdm.listaAusenciasSchema.parse(req.query); res.json(await tx(req, (db) => gestaoAdm.ausencias(db, req.ctx, q)));
}));
api.post(`${GA}/absences`, allow(...STAFF), h(async (req, res) => {
  const b = gestaoAdm.ausenciaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => gestaoAdm.registrarAusencia(db, req.ctx, b)));
}));
api.post(`${GA}/absences/:id/cancel`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => gestaoAdm.cancelarAusencia(db, req.ctx, id))); }));
api.put(`${GA}/absence-limits`, allow('admin'), h(async (req, res) => {
  const b = gestaoAdm.limiteSchema.parse(req.body); res.json(await tx(req, (db) => gestaoAdm.definirLimite(db, req.ctx, b)));
}));

// Serviços internos: reservas de salas e equipamentos, chamados entre setores, malote (ADR-410 a 419)
const I = '/internal';
api.get(`${I}/summary`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => servicos.resumo(db, req.ctx))); }));
api.get(`${I}/resources`, allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => servicos.recursos(db, req.ctx))); }));
api.post(`${I}/resources`, allow('admin'), h(async (req, res) => {
  const b = servicos.recursoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => servicos.criarRecurso(db, req.ctx, b)));
}));
api.patch(`${I}/resources/:id`, allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = servicos.recursoPatchSchema.parse(req.body); res.json(await tx(req, (db) => servicos.editarRecurso(db, req.ctx, id, b)));
}));
api.get(`${I}/bookings`, allow(...STAFF), h(async (req, res) => {
  const q = servicos.listaReservasSchema.parse(req.query); res.json(await tx(req, (db) => servicos.reservas(db, req.ctx, q)));
}));
api.post(`${I}/bookings`, allow(...STAFF), h(async (req, res) => {
  const b = servicos.reservaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => servicos.reservar(db, req.ctx, b)));
}));
api.post(`${I}/bookings/:id/cancel`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => servicos.cancelarReserva(db, req.ctx, id))); }));
api.get(`${I}/requests`, allow(...STAFF), h(async (req, res) => {
  const q = servicos.listaChamadosSchema.parse(req.query); res.json(await tx(req, (db) => servicos.chamados(db, req.ctx, q)));
}));
api.post(`${I}/requests`, allow(...STAFF), h(async (req, res) => {
  const b = servicos.chamadoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => servicos.abrirChamado(db, req.ctx, b)));
}));
api.post(`${I}/requests/:id/assume`, allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => servicos.assumirChamado(db, req.ctx, id))); }));
api.post(`${I}/requests/:id/close`, allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = servicos.concluirChamadoSchema.parse(req.body); res.json(await tx(req, (db) => servicos.concluirChamado(db, req.ctx, id, b)));
}));
api.post(`${I}/requests/:id/cancel`, allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = servicos.cancelarChamadoSchema.parse(req.body); res.json(await tx(req, (db) => servicos.cancelarChamado(db, req.ctx, id, b)));
}));
api.post(`${I}/requests/:id/rate`, allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = servicos.avaliacaoSchema.parse(req.body); res.json(await tx(req, (db) => servicos.avaliarChamado(db, req.ctx, id, b)));
}));
api.get(`${I}/dispatches`, allow(...STAFF), h(async (req, res) => {
  const q = servicos.listaMalotesSchema.parse(req.query); res.json(await tx(req, (db) => servicos.malotes(db, q)));
}));
api.post(`${I}/dispatches`, allow(...STAFF), h(async (req, res) => {
  const b = servicos.maloteSchema.parse(req.body); res.status(201).json(await tx(req, (db) => servicos.enviarMalote(db, req.ctx, b)));
}));
api.post(`${I}/dispatches/:id/receive`, allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = servicos.recebimentoSchema.parse(req.body); res.json(await tx(req, (db) => servicos.receberMalote(db, req.ctx, id, b)));
}));

// Rotina do setor: checklists, ocorrências, achados e perdidos, chaves (ADR-400 a 409)
api.get('/routine/summary', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rotina.resumo(db, req.ctx))); }));
api.get('/routine/checklists', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rotina.checklists(db, req.ctx))); }));
api.post('/routine/checklists', allow('admin'), h(async (req, res) => {
  const b = rotina.checklistSchema.parse(req.body); res.status(201).json(await tx(req, (db) => rotina.criarChecklist(db, req.ctx, b)));
}));
api.patch('/routine/checklists/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = rotina.checklistPatchSchema.parse(req.body); res.json(await tx(req, (db) => rotina.editarChecklist(db, req.ctx, id, b)));
}));
api.post('/routine/checklists/:id/run', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = rotina.execucaoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => rotina.executarChecklist(db, req.ctx, id, b)));
}));
api.get('/routine/checklists/:id/runs', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const dias = z.coerce.number().int().min(1).max(90).default(30).parse(req.query.dias);
  res.json(await tx(req, (db) => rotina.execucoes(db, id, dias)));
}));
api.get('/routine/occurrences', allow(...STAFF), h(async (req, res) => {
  const q = rotina.listaOcorrenciasSchema.parse(req.query); res.json(await tx(req, (db) => rotina.ocorrencias(db, q)));
}));
api.post('/routine/occurrences', allow(...STAFF), h(async (req, res) => {
  const b = rotina.ocorrenciaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => rotina.registrarOcorrencia(db, req.ctx, b)));
}));
api.post('/routine/occurrences/:id/close', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = rotina.encerrarOcorrenciaSchema.parse(req.body); res.json(await tx(req, (db) => rotina.encerrarOcorrencia(db, req.ctx, id, b)));
}));
api.get('/routine/lost-found', allow(...STAFF), h(async (req, res) => {
  const q = rotina.listaAchadosSchema.parse(req.query); res.json(await tx(req, (db) => rotina.achados(db, q)));
}));
api.post('/routine/lost-found', allow(...STAFF), h(async (req, res) => {
  const b = rotina.achadoSchema.parse(req.body); res.status(201).json(await tx(req, (db) => rotina.registrarAchado(db, req.ctx, b)));
}));
api.post('/routine/lost-found/:id/hand-over', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = rotina.entregaSchema.parse(req.body); res.json(await tx(req, (db) => rotina.entregarAchado(db, req.ctx, id, b)));
}));
api.post('/routine/lost-found/:id/discard', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = rotina.descarteSchema.parse(req.body); res.json(await tx(req, (db) => rotina.descartarAchado(db, req.ctx, id, b)));
}));
api.get('/routine/keys', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rotina.chaves(db))); }));
api.post('/routine/keys', allow('admin'), h(async (req, res) => {
  const b = rotina.chaveSchema.parse(req.body); res.status(201).json(await tx(req, (db) => rotina.criarChave(db, req.ctx, b)));
}));
api.post('/routine/keys/:id/take', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = rotina.retiradaSchema.parse(req.body); res.status(201).json(await tx(req, (db) => rotina.retirarChave(db, req.ctx, id, b)));
}));
api.post('/routine/keys/:id/return', allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); const b = rotina.devolucaoSchema.parse(req.body ?? {}); res.json(await tx(req, (db) => rotina.devolverChave(db, req.ctx, id, b))); }));
api.post('/routine/keys/:id/holders', allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = rotina.autorizadoSchema.parse(req.body); res.json(await tx(req, (db) => rotina.autorizarChave(db, req.ctx, id, b))); }));
api.post('/routine/keys/:id/replace', allow('admin'), h(async (req, res) => { const id = uuidParam(req); const b = rotina.reposicaoSchema.parse(req.body); res.json(await tx(req, (db) => rotina.reporChave(db, req.ctx, id, b))); }));
api.get('/routine/keys/:id/history', allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => rotina.historicoChave(db, id))); }));

// Comunicação interna da equipe: mural, passagem de plantão e ramais (ADR-390 a 394)
api.get('/mural', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => equipe.mural(db, req.ctx))); }));
api.post('/mural', allow('admin'), h(async (req, res) => {
  const b = equipe.comunicadoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => equipe.publicar(db, req.ctx, b)));
}));
api.post('/mural/:id/read', allow(...STAFF), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => equipe.darCiencia(db, req.ctx, id))); }));
api.get('/mural/:id/reads', allow('admin'), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => equipe.leituras(db, id))); }));
api.post('/mural/:id/deactivate', allow('admin'), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => equipe.desativarComunicado(db, req.ctx, id))); }));
api.get('/handoffs', allow(...STAFF), h(async (req, res) => {
  const q = equipe.listaPassagensSchema.parse(req.query);
  res.json(await tx(req, (db) => equipe.passagens(db, req.ctx, q)));
}));
api.post('/handoffs', allow(...STAFF), h(async (req, res) => {
  const b = equipe.passagemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => equipe.passarPlantao(db, req.ctx, b)));
}));
api.post('/handoffs/:id/ack', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = equipe.cienciaPlantaoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => equipe.assumirPlantao(db, req.ctx, id, b)));
}));
api.post('/handoffs/:id/pending/:indice', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const indice = z.coerce.number().int().min(0).max(19).parse(req.params.indice); const b = equipe.pendenciaSchema.parse(req.body);
  res.json(await tx(req, (db) => equipe.marcarPendencia(db, req.ctx, id, indice, b)));
}));
api.get('/phone-directory', allow(...STAFF), h(async (req, res) => {
  const q = equipe.listaRamaisSchema.parse(req.query);
  res.json(await tx(req, (db) => equipe.ramais(db, req.ctx, q)));
}));
api.post('/phone-directory', allow('admin'), h(async (req, res) => {
  const b = equipe.ramalSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => equipe.criarRamal(db, req.ctx, b)));
}));
api.patch('/phone-directory/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = equipe.ramalPatchSchema.parse(req.body);
  res.json(await tx(req, (db) => equipe.editarRamal(db, req.ctx, id, b)));
}));

// Leva 5 de interface (ADR-380 a 389)
api.get('/agenda/mapa-calor', allow(...STAFF), h(async (req, res) => {
  const q = itf4.mapaCalorSchema.parse(req.query);
  res.json(await tx(req, (db) => itf4.mapaCalor(db, req.ctx, q)));
}));
api.get('/system/status', allow('admin'), h(async (req, res) => { res.json(await tx(req, (db) => itf4.statusSistema(db))); }));

api.get('/meu-dia', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => meuDia.painel(db, req.ctx)));
}));
// Respostas do WhatsApp aos convites (ADR-348)
api.get('/whatsapp-replies', allow(...STAFF), h(async (req, res) => {
  const q = rwz.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => rwz.lista(db, req.ctx, q)));
}));
api.post('/whatsapp-replies/:id/resolve', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = rwz.resolverSchema.parse(req.body);
  res.json(await tx(req, (db) => rwz.resolver(db, req.ctx, id, b)));
}));
api.post('/fit-in-requests/:id/approve', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = pec.aprovarSchema.parse(req.body);
  res.json(await tx(req, (db) => pec.aprovar(db, req.ctx, id, b)));
}));
api.post('/fit-in-requests/:id/decline', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = pec.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => pec.recusar(db, req.ctx, id, b)));
}));
api.post('/fit-in-requests/:id/cancel', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = pec.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => pec.cancelar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- substituição de profissional (ADR-154)
api.get('/professional-substitutions', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => sbs.painel(db)));
}));
api.get('/professional-substitutions/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => sbs.ver(db, req.ctx, id)));
}));
api.post('/professional-substitutions', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = sbs.propostaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sbs.propor(db, req.ctx, b)));
}));
api.post('/professional-substitutions/:id/apply', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = sbs.aplicarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => sbs.aplicar(db, req.ctx, id, b)));
}));
api.post('/professional-substitutions/:id/cancel', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => sbs.cancelar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- reserva temporária de vaga (ADR-155)
api.get('/slot-holds', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rsv.painel(db)));
}));
api.post('/slot-holds', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const b = rsv.reservaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rsv.reservar(db, req.ctx, b)));
}));
api.post('/slot-holds/:id/release', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rsv.liberar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- calendário do profissional (ADR-156)
api.get('/calendar-feeds', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => cld.lista(db)));
}));
api.post('/calendar-feeds', allow('admin'), h(async (req, res) => {
  const b = cld.feedSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cld.criar(db, req.ctx, b, baseLink(req))));
}));
api.post('/calendar-feeds/:id/revoke', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cld.revogar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- interconsulta (ADR-157)
api.get('/consult-requests', allow('recepcao', 'admin'), h(async (req, res) => {
  const q = itc.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => itc.lista(db, q)));
}));
api.get('/consult-requests/:id', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => itc.ver(db, id)));
}));
api.post('/consult-requests', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = itc.pedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => itc.criar(db, req.ctx, b)));
}));
api.post('/consult-requests/:id/schedule', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = itc.agendarSchema.parse(req.body);
  res.json(await tx(req, (db) => itc.agendar(db, req.ctx, id, b)));
}));
api.post('/consult-requests/:id/answer', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = itc.respostaSchema.parse(req.body);
  res.json(await tx(req, (db) => itc.responder(db, req.ctx, id, b)));
}));
api.post('/consult-requests/:id/cancel', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = itc.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => itc.cancelar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- mapa de ocupação (ADR-158)
api.get('/occupancy-map', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const q = ocp.mapaSchema.parse(req.query);
  res.json(await tx(req, (db) => ocp.mapa(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- agenda do dia por prestador (ADR-222)
api.get('/schedule-day', allow(...STAFF), h(async (req, res) => {
  const q = agd.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => agd.agendaDoDia(db, req.ctx, q)));
}));
api.get('/schedule-week', allow(...STAFF), h(async (req, res) => {   // ADR-682
  const q = agd.semanaSchema.parse(req.query);
  res.json(await tx(req, (db) => agd.agendaDaSemana(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- ações em lote (ADR-686) e replicar em outros dias (ADR-687)
api.post('/appointments/bulk', allow('recepcao', 'admin'), idempotency(), h(async (req, res) => {
  const b = agl.loteSchema.parse(req.body);
  res.json(await tx(req, (db) => agl.lote(db, req.ctx, b)));
}));
api.post('/appointments/:id/replicate-options', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = agl.opcoesSchema.parse(req.body);
  res.json(await tx(req, (db) => agl.opcoes(db, req.ctx, id, b)));
}));
api.post('/appointments/:id/replicate', allow('recepcao', 'admin'), idempotency(), h(async (req, res) => {
  const id = uuidParam(req), b = agl.replicarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => agl.replicar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- legendas da agenda (ADR-683)
api.get('/appointment-labels', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => lga.listar(db))); }));
api.post('/appointment-labels', allow('admin'), h(async (req, res) => {
  const b = lga.legendaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lga.criar(db, req.ctx, b)));
}));
api.post('/appointment-labels/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lga.desativar(db, req.ctx, id)));
}));
api.put('/appointments/:id/label', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = lga.marcarSchema.parse(req.body);
  res.json(await tx(req, (db) => lga.marcar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- regra de retorno (ADR-159)
api.get('/return-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rgr.lista(db, req.ctx)));
}));
api.post('/return-rules', allow('faturamento', 'admin'), h(async (req, res) => {
  const b = rgr.regraSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rgr.criar(db, req.ctx, b)));
}));
api.post('/return-rules/:id/deactivate', allow('faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rgr.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- política de faltas (ADR-160)
api.get('/no-show-policy', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => nsp.painel(db)));
}));
api.get('/no-show-policy/patient', allow(...STAFF), h(async (req, res) => {
  const q = nsp.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => nsp.consultar(db, q)));
}));
api.post('/no-show-policy', allow('admin'), h(async (req, res) => {
  const b = nsp.politicaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => nsp.definir(db, req.ctx, b)));
}));
api.post('/no-show-policy/deactivate', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => nsp.desativar(db, req.ctx)));
}));
api.post('/no-show-policy/release', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = nsp.liberarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => nsp.liberar(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- pré-requisitos de agendamento (ADR-161)
api.get('/scheduling-prerequisites', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => prq.lista(db)));
}));
api.get('/scheduling-prerequisites/check', allow(...STAFF), h(async (req, res) => {
  const q = prq.checarSchema.parse(req.query);
  res.json(await tx(req, (db) => prq.checar(db, req.ctx, q)));
}));
api.post('/scheduling-prerequisites', allow('admin'), h(async (req, res) => {
  const b = prq.regraSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => prq.criar(db, req.ctx, b)));
}));
api.post('/scheduling-prerequisites/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => prq.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- necessidades de acessibilidade (ADR-162)
api.get('/accessibility', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => acb.lista(db)));
}));
api.get('/accessibility/patient', allow(...STAFF), h(async (req, res) => {
  const q = acb.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => acb.ver(db, q)));
}));
api.get('/accessibility/day', allow(...STAFF), h(async (req, res) => {
  const q = acb.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => acb.dia(db, req.ctx, q)));
}));
api.put('/accessibility', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = acb.salvarSchema.parse(req.body);
  res.json(await tx(req, (db) => acb.salvar(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- janela de agendamento (ADR-163)
api.get('/booking-windows', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => jng.lista(db)));
}));
api.post('/booking-windows', allow('admin'), h(async (req, res) => {
  const b = jng.regraSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => jng.criar(db, req.ctx, b)));
}));
api.post('/booking-windows/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => jng.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- motivos de cancelamento (ADR-164)
api.get('/cancellation-reasons', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => mcn.lista(db)));
}));
api.get('/cancellation-reasons/report', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const q = mcn.relatorioSchema.parse(req.query);
  res.json(await tx(req, (db) => mcn.relatorio(db, req.ctx, q)));
}));
api.post('/cancellation-reasons', allow('admin'), h(async (req, res) => {
  const b = mcn.motivoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => mcn.criar(db, req.ctx, b)));
}));
api.post('/cancellation-reasons/defaults', allow('admin'), h(async (req, res) => {
  res.status(201).json(await tx(req, (db) => mcn.carregarPadrao(db, req.ctx)));
}));
api.post('/cancellation-reasons/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => mcn.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- limite de remarcações (ADR-165)
api.get('/reschedule-policy', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => lrm.painel(db)));
}));
api.post('/reschedule-policy', allow('admin'), h(async (req, res) => {
  const b = lrm.politicaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lrm.definir(db, req.ctx, b)));
}));
api.post('/reschedule-policy/deactivate', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => lrm.desativar(db, req.ctx)));
}));

// ---------------------------------------------------------------- responsável pelo paciente (ADR-166)
api.get('/guardians', allow('recepcao', 'admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => rsp.lista(db)));
}));
api.get('/guardians/patient', allow('recepcao', 'admin'), h(async (req, res) => {
  const q = rsp.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => rsp.doPaciente(db, q)));
}));
api.post('/guardians', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = rsp.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rsp.criar(db, req.ctx, b)));
}));
api.post('/guardians/:id/revoke', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = rsp.revogarSchema.parse(req.body);
  res.json(await tx(req, (db) => rsp.revogar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- consulta de resultado (ADR-167)
api.get('/result-consults', allow(...STAFF), h(async (req, res) => {
  const q = crs.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => crs.lista(db, req.ctx, q)));
}));
api.get('/result-consults/rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => crs.regras(db)));
}));
api.get('/result-consults/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => crs.ver(db, req.ctx, id)));
}));
api.post('/result-consults/rules', allow('admin'), h(async (req, res) => {
  const b = crs.regraSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => crs.criarRegra(db, req.ctx, b)));
}));
api.post('/result-consults/rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => crs.desativarRegra(db, req.ctx, id)));
}));
api.post('/result-consults/:id/schedule', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = crs.agendarSchema.parse(req.body);
  res.json(await tx(req, (db) => crs.agendar(db, req.ctx, id, b)));
}));
api.post('/result-consults/:id/dismiss', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = crs.dispensarSchema.parse(req.body);
  res.json(await tx(req, (db) => crs.dispensar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- pré-check-in (ADR-168)
api.post('/appointments/:id/precheck', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pck.registrarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pck.registrar(db, req.ctx, id, b)));
}));
api.get('/prechecks', allow(...STAFF), h(async (req, res) => {
  const q = pck.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => pck.doDia(db, req.ctx, q)));
}));
api.post('/prechecks/:id/review', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pck.revisarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => pck.revisar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- intervalo mínimo entre exames (ADR-169)
api.get('/procedure-intervals', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => itv.lista(db)));
}));
api.post('/procedure-intervals', allow('admin'), h(async (req, res) => {
  const b = itv.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => itv.criar(db, req.ctx, b)));
}));
api.post('/procedure-intervals/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => itv.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- saldo de sessões autorizadas (ADR-170)
api.get('/session-authorizations', allow(...STAFF), h(async (req, res) => {
  const q = ssn.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => ssn.lista(db, req.ctx, q)));
}));
api.get('/session-authorizations/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ssn.ver(db, req.ctx, id)));
}));
api.post('/session-authorizations', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const b = ssn.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ssn.criar(db, req.ctx, b)));
}));
api.post('/session-authorizations/:id/close', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ssn.encerrarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => ssn.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- documentos exigidos (ADR-171)
api.get('/procedure-documents', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dex.lista(db)));
}));
api.post('/procedure-documents', allow('admin'), h(async (req, res) => {
  const b = dex.docSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dex.criar(db, req.ctx, b)));
}));
api.post('/procedure-documents/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => dex.desativar(db, req.ctx, id)));
}));
api.get('/document-checks', allow(...STAFF), h(async (req, res) => {
  const q = dex.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => dex.doDia(db, req.ctx, q)));
}));
api.post('/appointments/:id/documents', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dex.conferirSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dex.conferir(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- registro de óbito (ADR-172)
api.get('/patient-deaths', allow(...STAFF), h(async (req, res) => {
  const q = obi.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => obi.lista(db, q)));
}));
api.post('/patient-deaths', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = obi.registrarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => obi.registrar(db, req.ctx, b)));
}));
api.post('/patient-deaths/:id/revoke', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = obi.anularSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => obi.anular(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- vagas protegidas (ADR-173)
api.get('/protected-slots', allow(...STAFF), h(async (req, res) => {
  const q = vpr.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => vpr.lista(db, q)));
}));
api.post('/protected-slots', allow('admin'), h(async (req, res) => {
  const b = vpr.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => vpr.criar(db, req.ctx, b)));
}));
api.post('/protected-slots/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => vpr.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- atendimento sem hora marcada (ADR-174)
api.get('/walk-in/services', allow(...BOT_AND_STAFF, 'farmacia', 'faturamento'), h(async (req, res) => {
  res.json(await tx(req, (db) => shm.servicos(db, req.ctx, req.query.todos === '1')));
}));
api.post('/walk-in/services', allow('admin'), h(async (req, res) => {
  const b = shm.servicoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => shm.criarServico(db, req.ctx, b)));
}));
api.post('/walk-in/services/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => shm.desativarServico(db, req.ctx, id)));
}));
api.get('/walk-in/availability', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const q = shm.disponibilidadeSchema.parse(req.query);
  res.json(await tx(req, (db) => shm.disponibilidade(db, req.ctx, q)));
}));
api.post('/walk-in/bookings', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const b = shm.reservaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => shm.reservar(db, req.ctx, b)));
}));
api.get('/walk-in/bookings', allow(...STAFF), h(async (req, res) => {
  const q = shm.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => shm.painel(db, req.ctx, q)));
}));
api.post('/walk-in/bookings/:id/cancel', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = shm.cancelarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => shm.cancelar(db, req.ctx, id, b)));
}));
api.post('/walk-in/bookings/:id/arrive', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => shm.chegada(db, req.ctx, id)));
}));
api.post('/walk-in/bookings/:id/finish', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => shm.atender(db, req.ctx, id)));
}));
api.post('/walk-in/close-day', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = shm.fecharSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => shm.fecharDia(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- taxa de falta e cancelamento tardio (ADR-175)
api.get('/fee-policies', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => txf.politicas(db)));
}));
api.post('/fee-policies', allow('admin'), h(async (req, res) => {
  const b = txf.politicaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => txf.criarPolitica(db, req.ctx, b)));
}));
api.post('/fee-policies/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => txf.desativarPolitica(db, req.ctx, id)));
}));
api.get('/appointment-fees', allow(...STAFF), h(async (req, res) => {
  const q = txf.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => txf.lista(db, q)));
}));
api.post('/appointment-fees/:id/pay', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = txf.pagarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => txf.pagar(db, req.ctx, id, b)));
}));
api.post('/appointment-fees/:id/waive', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = txf.isentarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => txf.isentar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- orientações pós-procedimento (ADR-176)
api.get('/aftercare-instructions', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => opp.lista(db)));
}));
api.post('/aftercare-instructions', allow('admin'), h(async (req, res) => {
  const b = opp.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => opp.criar(db, req.ctx, b)));
}));
api.post('/aftercare-instructions/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => opp.desativar(db, req.ctx, id)));
}));
api.post('/aftercare-sends', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = z.object({ protocolo: z.string().trim().min(3).max(40) }).strict().parse(req.body ?? {});
  res.status(201).json(await tx(req, async (db) => {
    const { rows: [a] } = await db.query(`SELECT id FROM appointments WHERE protocol = $1`, [b.protocolo]);
    if (!a) throw new AppError(404, 'NAO_ENCONTRADO', 'Agendamento não encontrado');
    return opp.enviar(db, req.ctx, a.id, 'manual');
  }));
}));
api.get('/appointments/:id/aftercare', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json({ envios: await tx(req, (db) => opp.envios(db, id)) });
}));
api.post('/appointments/:id/aftercare', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.status(201).json(await tx(req, (db) => opp.enviar(db, req.ctx, id, 'manual')));
}));

// ---------------------------------------------------------------- limite diário por profissional (ADR-177)
api.get('/daily-limits', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ldp.lista(db, req.ctx)));
}));
api.post('/daily-limits', allow('admin'), h(async (req, res) => {
  const b = ldp.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ldp.criar(db, req.ctx, b)));
}));
api.post('/daily-limits/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ldp.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- reativação de pacientes sem retorno (ADR-178)
api.get('/reactivation', allow('recepcao', 'admin'), h(async (req, res) => {
  const q = rea.candidatosSchema.parse(req.query);
  res.json(await tx(req, (db) => rea.lista(db, req.ctx, q)));
}));
api.post('/reactivation/send', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = rea.enviarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => rea.enviar(db, req.ctx, b)));
}));
api.get('/reactivation/results', allow('recepcao', 'admin'), h(async (req, res) => {
  const q = rea.resultadoSchema.parse(req.query);
  res.json(await tx(req, (db) => rea.resultado(db, q)));
}));

// ---------------------------------------------------------------- pontualidade e duração real (ADR-179)
api.get('/punctuality', allow(...STAFF), h(async (req, res) => {
  const q = pnt.relatorioSchema.parse(req.query);
  res.json(await tx(req, (db) => pnt.relatorio(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- duplicidade por especialidade (ADR-180)
api.get('/duplicate-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dup.lista(db)));
}));
api.post('/duplicate-rules', allow('admin'), h(async (req, res) => {
  const b = dup.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dup.criar(db, req.ctx, b)));
}));
api.post('/duplicate-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => dup.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- restrição de idade e sexo (ADR-181)
api.get('/booking-restrictions', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rpx.lista(db)));
}));
api.post('/booking-restrictions', allow('admin'), h(async (req, res) => {
  const b = rpx.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rpx.criar(db, req.ctx, b)));
}));
api.post('/booking-restrictions/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rpx.desativar(db, req.ctx, id)));
}));
const sexoPacienteSchema = rpx.sexoSchema.extend({
  paciente: z.object({ cpf: z.string().optional(), telefone: z.string().optional(), prontuario: z.string().optional(), id: z.string().uuid().optional() }).strict(),
});
api.post('/patients/sex', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const b = sexoPacienteSchema.parse(req.body ?? {});
  res.json(await tx(req, async (db) => rpx.definirSexo(db, req.ctx, (await resolvePatient(db, req.ctx, b.paciente)).id, { sexo: b.sexo })));
}));

// ---------------------------------------------------------------- mutirão de atendimento (ADR-182)
api.get('/task-forces', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => mut.lista(db, req.ctx)));
}));
api.post('/task-forces', allow('admin'), h(async (req, res) => {
  const b = mut.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => mut.criar(db, req.ctx, b)));
}));
api.get('/task-forces/:id/invitations', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => mut.convidados(db, req.ctx, id)));
}));
api.post('/task-forces/:id/invite', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = mut.convocarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => mut.convocar(db, req.ctx, id, b)));
}));
api.post('/task-forces/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = mut.cancelarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => mut.cancelar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- comprovante de agendamento (ADR-183)
api.post('/appointments/:id/receipt', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const { r, portal } = await tx(req, async (db) => ({   // ADR-672: emite o portal no ato do comprovante
    r: await cmp.emitir(db, req.ctx, id, (v) => `${baseLink(req)}/verificar/${v}`),
    portal: await portalSvc.garantirLinkDoAgendamento(db, req.ctx, id, baseLink(req)),
  }));
  const out: typeof r & { portal?: unknown } = { ...r, portal };
  if (portal?.link) out.mensagem_whatsapp = `${r.mensagem_whatsapp}\n\n🔐 Seu portal do paciente: ${portal.link}`;
  res.status(r.ja_emitido ? 200 : 201).json(out);
}));
api.get('/appointments/:id/receipt/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const { r, kit, extras, portal } = await tx(req, async (db) => {
    const rr = await cmp.emitir(db, req.ctx, id, (v) => `${baseLink(req)}/verificar/${v}`);
    return { r: rr, kit: await rf.kitHtml(db, id), extras: await cmp.extrasImpressos(db, req.ctx, id, rr.url),
      portal: await portalSvc.garantirLinkDoAgendamento(db, req.ctx, id, baseLink(req)) };
  });
  res.type('html').setHeader('Content-Disposition', `inline; filename="${r.codigo}.html"`);
  res.send(cmp.paginaImpressa(r, req.ctx.tenantName, req.ctx.timezone, r.url, '', kit, { ...extras, portalHtml: cmp.portalBlocoImpresso(portal) }));
}));

// ---------------------------------------------------------------- check-out da consulta (ADR-184)
api.get('/checkout', allow(...STAFF), h(async (req, res) => {
  const q = cko.filaSchema.parse(req.query);
  res.json(await tx(req, (db) => cko.fila(db, req.ctx, q)));
}));
api.get('/checkout/indicators', allow(...STAFF), h(async (req, res) => {
  const q = cko.indicadorSchema.parse(req.query);
  res.json(await tx(req, (db) => cko.indicador(db, req.ctx, q)));
}));
api.get('/appointments/:id/checkout', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cko.ver(db, id)));
}));
api.post('/appointments/:id/checkout', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cko.concluirSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => cko.concluir(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- janela de envio do WhatsApp (ADR-185)
api.get('/send-window', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => jen.atual(db)));
}));
api.post('/send-window', allow('admin'), h(async (req, res) => {
  const b = jen.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => jen.criar(db, req.ctx, b)));
}));
api.post('/send-window/deactivate', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => jen.desativar(db, req.ctx)));
}));
api.post('/send-window/release', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => jen.liberar(db, req.ctx)));
}));

// ---------------------------------------------------------------- atendimentos sem desfecho e falta automática (ADR-709)
api.get('/unresolved-appointments', allow('recepcao', 'admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => sdf.listar(db, req.ctx)));
}));
api.put('/unresolved-appointments/settings', allow('admin'), h(async (req, res) => {
  const b = sdf.configSchema.parse(req.body);
  res.json(await tx(req, (db) => sdf.configurar(db, req.ctx, b)));
}));
api.post('/unresolved-appointments/batch', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = sdf.loteSchema.parse(req.body);
  res.json(await tx(req, (db) => sdf.lote(db, req.ctx, b)));
}));
api.post('/unresolved-appointments/:id/correct', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = sdf.corrigirSchema.parse(req.body);
  res.json(await tx(req, (db) => sdf.corrigir(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- recurso de negativa do convênio (ADR-710)
const RNG = ['recepcao', 'faturamento', 'admin'] as const;
api.get('/authorization-appeals', allow(...RNG), h(async (req, res) => {
  const q = rng.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => rng.painel(db, req.ctx, q)));
}));
api.post('/authorization-appeals', allow(...RNG), h(async (req, res) => {
  const b = rng.abrirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rng.abrir(db, req.ctx, b)));
}));
api.get('/authorization-appeals/:id', allow(...RNG), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rng.ver(db, req.ctx, id)));
}));
api.get('/authorization-appeals/:id/print', allow(...RNG), h(async (req, res) => {
  const id = uuidParam(req);
  res.type('html').send(await tx(req, (db) => rng.imprimir(db, req.ctx, id)));
}));
api.put('/authorization-appeals/:id', allow(...RNG), h(async (req, res) => {
  const id = uuidParam(req), b = rng.prepararSchema.parse(req.body);
  res.json(await tx(req, (db) => rng.preparar(db, req.ctx, id, b)));
}));
api.post('/authorization-appeals/:id/send', allow(...RNG), h(async (req, res) => {
  const id = uuidParam(req), b = rng.enviarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => rng.enviar(db, req.ctx, id, b)));
}));
api.post('/authorization-appeals/:id/notes', allow(...RNG), h(async (req, res) => {
  const id = uuidParam(req), b = rng.andamentoSchema.parse(req.body);
  res.json(await tx(req, (db) => rng.andamento(db, req.ctx, id, b)));
}));
api.post('/authorization-appeals/:id/result', allow('faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = rng.resultadoSchema.parse(req.body);
  res.json(await tx(req, (db) => rng.resultado(db, req.ctx, id, b)));
}));
api.post('/authorization-appeals/:id/close', allow(...RNG), h(async (req, res) => {
  const id = uuidParam(req), b = rng.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => rng.encerrar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- autorização prévia com prazo (ADR-186)
api.get('/authorization-requests', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => apv.painel(db)));
}));
api.post('/authorization-requests', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const b = apv.solicitarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => apv.solicitar(db, req.ctx, b)));
}));
api.get('/appointments/:id/authorization-requests', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => apv.doAgendamento(db, id)));
}));
api.post('/authorization-requests/:id/answer', allow('faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = apv.responderSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => apv.responder(db, req.ctx, id, b)));
}));
api.post('/authorization-requests/:id/cancel', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = apv.cancelarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => apv.cancelar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- avisos da agenda (ADR-187)
api.get('/schedule-notices', allow(...STAFF), h(async (req, res) => {
  const q = avg.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => avg.lista(db, req.ctx, q)));
}));
api.post('/schedule-notices', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = avg.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => avg.criar(db, req.ctx, b)));
}));
api.post('/schedule-notices/:id/deactivate', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => avg.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- distribuição equilibrada (ADR-189)
api.get('/balanced-distribution', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => dsq.lista(db))); }));
api.get('/balanced-distribution/load', allow(...STAFF), h(async (req, res) => {
  const q = dsq.cargaSchema.parse(req.query);
  res.json(await tx(req, (db) => dsq.painel(db, q)));
}));
api.post('/balanced-distribution', allow('admin'), h(async (req, res) => {
  const b = dsq.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dsq.criar(db, req.ctx, b)));
}));
api.post('/balanced-distribution/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => dsq.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- limite de marcações futuras (ADR-191)
api.get('/future-booking-limits', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => lmf.lista(db))); }));
api.post('/future-booking-limits', allow('admin'), h(async (req, res) => {
  const b = lmf.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lmf.criar(db, req.ctx, b)));
}));
api.post('/future-booking-limits/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lmf.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- lembrete do dia (ADR-192)
api.get('/same-day-reminders', allow(...STAFF), h(async (req, res) => {
  const q = lmd.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => lmd.painel(db, req.ctx, q)));
}));
api.get('/same-day-reminders/settings', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => lmd.config(db))); }));
api.post('/same-day-reminders/settings', allow('admin'), h(async (req, res) => {
  const b = lmd.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lmd.definir(db, req.ctx, b)));
}));
api.post('/same-day-reminders/settings/deactivate', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => lmd.desativar(db, req.ctx)));
}));
api.post('/same-day-reminders/:id/release', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lmd.liberarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => lmd.liberar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- pesquisa de satisfação (NPS) pelo WhatsApp (ADR-653)
api.get('/satisfaction-surveys/settings', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => pwa.config(db))); }));
api.post('/satisfaction-surveys/settings', allow('admin'), h(async (req, res) => {
  const b = pwa.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pwa.definir(db, req.ctx, b)));
}));
api.post('/satisfaction-surveys/settings/deactivate', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => pwa.desativar(db, req.ctx)));
}));

// ---------------------------------------------------------------- lembrete escalonado configurável (ADR-654)
api.get('/staggered-reminders/settings', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => lesc.config(db))); }));
api.post('/staggered-reminders/settings', allow('admin'), h(async (req, res) => {
  const b = lesc.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lesc.definir(db, req.ctx, b)));
}));
api.post('/staggered-reminders/settings/deactivate', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => lesc.desativar(db, req.ctx)));
}));

// ---------------------------------------------------------------- prazo de cancelamento (ADR-193)
api.get('/cancellation-deadlines', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => pzc.lista(db, req.ctx))); }));
api.post('/cancellation-deadlines', allow('admin'), h(async (req, res) => {
  const b = pzc.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pzc.criar(db, req.ctx, b)));
}));
api.post('/cancellation-deadlines/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pzc.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- liberação automática (ADR-194)
api.get('/auto-release', allow(...STAFF), h(async (req, res) => {
  const q = lba.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => lba.painel(db, req.ctx, q)));
}));
api.post('/auto-release/settings', allow('admin'), h(async (req, res) => {
  const b = lba.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lba.definir(db, req.ctx, b)));
}));
api.post('/auto-release/settings/deactivate', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => lba.desativar(db, req.ctx)));
}));
api.post('/auto-release/process', allow('recepcao', 'admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => lba.processar(db, req.ctx)));
}));

// ---------------------------------------------------------------- fila virtual (ADR-195)
api.get('/virtual-queue', allow(...STAFF), h(async (req, res) => {
  const q = fvt.previaSchema.parse(req.query);
  res.json(await tx(req, (db) => fvt.previa(db, req.ctx, q)));
}));
api.get('/virtual-queue/settings', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => fvt.config(db))); }));
api.post('/virtual-queue/settings', allow('admin'), h(async (req, res) => {
  const b = fvt.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => fvt.definir(db, req.ctx, b)));
}));
api.post('/virtual-queue/settings/deactivate', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => fvt.desativar(db, req.ctx)));
}));

// ---------------------------------------------------------------- previsão de demanda (ADR-196)
api.get('/demand-forecast', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const q = pvd.previsaoSchema.parse(req.query);
  res.json(await tx(req, (db) => pvd.previsao(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- oferta em cascata (ADR-197)
api.get('/waitlist-offers', allow(...STAFF), h(async (req, res) => {
  const q = ocs.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => ocs.painel(db, req.ctx, q)));
}));
api.get('/waitlist-offers/settings', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => ocs.config(db))); }));
api.post('/waitlist-offers/settings', allow('admin'), h(async (req, res) => {
  const b = ocs.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ocs.definir(db, req.ctx, b)));
}));
api.post('/waitlist-offers/settings/deactivate', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => ocs.desativar(db, req.ctx)));
}));
api.post('/waitlist-offers/:id/accept', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ocs.respostaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ocs.aceitar(db, req.ctx, id, b)));
}));
api.post('/waitlist-offers/:id/decline', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ocs.respostaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => ocs.recusar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- agendamento em família (ADR-198)
api.get('/family-slots', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const q = fam.buscaSchema.parse(req.query);
  res.json(await tx(req, (db) => fam.buscar(db, req.ctx, q)));
}));
api.post('/appointments/family', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const b = fam.marcarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => fam.marcar(db, req.ctx, b)));
}));
api.get('/family-bookings', allow(...STAFF), h(async (req, res) => {
  const q = fam.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => fam.lista(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- convite de agendamento (ADR-199)
api.get('/booking-invites', allow(...STAFF), h(async (req, res) => {
  const q = cvt.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => cvt.lista(db, req.ctx, q)));
}));
api.post('/booking-invites', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = cvt.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cvt.criar(db, req.ctx, b, baseLink(req))));
}));
api.post('/booking-invites/:id/cancel', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cvt.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => cvt.cancelar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- bloqueio por débito (ADR-200)
api.get('/debt-blocks', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => bdb.config(db))); }));
api.post('/debt-blocks/settings', allow('admin'), h(async (req, res) => {
  const b = bdb.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => bdb.definir(db, req.ctx, b)));
}));
api.post('/debt-blocks/settings/deactivate', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => bdb.desativar(db, req.ctx)));
}));

// ---------------------------------------------------------------- antecipação de consulta (ADR-201)
api.post('/appointments/:id/early-request', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ant.pedidoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ant.pedir(db, req.ctx, id, b)));
}));
// a equipe informa o protocolo
const idDoProtocolo = async (db: any, protocolo: string) => {
  const { rows: [a] } = await db.query(`SELECT id FROM appointments WHERE protocol = upper($1)`, [protocolo]);
  if (!a) throw new AppError(404, 'NAO_ENCONTRADO', 'Agendamento não encontrado');
  return a.id as string;
};
const protocoloSchema = z.object({ protocolo: z.string().trim().min(3).max(40) });
api.post('/early-requests', allow('recepcao', 'admin'), h(async (req, res) => {
  const { protocolo, ...resto } = ant.pedidoSchema.extend(protocoloSchema.shape).parse(req.body ?? {});
  res.status(201).json(await tx(req, async (db) => ant.pedir(db, req.ctx, await idDoProtocolo(db, protocolo), resto)));
}));
api.get('/early-requests', allow(...STAFF), h(async (req, res) => {
  const q = ant.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => ant.painel(db, req.ctx, q)));
}));
api.post('/early-requests/:id/cancel', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ant.donoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => ant.cancelar(db, req.ctx, id, b)));
}));
api.post('/early-offers/:id/accept', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ant.donoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => ant.aceitar(db, req.ctx, id, b)));
}));
api.post('/early-offers/:id/decline', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ant.donoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => ant.recusar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- ceder a vaga (ADR-202)
api.post('/appointments/:id/transfer', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cvg.cederSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cvg.ceder(db, req.ctx, id, b)));
}));
api.post('/appointment-transfers', allow('recepcao', 'admin'), idempotency(), h(async (req, res) => {
  const { protocolo, ...resto } = cvg.cederSchema.extend(protocoloSchema.shape).parse(req.body ?? {});
  res.status(201).json(await tx(req, async (db) => cvg.ceder(db, req.ctx, await idDoProtocolo(db, protocolo), resto)));
}));
api.get('/appointment-transfers', allow(...STAFF), h(async (req, res) => {
  const q = cvg.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => cvg.lista(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- sobreaviso do dia (ADR-203)
api.get('/standby', allow(...STAFF), h(async (req, res) => {
  const q = sbv.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => sbv.lista(db, req.ctx, q)));
}));
api.post('/standby', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const b = sbv.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sbv.criar(db, req.ctx, b)));
}));
api.post('/standby/:id/cancel', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sbv.donoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => sbv.cancelar(db, req.ctx, id, b)));
}));
api.post('/standby/:id/accept', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sbv.aceitarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sbv.aceitar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- agenda do dia do profissional (ADR-204)
api.get('/professional-agendas', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => agp.lista(db))); }));
api.get('/professional-agendas/preview', allow(...STAFF), h(async (req, res) => {
  const q = agp.previaSchema.parse(req.query);
  res.json(await tx(req, (db) => agp.previa(db, req.ctx, q)));
}));
api.post('/professional-agendas', allow('admin'), h(async (req, res) => {
  const b = agp.configSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => agp.definir(db, req.ctx, b)));
}));
api.post('/professional-agendas/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => agp.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- troca de horário entre pacientes (ADR-205)
api.get('/appointment-swaps', allow(...STAFF), h(async (req, res) => {
  const q = trc.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => trc.lista(db, req.ctx, q)));
}));
api.post('/appointment-swaps', allow('recepcao', 'admin'), idempotency(), h(async (req, res) => {
  const b = trc.trocarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => trc.trocar(db, req.ctx, b)));
}));

// ---------------------------------------------------------------- segunda opinião (ADR-206)
api.get('/second-opinions', allow(...STAFF), h(async (req, res) => {
  const q = sop.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => sop.lista(db, req.ctx, q)));
}));
api.post('/second-opinions', allow('recepcao', 'admin'), idempotency(), h(async (req, res) => {
  const b = sop.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => sop.criar(db, req.ctx, b)));
}));
api.post('/second-opinions/:id/triage', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sop.triagemSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => sop.triar(db, req.ctx, id, b)));
}));
api.post('/second-opinions/:id/schedule', allow('recepcao', 'admin'), idempotency(), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sop.marcarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => sop.marcar(db, req.ctx, id, b)));
}));
api.post('/second-opinions/:id/cancel', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sop.cancelarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => sop.cancelar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- prazo clínico na lista de espera (ADR-207)
api.get('/waitlist/deadlines', allow(...STAFF), h(async (req, res) => {
  const q = pcl.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => pcl.painel(db, req.ctx, q)));
}));
api.post('/waitlist/:id/deadline', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pcl.definirSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => pcl.definir(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- retorno pós-alta (ADR-209)
api.get('/discharge-followup-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => psa.regras(db)));
}));
api.post('/discharge-followup-rules', allow('admin'), h(async (req, res) => {
  const b = psa.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => psa.criarRegra(db, req.ctx, b)));
}));
api.post('/discharge-followup-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => psa.desativarRegra(db, req.ctx, id)));
}));
api.get('/discharge-followups', allow(...STAFF), h(async (req, res) => {
  const q = psa.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => psa.painel(db, req.ctx, q)));
}));
api.post('/discharge-followups/:id/schedule', allow('recepcao', 'admin'), idempotency(), h(async (req, res) => {
  const id = uuidParam(req); const b = psa.marcarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => psa.marcar(db, req.ctx, id, b)));
}));
api.post('/discharge-followups/:id/dismiss', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = psa.dispensarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => psa.dispensar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- agenda durante a internação (ADR-210)
api.get('/inpatient-appointments', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => agi.painel(db)));
}));
api.post('/inpatient-appointments/:id/review', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = agi.decidirSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => agi.decidir(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- pedido de retorno de ligação (ADR-211)
api.get('/callbacks', allow(...STAFF), h(async (req, res) => {
  const q = rlg.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => rlg.lista(db, q)));
}));
api.post('/callbacks', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const b = rlg.criarSchema.parse(req.body ?? {});
  const r = await tx(req, (db) => rlg.criar(db, req.ctx, b));
  res.status(r.ja_existia ? 200 : 201).json(r);
}));
api.post('/callbacks/:id/attempts', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = rlg.tentativaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rlg.tentativa(db, req.ctx, id, b)));
}));
api.post('/callbacks/:id/cancel', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = rlg.cancelarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => rlg.cancelar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- acompanhante obrigatório (ADR-212)
api.get('/companion-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => acp.regras(db)));
}));
api.post('/companion-rules', allow('admin'), h(async (req, res) => {
  const b = acp.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => acp.criarRegra(db, req.ctx, b)));
}));
api.post('/companion-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => acp.desativarRegra(db, req.ctx, id)));
}));
api.get('/companions', allow(...STAFF), h(async (req, res) => {
  const q = acp.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => acp.painel(db, req.ctx, q)));
}));
api.post('/appointments/:id/companion', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = acp.informarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => acp.informar(db, req.ctx, id, b)));
}));
api.post('/appointments/:id/companion/check', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = acp.conferirSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => acp.conferir(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- aviso de atraso (ADR-213)
api.get('/late-tolerances', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => lat.tolerancias(db)));
}));
api.post('/late-tolerances', allow('admin'), h(async (req, res) => {
  const b = lat.toleranciaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lat.criarTolerancia(db, req.ctx, b)));
}));
api.post('/late-tolerances/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lat.desativarTolerancia(db, req.ctx, id)));
}));
api.get('/late-notices', allow(...STAFF), h(async (req, res) => {
  const q = lat.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => lat.painel(db, req.ctx, q)));
}));
api.post('/appointments/:id/late', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = lat.avisoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => lat.avisar(db, req.ctx, id, b)));
}));
api.post('/late-notices/:id/reschedule', allow(...BOT_AND_STAFF), idempotency(), h(async (req, res) => {
  const id = uuidParam(req); const b = lat.remarcarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lat.remarcar(db, req.ctx, id, b)));
}));
api.post('/late-notices/:id/keep', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = lat.manterSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => lat.manter(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- preparo confirmado (ADR-214)
api.get('/prep-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ppc.regras(db)));
}));
api.post('/prep-rules', allow('admin'), h(async (req, res) => {
  const b = ppc.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ppc.criarRegra(db, req.ctx, b)));
}));
api.post('/prep-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ppc.desativarRegra(db, req.ctx, id)));
}));
api.get('/prep-confirmations', allow(...STAFF), h(async (req, res) => {
  const q = ppc.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => ppc.painel(db, req.ctx, q)));
}));
api.post('/appointments/:id/prep', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = ppc.respostaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => ppc.responder(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- precaução de contato na agenda (ADR-215)
api.get('/isolation-rooms', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => pcs.salas(db)));
}));
api.post('/isolation-rooms', allow('admin'), h(async (req, res) => {
  const b = pcs.salaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pcs.criarSala(db, req.ctx, b)));
}));
api.post('/isolation-rooms/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pcs.desativarSala(db, req.ctx, id)));
}));
api.get('/precaution-appointments', allow(...STAFF), h(async (req, res) => {
  const q = pcs.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => pcs.painel(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- hora-limite do jejum (ADR-225)
api.get('/fasting-cutoffs', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => jjh.regras(db)));
}));
api.post('/fasting-cutoffs', allow('admin'), h(async (req, res) => {
  const b = jjh.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => jjh.criar(db, req.ctx, b)));
}));
api.post('/fasting-cutoffs/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => jjh.desativar(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- limites clínicos numa aba só (ADR-347)
api.get('/clinical-limits', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => lcl.listar(db)));
}));
api.post('/clinical-limits/:chave', allow('admin'), h(async (req, res) => {
  const b = lcl.salvarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => lcl.salvar(db, req.ctx, String(req.params.chave), b)));
}));
api.post('/clinical-limits/:chave/deactivate', allow('admin'), h(async (req, res) => {
  const b = z.object({ motivo: z.string().trim().min(3).max(300).optional() }).strict().parse(req.body ?? {});
  res.json(await tx(req, (db) => lcl.desativar(db, req.ctx, String(req.params.chave), b.motivo)));
}));

// ---------------------------------------------------------------- função renal antes do contraste (ADR-226)
api.get('/contrast-renal-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => crn.configs(db)));
}));
api.post('/contrast-renal-settings', allow('admin'), h(async (req, res) => {
  const b = crn.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => crn.criarConfig(db, req.ctx, b)));
}));
api.post('/contrast-renal-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => crn.desativarConfig(db, req.ctx, id)));
}));
api.get('/contrast-renal-checks', allow(...STAFF), h(async (req, res) => {
  const q = crn.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => crn.painel(db, req.ctx, q)));
}));
api.post('/contrast-renal-checks/:id/recheck', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => crn.reavaliar(db, req.ctx, id)));
}));
api.post('/contrast-renal-checks/:id/release', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = crn.liberarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => crn.liberar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- alergia a látex na agenda (ADR-227)
api.get('/latex-appointments', allow(...STAFF), h(async (req, res) => {
  const q = ltx.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => ltx.painel(db, req.ctx, q)));
}));

// ---------------------------------------------------------------- alergia a contraste (ADR-228)
api.get('/contrast-allergy-premeds', allow(...STAFF), h(async (req, res) => {
  const q = acx.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => acx.painel(db, q)));
}));
api.post('/contrast-allergy-premeds/:id/premedicate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = acx.premedSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => acx.premedicar(db, req.ctx, id, b)));
}));
api.post('/contrast-allergy-premeds/:id/waive', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = acx.dispensaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => acx.dispensar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- segurança na ressonância (ADR-229)
api.get('/mri-screenings', allow(...STAFF), h(async (req, res) => {
  const q = srm.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => srm.painel(db, q)));
}));
api.post('/appointments/:id/mri-screening', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = srm.respostaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => srm.responder(db, req.ctx, id, b)));
}));
api.post('/mri-screenings/:id/review', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = srm.revisaoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => srm.revisar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- gestação e radiação (ADR-230)
api.get('/pregnancy-checks', allow(...STAFF), h(async (req, res) => {
  const q = gst.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => gst.painel(db, req.ctx, q)));
}));
api.post('/appointments/:id/pregnancy-check', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = gst.registroSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => gst.registrar(db, req.ctx, id, b)));
}));
api.post('/pregnancy-checks/:id/release', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = gst.liberarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => gst.liberar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- peso máximo do equipamento (ADR-231)
api.get('/equipment-weight-limits', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => peq.equipamentos(db)));
}));
api.post('/equipment-weight-limits/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = peq.limiteSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => peq.definirLimite(db, req.ctx, id, b)));
}));
api.get('/patients/:id/weight', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json({ paciente_id: id, peso: await tx(req, (db) => peq.pesoDo(db, id)) });
}));
api.post('/patients/:id/weight', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = peq.pesoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => peq.registrarPeso(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- diabético no jejum (ADR-232)
api.get('/diabetic-fasting', allow(...STAFF), h(async (req, res) => {
  const q = jdb.diaSchema.parse(req.query);
  res.json(await tx(req, async (db) => ({ ...(await jdb.painel(db, req.ctx, q)), configuracoes: (await jdb.configs(db)).itens })));
}));
api.post('/diabetic-fasting-settings', allow('admin'), h(async (req, res) => {
  const b = jdb.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => jdb.criarConfig(db, req.ctx, b)));
}));
api.post('/diabetic-fasting-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => jdb.desativarConfig(db, req.ctx, id)));
}));

// ---------------------------------------------------------------- anticoagulante no procedimento invasivo (ADR-233)
api.get('/anticoagulation-checks', allow(...STAFF), h(async (req, res) => {
  const q = acg.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => acg.painel(db, q)));
}));
api.post('/appointments/:id/anticoagulation', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = acg.registroSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => acg.registrar(db, req.ctx, id, b)));
}));
api.post('/anticoagulation-checks/:id/release', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = acg.liberarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => acg.liberar(db, req.ctx, id, b)));
}));
api.get('/bleeding-risk-procedures', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => acg.procedimentos(db)));
}));
api.post('/bleeding-risk-procedures/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = acg.riscoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => acg.definirRisco(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- dose de radiação acumulada (ADR-234)
api.get('/radiation-justifications', allow(...STAFF), h(async (req, res) => {
  const q = rad.painelSchema.parse(req.query);
  res.json(await tx(req, async (db) => ({ ...(await rad.painel(db, q)), configuracoes: (await rad.configs(db)).itens })));
}));
api.post('/radiation-justifications/:id/justify', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rad.justificarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => rad.justificar(db, req.ctx, id, b)));
}));
api.post('/radiation-settings', allow('admin'), h(async (req, res) => {
  const b = rad.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rad.criarConfig(db, req.ctx, b)));
}));
api.post('/radiation-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rad.desativarConfig(db, req.ctx, id)));
}));
api.get('/patients/:id/radiation-exposure', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rad.historico(db, id)));
}));

// ---------------------------------------------------------------- lotação da sala de espera (ADR-235)
api.get('/waiting-areas', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => sep.areas(db)));
}));
api.get('/waiting-areas/occupancy', allow(...STAFF), h(async (req, res) => {
  const q = sep.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => sep.painel(db, req.ctx, q)));
}));
api.post('/waiting-areas', allow('admin'), h(async (req, res) => {
  const b = sep.areaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => sep.criar(db, req.ctx, b)));
}));
api.put('/waiting-areas/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sep.areaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => sep.atualizar(db, req.ctx, id, b)));
}));
api.post('/waiting-areas/:id/rooms', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sep.salasSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => sep.definirSalas(db, req.ctx, id, b)));
}));
api.post('/waiting-areas/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => sep.desativar(db, req.ctx, id)));
}));

// ── Suspensão de medicamentos no preparo (ADR-236) ──
api.get('/medication-hold-rules', allow(...STAFF), h(async (_req, res) => {
  res.json(await tx(_req, (db) => smd.regras(db)));
}));
api.post('/medication-hold-rules', allow('admin'), h(async (req, res) => {
  const b = smd.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => smd.criar(db, req.ctx, b)));
}));
api.post('/medication-hold-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => smd.desativar(db, req.ctx, id)));
}));
api.get('/medication-hold-checks', allow(...STAFF), h(async (req, res) => {
  const q = smd.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => smd.painel(db, q)));
}));
api.post('/appointments/:id/medication-hold', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = smd.registroSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => smd.registrar(db, req.ctx, id, b)));
}));
api.post('/medication-hold-checks/:id/release', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = smd.liberarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => smd.liberar(db, req.ctx, id, b)));
}));

// ── Glicemia antes do PET-CT (ADR-237) ──
api.get('/pet-glucose', allow(...STAFF), h(async (req, res) => {
  const q = gpt.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => gpt.painel(db, req.ctx, q)));
}));
api.get('/pet-glucose-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => gpt.configs(db)));
}));
api.post('/pet-glucose-settings', allow('admin'), h(async (req, res) => {
  const b = gpt.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => gpt.criarConfig(db, req.ctx, b)));
}));
api.post('/pet-glucose-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => gpt.desativarConfig(db, req.ctx, id)));
}));
api.post('/appointments/:id/glucose', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = gpt.medicaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => gpt.medir(db, req.ctx, id, b)));
}));
api.post('/appointments/:id/glucose/release', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = gpt.liberarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => gpt.liberar(db, req.ctx, id, b)));
}));

// ── Sedação no exame (ADR-238) ──
api.get('/sedation-sessions', allow(...STAFF), h(async (req, res) => {
  const q = sed.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => sed.painel(db, req.ctx, q)));
}));
api.post('/sedation-sessions', allow('admin'), h(async (req, res) => {
  const b = sed.sessaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => sed.criarSessao(db, req.ctx, b)));
}));
api.post('/sedation-sessions/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => sed.cancelarSessao(db, req.ctx, id)));
}));
api.get('/sedation-procedures', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => sed.procedimentos(db)));
}));
api.put('/sedation-procedures/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sed.exigeSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => sed.definir(db, req.ctx, id, b)));
}));

// ── Sintomas respiratórios (ADR-239) ──
api.get('/respiratory-screenings', allow(...STAFF), h(async (req, res) => {
  const q = srs.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => srs.painel(db, req.ctx, q)));
}));
api.post('/appointments/:id/respiratory-screening', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = srs.triagemSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => srs.responder(db, req.ctx, id, b)));
}));
api.post('/respiratory-screenings/:id/conduct', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = srs.condutaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => srs.registrarConduta(db, req.ctx, id, b)));
}));

// ── Amamentação no exame (ADR-240) ──
api.get('/breastfeeding-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => amt.regras(db)));
}));
api.post('/breastfeeding-rules', allow('admin'), h(async (req, res) => {
  const b = amt.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => amt.criar(db, req.ctx, b)));
}));
api.post('/breastfeeding-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => amt.desativar(db, req.ctx, id)));
}));
api.get('/breastfeeding-checks', allow(...STAFF), h(async (req, res) => {
  const q = amt.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => amt.painel(db, req.ctx, q)));
}));
api.post('/appointments/:id/breastfeeding', allow(...BOT_AND_STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = amt.respostaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => amt.responder(db, req.ctx, id, b)));
}));

// ── Recuperação pós-sedação (ADR-241) ──
api.get('/sedation-recovery', allow(...STAFF), h(async (req, res) => {
  const q = rcp.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => rcp.painel(db, req.ctx, q)));
}));
api.get('/sedation-recovery-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rcp.configs(db)));
}));
api.post('/sedation-recovery-settings', allow('admin'), h(async (req, res) => {
  const b = rcp.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rcp.criarConfig(db, req.ctx, b)));
}));
api.post('/sedation-recovery-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rcp.desativarConfig(db, req.ctx, id)));
}));

// ── Ordem dos exames no dia (ADR-242) ──
api.get('/exam-order-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => oex.regras(db)));
}));
api.post('/exam-order-rules', allow('admin'), h(async (req, res) => {
  const b = oex.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => oex.criar(db, req.ctx, b)));
}));
api.post('/exam-order-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => oex.desativar(db, req.ctx, id)));
}));
api.get('/exam-order', allow(...STAFF), h(async (req, res) => {
  const q = oex.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => oex.painel(db, req.ctx, q)));
}));

// ── Acesso venoso difícil (ADR-243) ──
api.get('/difficult-iv-access', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => avd.pacientes(db)));
}));
api.post('/difficult-iv-access', allow(...STAFF), h(async (req, res) => {
  const b = avd.marcarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => avd.marcar(db, req.ctx, b)));
}));
api.post('/difficult-iv-access/:id/deactivate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => avd.desmarcar(db, req.ctx, id)));
}));
api.get('/difficult-iv-access/day', allow(...STAFF), h(async (req, res) => {
  const q = avd.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => avd.painel(db, req.ctx, q)));
}));
api.post('/iv-access-settings', allow('admin'), h(async (req, res) => {
  const b = avd.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => avd.criarConfig(db, req.ctx, b)));
}));
api.post('/iv-access-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => avd.desativarConfig(db, req.ctx, id)));
}));
api.get('/iv-procedures', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => avd.procedimentos(db)));
}));
api.put('/iv-procedures/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = avd.exigeSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => avd.definir(db, req.ctx, id, b)));
}));
api.post('/appointments/:id/iv-access', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = avd.registroSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => avd.registrar(db, req.ctx, id, b)));
}));
api.get('/patients/:id/iv-access', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => avd.historico(db, id)));
}));

// ── Horário de chegada (ADR-244) ──
api.get('/arrival-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => chg.regras(db)));
}));
api.post('/arrival-rules', allow('admin'), h(async (req, res) => {
  const b = chg.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => chg.criar(db, req.ctx, b)));
}));
api.post('/arrival-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => chg.desativar(db, req.ctx, id)));
}));
api.get('/arrivals', allow(...STAFF), h(async (req, res) => {
  const q = chg.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => chg.painel(db, req.ctx, q)));
}));

// ── Vacina antes do PET-CT (ADR-245) ──
api.get('/pet-vaccine-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => vpt.configs(db)));
}));
api.post('/pet-vaccine-settings', allow('admin'), h(async (req, res) => {
  const b = vpt.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => vpt.criarConfig(db, req.ctx, b)));
}));
api.post('/pet-vaccine-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => vpt.desativarConfig(db, req.ctx, id)));
}));
api.post('/appointments/:id/pet-vaccine', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = vpt.cienciaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => vpt.registrarCiencia(db, req.ctx, id, b)));
}));
api.get('/pet-vaccine', allow(...STAFF), h(async (req, res) => {
  const q = vpt.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => vpt.painel(db, req.ctx, q)));
}));

// ── Plaquetas antes da biópsia (ADR-246) ──
api.get('/platelet-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => plq.configs(db)));
}));
api.post('/platelet-settings', allow('admin'), h(async (req, res) => {
  const b = plq.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => plq.criarConfig(db, req.ctx, b)));
}));
api.post('/platelet-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => plq.desativarConfig(db, req.ctx, id)));
}));
api.post('/appointments/:id/platelet-release', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = plq.liberarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => plq.liberar(db, req.ctx, id, b)));
}));
api.get('/platelets', allow(...STAFF), h(async (req, res) => {
  const q = plq.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => plq.painel(db, req.ctx, q)));
}));

// ── Entrega do radiofármaco (ADR-247) ──
api.get('/radiopharm-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rfm.configs(db)));
}));
api.post('/radiopharm-settings', allow('admin'), h(async (req, res) => {
  const b = rfm.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rfm.criarConfig(db, req.ctx, b)));
}));
api.post('/radiopharm-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rfm.desativarConfig(db, req.ctx, id)));
}));
api.post('/radiopharm-deliveries', allow('admin'), h(async (req, res) => {
  const b = rfm.entregaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rfm.criarEntrega(db, req.ctx, b)));
}));
api.post('/radiopharm-deliveries/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rfm.cancelarEntrega(db, req.ctx, id)));
}));
api.get('/radiopharm-deliveries', allow(...STAFF), h(async (req, res) => {
  const q = rfm.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => rfm.painel(db, req.ctx, q)));
}));

// ── Claustrofobia na RM (ADR-248) ──
api.get('/claustrophobia-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => clf.configs(db)));
}));
api.post('/claustrophobia-settings', allow('admin'), h(async (req, res) => {
  const b = clf.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => clf.criarConfig(db, req.ctx, b)));
}));
api.post('/claustrophobia-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => clf.desativarConfig(db, req.ctx, id)));
}));
api.post('/appointments/:id/claustrophobia', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = clf.condutaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => clf.registrar(db, req.ctx, id, b)));
}));
api.get('/claustrophobia', allow(...STAFF), h(async (req, res) => {
  const q = clf.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => clf.painel(db, req.ctx, q)));
}));

// ── Neutropenia no exame (ADR-249) ──
api.get('/neutropenia-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ntp.configs(db)));
}));
api.post('/neutropenia-settings', allow('admin'), h(async (req, res) => {
  const b = ntp.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ntp.criarConfig(db, req.ctx, b)));
}));
api.post('/neutropenia-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ntp.desativarConfig(db, req.ctx, id)));
}));
api.post('/appointments/:id/neutropenia', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ntp.cienciaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ntp.registrar(db, req.ctx, id, b)));
}));
api.get('/neutropenia', allow(...STAFF), h(async (req, res) => {
  const q = ntp.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => ntp.painel(db, req.ctx, q)));
}));

// ── Peso no dia do PET-CT (ADR-250) ──
api.get('/pet-weight-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ppt.configs(db)));
}));
api.post('/pet-weight-settings', allow('admin'), h(async (req, res) => {
  const b = ppt.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ppt.criarConfig(db, req.ctx, b)));
}));
api.post('/pet-weight-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ppt.desativarConfig(db, req.ctx, id)));
}));
api.post('/appointments/:id/pet-weight', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ppt.medidaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ppt.medir(db, req.ctx, id, b)));
}));
api.get('/pet-weight', allow(...STAFF), h(async (req, res) => {
  const q = ppt.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => ppt.painel(db, req.ctx, q)));
}));

// ── Quimioterapia antes do PET-CT (ADR-251) ──
api.get('/chemo-pet-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => qpt.configs(db)));
}));
api.post('/chemo-pet-settings', allow('admin'), h(async (req, res) => {
  const b = qpt.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => qpt.criarConfig(db, req.ctx, b)));
}));
api.post('/chemo-pet-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => qpt.desativarConfig(db, req.ctx, id)));
}));
api.get('/chemo-pet', allow(...STAFF), h(async (req, res) => {
  const q = qpt.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => qpt.painel(db, req.ctx, q)));
}));

// ── Oxigênio no exame (ADR-252) ──
api.get('/oxygen-patients', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => oxg.pacientes(db)));
}));
api.post('/oxygen-patients', allow(...STAFF), h(async (req, res) => {
  const b = oxg.marcarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => oxg.marcar(db, req.ctx, b)));
}));
api.post('/oxygen-patients/:id/deactivate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => oxg.desmarcar(db, req.ctx, id)));
}));
api.put('/oxygen-rooms/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = oxg.salaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => oxg.definirSala(db, req.ctx, id, b)));
}));
api.get('/oxygen', allow(...STAFF), h(async (req, res) => {
  const q = oxg.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => oxg.painel(db, req.ctx, q)));
}));

// ── Paciente em diálise (ADR-253) ──
api.get('/dialysis-exam-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dlx.configs(db)));
}));
api.post('/dialysis-exam-settings', allow('admin'), h(async (req, res) => {
  const b = dlx.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dlx.criarConfig(db, req.ctx, b)));
}));
api.post('/dialysis-exam-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => dlx.desativarConfig(db, req.ctx, id)));
}));
api.get('/dialysis-exams', allow(...STAFF), h(async (req, res) => {
  const q = dlx.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => dlx.painel(db, req.ctx, q)));
}));

// ── Termo do contraste (ADR-254) ──
api.get('/contrast-consent-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => tcx.configs(db)));
}));
api.post('/contrast-consent-settings', allow('admin'), h(async (req, res) => {
  const b = tcx.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tcx.criarConfig(db, req.ctx, b)));
}));
api.post('/contrast-consent-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tcx.desativarConfig(db, req.ctx, id)));
}));
api.post('/patients/:id/contrast-consents', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tcx.termoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tcx.registrar(db, req.ctx, id, b)));
}));
api.get('/patients/:id/contrast-consents', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tcx.historico(db, id)));
}));
api.get('/contrast-consents', allow(...STAFF), h(async (req, res) => {
  const q = tcx.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => tcx.painel(db, req.ctx, q)));
}));

// ── Sala de captação do PET-CT (ADR-255) ──
api.get('/pet-uptake-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => cpt.configs(db)));
}));
api.post('/pet-uptake-settings', allow('admin'), h(async (req, res) => {
  const b = cpt.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => cpt.criarConfig(db, req.ctx, b)));
}));
api.post('/pet-uptake-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cpt.desativarConfig(db, req.ctx, id)));
}));
api.get('/pet-uptake', allow(...STAFF), h(async (req, res) => {
  const q = cpt.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => cpt.painel(db, req.ctx, q)));
}));

// ── Dose do contraste (ADR-256) ──
api.get('/contrast-dose-settings', allow(...STAFF), h(async (_req, res) => {
  res.json(await tx(_req, (db) => dsc.configs(db)));
}));
api.post('/contrast-dose-settings', allow('admin'), h(async (req, res) => {
  const b = dsc.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dsc.criarConfig(db, req.ctx, b)));
}));
api.post('/contrast-dose-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => dsc.desativarConfig(db, req.ctx, id)));
}));
api.get('/appointments/:id/contrast-dose', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => dsc.consultar(db, id)));
}));
api.post('/appointments/:id/contrast-dose', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dsc.doseSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dsc.registrar(db, req.ctx, id, b)));
}));
api.get('/contrast-doses', allow(...STAFF), h(async (req, res) => {
  const q = dsc.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => dsc.painel(db, req.ctx, q)));
}));

// ── Extravasamento do contraste (ADR-257) ──
api.post('/appointments/:id/extravasation', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = exv.registroSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => exv.registrar(db, req.ctx, id, b)));
}));
api.post('/extravasations', allow(...STAFF), h(async (req, res) => {   // pelo protocolo do exame
  const { protocolo, ...resto } = z.object({ protocolo: z.string().trim().min(3).max(40) }).passthrough().parse(req.body ?? {});
  const b = exv.registroSchema.parse(resto);
  res.status(201).json(await tx(req, async (db) => {
    const { rows: [a] } = await db.query(`SELECT id FROM appointments WHERE protocol = upper($1)`, [protocolo]);
    if (!a) throw notFound('Agendamento');
    return exv.registrar(db, req.ctx, a.id, b);
  }));
}));
api.post('/extravasations/:id/follow-up', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = exv.retornoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => exv.retorno(db, req.ctx, id, b)));
}));
api.get('/extravasations', allow(...STAFF), h(async (req, res) => {
  const q = exv.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => exv.lista(db, q)));
}));

// ── Prótese mamária na mamografia (ADR-258) ──
api.get('/breast-implant-settings', allow(...STAFF), h(async (_req, res) => {
  res.json(await tx(_req, (db) => pmm.configs(db)));
}));
api.post('/breast-implant-settings', allow('admin'), h(async (req, res) => {
  const b = pmm.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pmm.criarConfig(db, req.ctx, b)));
}));
api.post('/breast-implant-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pmm.desativarConfig(db, req.ctx, id)));
}));
api.get('/breast-implant-patients', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => pmm.pacientes(db)));
}));
api.post('/breast-implant-patients', allow(...STAFF), h(async (req, res) => {
  const b = pmm.marcarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pmm.marcar(db, req.ctx, b)));
}));
api.post('/breast-implant-patients/:id/deactivate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pmm.desmarcar(db, req.ctx, id)));
}));
api.get('/breast-implants', allow(...STAFF), h(async (req, res) => {
  const q = pmm.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => pmm.painel(db, req.ctx, q)));
}));

// ── Sensor de glicose (ADR-259) ──
api.get('/glucose-device-patients', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => sgl.pacientes(db)));
}));
api.post('/glucose-device-patients', allow(...STAFF), h(async (req, res) => {
  const b = sgl.marcarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => sgl.marcar(db, req.ctx, b)));
}));
api.post('/glucose-device-patients/:id/deactivate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => sgl.desmarcar(db, req.ctx, id)));
}));
api.post('/appointments/:id/glucose-device', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sgl.conferenciaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => sgl.registrar(db, req.ctx, id, b)));
}));
api.get('/glucose-devices', allow(...STAFF), h(async (req, res) => {
  const q = sgl.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => sgl.painel(db, req.ctx, q)));
}));

// ── Controle de qualidade do equipamento (ADR-260) ──
api.get('/qc-equipments', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => cqe.equipamentos(db)));
}));
api.put('/qc-equipments/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cqe.exigeSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => cqe.definir(db, req.ctx, id, b)));
}));
api.post('/equipments/:id/qc', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cqe.testeSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => cqe.registrar(db, req.ctx, id, b)));
}));
api.get('/qc', allow(...STAFF), h(async (req, res) => {
  const q = cqe.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => cqe.painel(db, req.ctx, q)));
}));

// ── Achado incidental (ADR-261) ──
api.post('/appointments/:id/incidental-findings', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = aci.registroSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => aci.registrar(db, req.ctx, id, b)));
}));
api.post('/incidental-findings', allow(...STAFF), h(async (req, res) => {   // pelo protocolo do exame
  const { protocolo, ...resto } = z.object({ protocolo: z.string().trim().min(3).max(40) }).passthrough().parse(req.body ?? {});
  const b = aci.registroSchema.parse(resto);
  res.status(201).json(await tx(req, async (db) => {
    const { rows: [a] } = await db.query(`SELECT id FROM appointments WHERE protocol = upper($1)`, [protocolo]);
    if (!a) throw notFound('Agendamento');
    return aci.registrar(db, req.ctx, a.id, b);
  }));
}));
api.post('/incidental-findings/:id/close', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = aci.fechamentoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => aci.fechar(db, req.ctx, id, b)));
}));
api.get('/incidental-findings', allow(...STAFF), h(async (req, res) => {
  const q = aci.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => aci.lista(db, req.ctx, q)));
}));

// ── Dupla leitura (ADR-262) ──
api.get('/double-reading-procedures', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dlt.procedimentos(db)));
}));
api.put('/double-reading-procedures/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dlt.exigeSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => dlt.definir(db, req.ctx, id, b)));
}));
api.post('/appointments/:id/readings', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dlt.leituraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dlt.registrar(db, req.ctx, id, b)));
}));
api.get('/double-readings', allow(...STAFF), h(async (req, res) => {
  const q = dlt.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => dlt.painel(db, q)));
}));

// ── Marcapasso na RM (ADR-263) ──
api.get('/cardiac-device-patients', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => mrm.pacientes(db)));
}));
api.post('/cardiac-device-patients', allow(...STAFF), h(async (req, res) => {
  const b = mrm.marcarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => mrm.marcar(db, req.ctx, b)));
}));
api.post('/cardiac-device-patients/:id/deactivate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => mrm.desmarcar(db, req.ctx, id)));
}));
api.post('/cardiac-device-sessions', allow('admin'), h(async (req, res) => {
  const b = mrm.sessaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => mrm.criarSessao(db, req.ctx, b)));
}));
api.post('/cardiac-device-sessions/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => mrm.cancelarSessao(db, req.ctx, id)));
}));
api.get('/cardiac-devices', allow(...STAFF), h(async (req, res) => {
  const q = mrm.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => mrm.painel(db, req.ctx, q)));
}));

// ── Bário antes da TC (ADR-264) ──
api.get('/barium-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => btc.configs(db)));
}));
api.post('/barium-settings', allow('admin'), h(async (req, res) => {
  const b = btc.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => btc.criarConfig(db, req.ctx, b)));
}));
api.post('/barium-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => btc.desativarConfig(db, req.ctx, id)));
}));
api.put('/barium-procedures/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = btc.usaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => btc.definirProcedimento(db, req.ctx, id, b)));
}));
api.get('/barium', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => btc.painel(db, req.ctx)));
}));

// ── Isolamento pós-iodoterapia (ADR-265) ──
api.post('/radioiodine-doses', allow(...STAFF), h(async (req, res) => {
  const b = iod.doseSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => iod.registrar(db, req.ctx, b)));
}));
api.post('/radioiodine-doses/:id/cancel', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = iod.cancelarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => iod.cancelar(db, req.ctx, id, b)));
}));
api.get('/radioiodine-doses', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => iod.painel(db, req.ctx)));
}));

// ── Data da menstruação (ADR-266) ──
api.get('/menstrual-window-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => jmn.regras(db)));
}));
api.post('/menstrual-window-rules', allow('admin'), h(async (req, res) => {
  const b = jmn.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => jmn.criarRegra(db, req.ctx, b)));
}));
api.post('/menstrual-window-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => jmn.desativarRegra(db, req.ctx, id)));
}));
api.post('/menstrual-dates', allow(...STAFF), h(async (req, res) => {
  const b = jmn.dumSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => jmn.registrarDum(db, req.ctx, b)));
}));
api.get('/menstrual-windows', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => jmn.painel(db, req.ctx)));
}));

// ── Tatuagem recente na RM (ADR-267) ──
api.get('/tattoo-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ttr.configs(db)));
}));
api.post('/tattoo-settings', allow('admin'), h(async (req, res) => {
  const b = ttr.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ttr.criarConfig(db, req.ctx, b)));
}));
api.post('/tattoo-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ttr.desativarConfig(db, req.ctx, id)));
}));
api.get('/tattoo-patients', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ttr.pacientes(db)));
}));
api.post('/tattoo-patients', allow(...STAFF), h(async (req, res) => {
  const b = ttr.tatuagemSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ttr.registrar(db, req.ctx, b)));
}));
api.post('/tattoo-patients/:id/deactivate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ttr.desativar(db, req.ctx, id)));
}));
api.get('/tattoos', allow(...STAFF), h(async (req, res) => {
  const q = ttr.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => ttr.painel(db, req.ctx, q)));
}));

// ── Cafeína antes do estresse (ADR-268) ──
api.get('/caffeine-procedures', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => caf.procedimentos(db)));
}));
api.put('/caffeine-procedures/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = caf.horasSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => caf.definir(db, req.ctx, id, b)));
}));
api.post('/appointments/:id/caffeine-check', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = caf.conferenciaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => caf.conferir(db, req.ctx, id, b)));
}));
api.get('/caffeine-checks', allow(...STAFF), h(async (req, res) => {
  const q = caf.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => caf.painel(db, req.ctx, q)));
}));

// ── Radiologista no contraste (ADR-269) ──
api.get('/contrast-supervision-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rdc.configs(db)));
}));
api.post('/contrast-supervision-settings', allow('admin'), h(async (req, res) => {
  const b = rdc.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rdc.criarConfig(db, req.ctx, b)));
}));
api.post('/contrast-supervision-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rdc.desativarConfig(db, req.ctx, id)));
}));
api.post('/radiologist-shifts', allow('admin'), h(async (req, res) => {
  const b = rdc.plantaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rdc.criarPlantao(db, req.ctx, b)));
}));
api.post('/radiologist-shifts/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rdc.cancelarPlantao(db, req.ctx, id)));
}));
api.get('/radiologist-shifts', allow(...STAFF), h(async (req, res) => {
  const q = rdc.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => rdc.painel(db, req.ctx, q)));
}));

// ── Exame interrompido (ADR-270) ──
api.post('/appointments/:id/interruption', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ein.registroSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ein.registrar(db, req.ctx, id, b)));
}));
api.post('/exam-interruptions/:id/dismiss', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ein.dispensaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => ein.dispensar(db, req.ctx, id, b)));
}));
api.get('/exam-interruptions', allow(...STAFF), h(async (req, res) => {
  const q = ein.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => ein.painel(db, q)));
}));

// ── Repetição de imagem (ADR-271) ──
api.get('/retake-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rpi.metas(db)));
}));
api.post('/retake-settings', allow('admin'), h(async (req, res) => {
  const b = rpi.metaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rpi.criarMeta(db, req.ctx, b)));
}));
api.post('/retake-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rpi.desativarMeta(db, req.ctx, id)));
}));
api.post('/appointments/:id/retakes', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rpi.repeticaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rpi.registrar(db, req.ctx, id, b)));
}));
api.get('/image-retakes', allow(...STAFF), h(async (req, res) => {
  const q = rpi.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => rpi.painel(db, q)));
}));

// ── Laudo urgente (ADR-272) ──
api.post('/appointments/:id/report-urgency', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lur.urgenciaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lur.marcar(db, req.ctx, id, b)));
}));
api.post('/report-urgencies/:id/cancel', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lur.cancelarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => lur.cancelar(db, req.ctx, id, b)));
}));
api.get('/report-urgencies', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => lur.painel(db)));
}));

// ── Distribuição de laudos (ADR-273) ──
api.get('/radiologist-competencies', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dsl.competencias(db)));
}));
api.post('/radiologist-competencies', allow('admin'), h(async (req, res) => {
  const b = dsl.competenciaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dsl.criarCompetencia(db, req.ctx, b)));
}));
api.post('/radiologist-competencies/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => dsl.desativarCompetencia(db, req.ctx, id)));
}));
api.post('/report-assignments/distribute', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dsl.distribuir(db, req.ctx)));
}));
api.post('/reports/:id/assign', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dsl.atribuirSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dsl.atribuir(db, req.ctx, id, b)));
}));
api.get('/report-assignments', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dsl.painel(db)));
}));

// ── Jejum da criança (ADR-274) ──
api.get('/pediatric-fasting-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => jcr.configuracao(db)));
}));
api.post('/pediatric-fasting-settings', allow('admin'), h(async (req, res) => {
  const b = jcr.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => jcr.configurar(db, req.ctx, b)));
}));
api.post('/pediatric-fasting-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => jcr.desativar(db, req.ctx, id)));
}));
api.get('/pediatric-fasting', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => jcr.painel(db, req.ctx)));
}));

// ── Validade do pedido médico (ADR-275) ──
api.get('/request-validity-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => vpd.regras(db)));
}));
api.post('/request-validity-settings', allow('admin'), h(async (req, res) => {
  const b = vpd.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => vpd.criarRegra(db, req.ctx, b)));
}));
api.post('/request-validity-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => vpd.desativarRegra(db, req.ctx, id)));
}));
api.post('/appointments/:id/medical-request', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = vpd.pedidoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => vpd.registrarPedido(db, req.ctx, id, b)));
}));
api.get('/medical-requests', allow(...STAFF), h(async (req, res) => {
  const q = vpd.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => vpd.painel(db, req.ctx, q)));
}));

// ── Retificação de laudo (ADR-276) ──
api.post('/reports/:id/amendments', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rtl.retificacaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rtl.retificar(db, req.ctx, id, b)));
}));
api.get('/reports/:id/amendments', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rtl.listar(db, id)));
}));
api.get('/report-amendments', allow(...STAFF), h(async (req, res) => {
  const q = rtl.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => rtl.painel(db, q)));
}));

// ── Exame anterior (ADR-277) ──
api.post('/appointments/:id/prior-exam', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = exa.registroSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => exa.registrar(db, req.ctx, id, b)));
}));
api.post('/prior-exams/:id/receive', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = exa.recebimentoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => exa.receber(db, req.ctx, id, b)));
}));
api.post('/prior-exams/:id/dismiss', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = exa.dispensaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => exa.dispensar(db, req.ctx, id, b)));
}));
api.get('/prior-exams', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => exa.painel(db, req.ctx)));
}));

// ── Cópia de imagens (ADR-278) ──
api.post('/appointments/:id/image-copies', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cpi.pedidoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => cpi.solicitar(db, req.ctx, id, b)));
}));
api.post('/image-copies/:id/deliver', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cpi.entregaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => cpi.entregar(db, req.ctx, id, b)));
}));
api.post('/image-copies/:id/cancel', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cpi.cancelamentoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => cpi.cancelar(db, req.ctx, id, b)));
}));
api.get('/image-copies', allow(...STAFF), h(async (req, res) => {
  const q = cpi.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => cpi.painel(db, req.ctx, q)));
}));

// ── Revisão por pares (ADR-279) ──
api.get('/peer-review-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => rvp.configs(db)));
}));
api.post('/peer-review-settings', allow('admin'), h(async (req, res) => {
  const b = rvp.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rvp.criarConfig(db, req.ctx, b)));
}));
api.post('/peer-review-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rvp.desativarConfig(db, req.ctx, id)));
}));
api.get('/peer-reviews/sample', allow(...STAFF), h(async (req, res) => {
  const q = rvp.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => rvp.amostra(db, q)));
}));
api.post('/reports/:id/peer-review', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rvp.revisaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rvp.revisar(db, req.ctx, id, b)));
}));
api.get('/peer-reviews', allow(...STAFF), h(async (req, res) => {
  const q = rvp.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => rvp.painel(db, q)));
}));

// ── Dose do exame e nível de referência (ADR-280) ──
api.get('/dose-reference-levels', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => drl.niveis(db)));
}));
api.post('/dose-reference-levels', allow('admin'), h(async (req, res) => {
  const b = drl.nivelSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => drl.criarNivel(db, req.ctx, b)));
}));
api.post('/dose-reference-levels/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => drl.desativarNivel(db, req.ctx, id)));
}));
api.post('/appointments/:id/doses', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = drl.doseSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => drl.registrar(db, req.ctx, id, b)));
}));
api.get('/exam-doses', allow(...STAFF), h(async (req, res) => {
  const q = drl.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => drl.painel(db, q)));
}));

// ── Dosímetro da equipe (ADR-281) ──
api.get('/dosimetry-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dsm.configs(db)));
}));
api.post('/dosimetry-settings', allow('admin'), h(async (req, res) => {
  const b = dsm.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dsm.criarConfig(db, req.ctx, b)));
}));
api.post('/dosimetry-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => dsm.desativarConfig(db, req.ctx, id)));
}));
api.post('/dosimeter-readings', allow('admin'), h(async (req, res) => {
  const b = dsm.leituraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dsm.registrar(db, req.ctx, b)));
}));
api.get('/dosimeter-readings', allow('admin'), h(async (req, res) => {
  const q = dsm.anoSchema.parse(req.query);
  res.json(await tx(req, (db) => dsm.painel(db, req.ctx, q)));
}));

// ── Hidratação antes do contraste (ADR-282) ──
api.get('/contrast-hydration-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => hid.configs(db)));
}));
api.post('/contrast-hydration-settings', allow('admin'), h(async (req, res) => {
  const b = hid.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => hid.criarConfig(db, req.ctx, b)));
}));
api.post('/contrast-hydration-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => hid.desativarConfig(db, req.ctx, id)));
}));
api.post('/appointments/:id/hydration', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = hid.registroSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => hid.registrar(db, req.ctx, id, b)));
}));
api.get('/contrast-hydrations', allow(...STAFF), h(async (req, res) => {
  const q = hid.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => hid.painel(db, req.ctx, q)));
}));

// ── Tempo de laudo (ADR-283) ──
api.get('/report-tat-targets', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => tml.metas(db)));
}));
api.post('/report-tat-targets', allow('admin'), h(async (req, res) => {
  const b = tml.metaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tml.criarMeta(db, req.ctx, b)));
}));
api.post('/report-tat-targets/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tml.desativarMeta(db, req.ctx, id)));
}));
api.get('/report-tat', allow(...STAFF), h(async (req, res) => {
  const q = tml.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => tml.painel(db, q)));
}));

// ── Protocolo do exame (ADR-284) ──
api.get('/exam-protocol-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => prx.regras(db)));
}));
api.post('/exam-protocol-rules', allow('admin'), h(async (req, res) => {
  const b = prx.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => prx.criarRegra(db, req.ctx, b)));
}));
api.post('/exam-protocol-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => prx.desativarRegra(db, req.ctx, id)));
}));
api.post('/appointments/:id/protocol', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = prx.protocoloSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => prx.registrar(db, req.ctx, id, b)));
}));
api.get('/exam-protocols', allow(...STAFF), h(async (req, res) => {
  const q = prx.filaSchema.parse(req.query);
  res.json(await tx(req, (db) => prx.fila(db, req.ctx, q)));
}));

// ── Correlação radiopatológica (ADR-285) ──
api.post('/appointments/:id/radpath', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = crp.casoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => crp.abrir(db, req.ctx, id, b)));
}));
api.post('/radpath-cases/:id/result', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = crp.resultadoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => crp.resultado(db, req.ctx, id, b)));
}));
api.get('/radpath', allow(...STAFF), h(async (req, res) => {
  const q = crp.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => crp.painel(db, req.ctx, q)));
}));

// ── Lateralidade do exame (ADR-286) ──
api.get('/laterality-procedures', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ltr.procedimentos(db)));
}));
api.post('/laterality-procedures', allow('admin'), h(async (req, res) => {
  const b = ltr.procSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ltr.marcarProcedimento(db, req.ctx, b)));
}));
api.post('/laterality-procedures/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ltr.desativarProcedimento(db, req.ctx, id)));
}));
api.post('/appointments/:id/laterality', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ltr.ladoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ltr.informar(db, req.ctx, id, b)));
}));
api.post('/appointments/:id/laterality/check', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ltr.conferenciaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ltr.conferir(db, req.ctx, id, b)));
}));
api.get('/exam-lateralities', allow(...STAFF), h(async (req, res) => {
  const q = ltr.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => ltr.painel(db, req.ctx, q)));
}));

// ── Lote do contraste (ADR-287) ──
api.get('/contrast-lots', allow(...STAFF), h(async (req, res) => {
  const q = lct.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => lct.painel(db, q)));
}));
api.get('/contrast-lots/:id/exams', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lct.exames(db, id)));
}));
api.post('/contrast-lots/:id/recall', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lct.recolhimentoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lct.recolher(db, req.ctx, id, b)));
}));
api.post('/contrast-lot-recalls/:id/contacts', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lct.contatoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lct.contato(db, req.ctx, id, b)));
}));

// ── Reação ao contraste (ADR-288) ──
api.post('/appointments/:id/contrast-reaction', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rcx.reacaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rcx.registrar(db, req.ctx, id, b)));
}));
api.get('/contrast-reactions', allow(...STAFF), h(async (req, res) => {
  const q = rcx.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => rcx.painel(db, q)));
}));

// ── Densidade mamária (ADR-289) ──
api.post('/appointments/:id/breast-density', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dms.densidadeSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dms.registrar(db, req.ctx, id, b)));
}));
api.post('/breast-density/:id/notice', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dms.avisoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dms.avisar(db, req.ctx, id, b)));
}));
api.get('/breast-density', allow(...STAFF), h(async (req, res) => {
  const q = dms.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => dms.painel(db, req.ctx, q)));
}));

// ── Habilitação do técnico (ADR-290) ──
api.get('/technologists', allow(...STAFF), h(async (req, res) => {
  const q = tch.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => tch.painel(db, req.ctx, q)));
}));
api.post('/technologists', allow('admin'), h(async (req, res) => {
  const b = tch.tecnicoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tch.criarTecnico(db, req.ctx, b)));
}));
api.post('/technologists/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tch.desativarTecnico(db, req.ctx, id)));
}));
api.post('/technologists/:id/qualifications', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tch.habilitacaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tch.habilitar(db, req.ctx, id, b)));
}));
api.post('/technologist-settings', allow('admin'), h(async (req, res) => {
  const b = tch.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tch.criarConfig(db, req.ctx, b)));
}));
api.post('/technologist-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tch.desativarConfig(db, req.ctx, id)));
}));
api.post('/appointments/:id/technologist', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tch.exameSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tch.registrarNoExame(db, req.ctx, id, b)));
}));

// ── Preparo intestinal (ADR-291) ──
api.get('/bowel-prep-procedures', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => pin.procedimentos(db)));
}));
api.post('/bowel-prep-procedures', allow('admin'), h(async (req, res) => {
  const b = pin.procSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pin.marcarProcedimento(db, req.ctx, b)));
}));
api.post('/bowel-prep-procedures/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pin.desativarProcedimento(db, req.ctx, id)));
}));
api.post('/appointments/:id/bowel-prep', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pin.prescricaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pin.prescrever(db, req.ctx, id, b)));
}));
api.post('/appointments/:id/bowel-prep/check', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pin.conferenciaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pin.conferir(db, req.ctx, id, b)));
}));
api.get('/bowel-preps', allow(...STAFF), h(async (req, res) => {
  const q = pin.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => pin.painel(db, req.ctx, q)));
}));

// ── Desinfecção do transdutor (ADR-292) ──
api.get('/ultrasound-probes', allow(...STAFF), h(async (req, res) => {
  const q = tdt.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => tdt.painel(db, req.ctx, q)));
}));
api.post('/ultrasound-probes', allow('admin'), h(async (req, res) => {
  const b = tdt.transdutorSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tdt.criarTransdutor(db, req.ctx, b)));
}));
api.post('/ultrasound-probes/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tdt.desativarTransdutor(db, req.ctx, id)));
}));
api.post('/ultrasound-probes/:id/disinfections', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tdt.desinfeccaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tdt.desinfetar(db, req.ctx, id, b)));
}));
api.post('/endocavitary-procedures', allow('admin'), h(async (req, res) => {
  const b = tdt.procSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tdt.marcarProcedimento(db, req.ctx, b)));
}));
api.post('/endocavitary-procedures/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tdt.desativarProcedimento(db, req.ctx, id)));
}));
api.post('/appointments/:id/probe', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tdt.usoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tdt.usarNoExame(db, req.ctx, id, b)));
}));

// ── Hélio da ressonância (ADR-293) ──
api.get('/mri-helium', allow(...STAFF), h(async (req, res) => {
  const q = hel.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => hel.painel(db, q)));
}));
api.post('/mri-helium-limits', allow('admin'), h(async (req, res) => {
  const b = hel.limiteSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => hel.criarLimite(db, req.ctx, b)));
}));
api.post('/mri-helium-limits/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => hel.desativarLimite(db, req.ctx, id)));
}));
api.post('/equipments/:id/helium-readings', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = hel.leituraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => hel.registrar(db, req.ctx, id, b)));
}));

// ── Aventais de chumbo (ADR-294) ──
api.get('/radiation-ppe', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => epr.painel(db, req.ctx)));
}));
api.post('/radiation-ppe', allow('admin'), h(async (req, res) => {
  const b = epr.epiSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => epr.criar(db, req.ctx, b)));
}));
api.post('/radiation-ppe/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => epr.desativar(db, req.ctx, id)));
}));
api.post('/radiation-ppe/:id/inspections', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = epr.inspecaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => epr.inspecionar(db, req.ctx, id, b)));
}));

// ── Rejeito radioativo (ADR-295) ──
api.get('/radioactive-waste', allow(...STAFF), h(async (req, res) => {
  const q = rjr.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => rjr.painel(db, q)));
}));
api.post('/radioactive-waste', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = rjr.rejeitoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rjr.registrar(db, req.ctx, b)));
}));
api.post('/radioactive-waste/:id/release', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rjr.liberacaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rjr.liberar(db, req.ctx, id, b)));
}));

// ── Angio-TC coronária (ADR-296) ──
api.get('/coronary-cta-rules', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => acr.regras(db)));
}));
api.post('/coronary-cta-rules', allow('admin'), h(async (req, res) => {
  const b = acr.regraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => acr.criarRegra(db, req.ctx, b)));
}));
api.post('/coronary-cta-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => acr.desativarRegra(db, req.ctx, id)));
}));
api.post('/appointments/:id/heart-rate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = acr.afericaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => acr.aferir(db, req.ctx, id, b)));
}));
api.get('/coronary-cta', allow(...STAFF), h(async (req, res) => {
  const q = acr.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => acr.painel(db, req.ctx, q)));
}));

// ── Acompanhante na RM (ADR-297) ──
api.post('/appointments/:id/mri-companion', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = arm.triagemSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => arm.triar(db, req.ctx, id, b)));
}));
api.get('/mri-companions', allow(...STAFF), h(async (req, res) => {
  const q = arm.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => arm.painel(db, req.ctx, q)));
}));

// ── Gerador de tecnécio (ADR-298) ──
api.get('/tc-generators', allow(...STAFF), h(async (req, res) => {
  const q = gtc.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => gtc.painel(db, req.ctx, q)));
}));
api.post('/tc-generators', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = gtc.geradorSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => gtc.criar(db, req.ctx, b)));
}));
api.post('/tc-generators/:id/deactivate', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => gtc.desativar(db, req.ctx, id)));
}));
api.post('/tc-generators/:id/elutions', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = gtc.eluicaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => gtc.eluir(db, req.ctx, id, b)));
}));

// ── QC do ativímetro (ADR-299) ──
api.get('/dose-calibrators', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => atv.painel(db, req.ctx)));
}));
api.post('/dose-calibrators', allow('admin'), h(async (req, res) => {
  const b = atv.ativimetroSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => atv.criar(db, req.ctx, b)));
}));
api.post('/dose-calibrators/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => atv.desativar(db, req.ctx, id)));
}));
api.post('/dose-calibrators/:id/tests', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = atv.testeSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => atv.testar(db, req.ctx, id, b)));
}));

// ── Contaminação radioativa (ADR-300) ──
api.get('/radiation-spills', allow(...STAFF), h(async (req, res) => {
  const q = ctm.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => ctm.painel(db, q)));
}));
api.post('/radiation-spills', allow(...STAFF), h(async (req, res) => {
  const b = ctm.ocorrenciaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ctm.registrar(db, req.ctx, b)));
}));
api.post('/radiation-spills/:id/wipe-tests', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ctm.esfregacoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ctm.esfregaco(db, req.ctx, id, b)));
}));

// ── Levantamento radiométrico (ADR-301) ──
api.get('/survey-points', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => lvr.painel(db, req.ctx)));
}));
api.post('/survey-points', allow('admin'), h(async (req, res) => {
  const b = lvr.pontoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lvr.criarPonto(db, req.ctx, b)));
}));
api.post('/survey-points/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lvr.desativarPonto(db, req.ctx, id)));
}));
api.post('/survey-points/:id/measurements', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lvr.medicaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => lvr.medir(db, req.ctx, id, b)));
}));

// ── Fontes seladas (ADR-302) ──
api.get('/sealed-sources', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => fsl.painel(db, req.ctx)));
}));
api.post('/sealed-sources', allow('admin'), h(async (req, res) => {
  const b = fsl.fonteSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => fsl.criar(db, req.ctx, b)));
}));
api.post('/sealed-sources/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => fsl.desativar(db, req.ctx, id)));
}));
api.post('/sealed-sources/:id/leak-tests', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fsl.fugaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => fsl.testarFuga(db, req.ctx, id, b)));
}));

// ── Trabalhadora gestante (ADR-303): dado sensível, só admin ──
api.get('/pregnant-workers', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => tgs.painel(db, req.ctx)));
}));
api.post('/pregnant-workers', allow('admin'), h(async (req, res) => {
  const b = tgs.declaracaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tgs.declarar(db, req.ctx, b)));
}));
api.post('/pregnant-workers/:id/close', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tgs.encerrar(db, req.ctx, id)));
}));
api.post('/pregnant-workers/:id/doses', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tgs.leituraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tgs.registrarLeitura(db, req.ctx, id, b)));
}));

// ── Pureza radioquímica (ADR-304) ──
api.get('/radiochemical-purity', allow(...STAFF), h(async (req, res) => {
  const q = pqr.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => pqr.painel(db, q)));
}));
api.get('/radiochemical-purity/batch', allow(...STAFF), h(async (req, res) => {
  const q = pqr.loteSchema.parse(req.query);
  res.json(await tx(req, (db) => pqr.consultar(db, q)));
}));
api.post('/radiochemical-purity', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = pqr.testeSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pqr.testar(db, req.ctx, b)));
}));

// ── Temperatura da geladeira (ADR-305) ──
api.get('/fridges', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => gel.painel(db)));
}));
api.post('/fridges', allow('admin'), h(async (req, res) => {
  const b = gel.geladeiraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => gel.criar(db, req.ctx, b)));
}));
api.post('/fridges/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => gel.desativar(db, req.ctx, id)));
}));
api.post('/fridges/:id/readings', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = gel.leituraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => gel.ler(db, req.ctx, id, b)));
}));

// ── Monitor de mãos e pés (ADR-306) ──
api.get('/hand-foot-checks', allow(...STAFF), h(async (req, res) => {
  const q = mpe.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => mpe.painel(db, q)));
}));
api.post('/hand-foot-checks', allow(...STAFF), h(async (req, res) => {
  const b = mpe.leituraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => mpe.registrar(db, req.ctx, b)));
}));

// ── Aquecedor de contraste (ADR-307) ──
api.get('/contrast-warmers', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => aqc.painel(db, req.ctx)));
}));
api.post('/contrast-warmers', allow('admin'), h(async (req, res) => {
  const b = aqc.estufaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => aqc.criar(db, req.ctx, b)));
}));
api.post('/contrast-warmers/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => aqc.desativar(db, req.ctx, id)));
}));
api.post('/contrast-warmers/:id/readings', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = aqc.leituraSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => aqc.ler(db, req.ctx, id, b)));
}));
api.post('/contrast-warmers/:id/bottles', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = aqc.frascoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => aqc.colocar(db, req.ctx, id, b)));
}));
api.post('/contrast-warmer-bottles/:id/remove', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = aqc.retiradaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => aqc.retirar(db, req.ctx, id, b)));
}));

// ── Preparo da iodoterapia (ADR-308) ──
api.get('/iodine-therapy-preps', allow(...STAFF), h(async (req, res) => {
  const q = pio.consultaSchema.parse(req.query);
  res.json(await tx(req, (db) => pio.listar(db, req.ctx, q)));
}));
api.post('/iodine-therapy-preps', allow(...STAFF), h(async (req, res) => {
  const b = pio.preparoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pio.conferir(db, req.ctx, b)));
}));
api.post('/iodine-prep-rules', allow('admin'), h(async (req, res) => {
  res.status(201).json(await tx(req, (db) => pio.ativarRegra(db, req.ctx)));
}));
api.post('/iodine-prep-rules/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pio.desativarRegra(db, req.ctx, id)));
}));

// ── Dose administrada (ADR-309) ──
api.get('/administered-doses', allow(...STAFF), h(async (req, res) => {
  const q = dad.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => dad.painel(db, req.ctx, q)));
}));
api.post('/appointments/:id/administered-dose', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = dad.doseSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dad.registrar(db, req.ctx, id, b)));
}));

// ── Dose pediátrica (ADR-310) ──
api.get('/pediatric-doses', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => dpd.listar(db)));
}));
api.get('/pediatric-doses/calc', allow(...STAFF), h(async (req, res) => {
  const q = dpd.calculoSchema.parse(req.query);
  res.json(dpd.calcular(q));
}));
api.post('/pediatric-doses', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = dpd.prescricaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => dpd.prescrever(db, req.ctx, b)));
}));

// ── Treinamento em radioproteção (ADR-311) ──
api.get('/radiation-trainings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => trr.painel(db, req.ctx)));
}));
api.post('/radiation-workers', allow('admin'), h(async (req, res) => {
  const b = trr.pessoaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => trr.criar(db, req.ctx, b)));
}));
api.post('/radiation-workers/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => trr.desativar(db, req.ctx, id)));
}));
api.post('/radiation-workers/:id/trainings', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = trr.treinamentoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => trr.treinar(db, req.ctx, id, b)));
}));

// ── Terapia com Lu-177 (ADR-312) ──
api.get('/lu177-cycles', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => luc.painel(db, req.ctx)));
}));
api.post('/lu177-cycles', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = luc.cicloSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => luc.registrar(db, req.ctx, b)));
}));
api.post('/lu177-cycles/:id/cancel', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = luc.cancelarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => luc.cancelar(db, req.ctx, id, b)));
}));

// ── Alta radiológica (ADR-313) ──
api.get('/radiological-discharges', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => alr.painel(db, req.ctx)));
}));
api.post('/radiological-discharges', allow(...STAFF), h(async (req, res) => {
  const b = alr.medicaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => alr.medir(db, req.ctx, b)));
}));
api.post('/discharge-limits', allow('admin'), h(async (req, res) => {
  const b = alr.limiteSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => alr.definirLimite(db, req.ctx, b)));
}));

// ── Simulado de emergência radiológica (ADR-314) ──
api.get('/emergency-drills', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => sim.painel(db, req.ctx)));
}));
api.post('/emergency-drills', allow('admin'), h(async (req, res) => {
  const b = sim.simuladoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => sim.registrar(db, req.ctx, b)));
}));
api.post('/emergency-drills/:id/actions', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sim.acaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => sim.adicionarAcao(db, req.ctx, id, b)));
}));
api.post('/drill-actions/:id/done', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => sim.concluirAcao(db, req.ctx, id)));
}));

// ── Autorizações CNEN (ADR-315) ──
api.get('/cnen-licenses', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => cnn.painel(db, req.ctx)));
}));
api.post('/cnen-licenses', allow('admin'), h(async (req, res) => {
  const b = cnn.licencaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => cnn.criar(db, req.ctx, b)));
}));
api.post('/cnen-licenses/:id/renew', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cnn.renovacaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => cnn.renovar(db, req.ctx, id, b)));
}));
api.post('/cnen-licenses/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cnn.desativar(db, req.ctx, id)));
}));

// ── Contenção mecânica (ADR-316) ──
api.get('/restraints', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ctc.painel(db)));
}));
api.post('/restraints', allow(...STAFF), h(async (req, res) => {
  const b = ctc.contencaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ctc.iniciar(db, req.ctx, b)));
}));
api.post('/restraints/:id/checks', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ctc.reavaliacaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ctc.reavaliar(db, req.ctx, id, b)));
}));
api.post('/restraints/:id/end', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ctc.encerrarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => ctc.encerrar(db, req.ctx, id, b)));
}));

// ── Resíduos de saúde (ADR-317) ──
api.get('/waste', allow(...STAFF), h(async (req, res) => {
  const q = rss.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => rss.painel(db, req.ctx, q)));
}));
api.post('/waste/weighings', allow(...STAFF), h(async (req, res) => {
  const b = rss.pesagemSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rss.pesar(db, req.ctx, b)));
}));
api.post('/waste/collections', allow('admin'), h(async (req, res) => {
  const b = rss.coletaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rss.coletar(db, req.ctx, b)));
}));

// ── Água da hemodiálise (ADR-318) ──
api.get('/dialysis-water', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ahd.painel(db, req.ctx)));
}));
api.post('/dialysis-water', allow(...STAFF), h(async (req, res) => {
  const b = ahd.analiseSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ahd.registrar(db, req.ctx, b)));
}));

// ── Gases medicinais (ADR-319) ──
api.get('/medical-gases', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => gmd.painel(db, req.ctx)));
}));
api.post('/medical-gases', allow(...STAFF), h(async (req, res) => {
  const b = gmd.inspecaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => gmd.inspecionar(db, req.ctx, b)));
}));

// ── Grupo gerador (ADR-320) ──
api.get('/generators', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ger.painel(db, req.ctx)));
}));
api.post('/generators', allow('admin'), h(async (req, res) => {
  const b = ger.geradorSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ger.criar(db, req.ctx, b)));
}));
api.post('/generators/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ger.desativar(db, req.ctx, id)));
}));
api.post('/generators/:id/tests', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ger.testeSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ger.testar(db, req.ctx, id, b)));
}));

// ── Potabilidade da água (ADR-321) ──
api.get('/water-reservoirs', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => pot.painel(db, req.ctx)));
}));
api.post('/water-reservoirs', allow('admin'), h(async (req, res) => {
  const b = pot.reservatorioSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pot.criar(db, req.ctx, b)));
}));
api.post('/water-reservoirs/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pot.desativar(db, req.ctx, id)));
}));
api.post('/water-reservoirs/:id/cleanings', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pot.limpezaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pot.limpar(db, req.ctx, id, b)));
}));
api.post('/water-reservoirs/:id/analyses', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pot.analiseSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pot.analisar(db, req.ctx, id, b)));
}));

// ── Cirurgia segura (ADR-322) ──
api.get('/safe-surgery', allow(...STAFF), h(async (req, res) => {
  const q = csg.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => csg.painel(db, req.ctx, q)));
}));
api.post('/surgeries/:id/safe-surgery', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = csg.faseSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => csg.registrar(db, req.ctx, id, b)));
}));

// ── Registro anestésico e recuperação (ADR-677); :id é a cirurgia ──
api.get('/anesthesia', allow(...STAFF), h(async (req, res) => {
  const q = anes.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => anes.painel(db, req.ctx, q)));
}));
api.get('/anesthesia/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => anes.ver(db, id)));
}));
api.post('/anesthesia/:id/assessment', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = anes.avaliacaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => anes.avaliar(db, req.ctx, id, b)));
}));
api.post('/anesthesia/:id/start', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = anes.inicioSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => anes.iniciar(db, req.ctx, id, b)));
}));
api.post('/anesthesia/:id/entries', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = anes.lancamentoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => anes.lancar(db, req.ctx, id, b)));
}));
api.post('/anesthesia/:id/end', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = anes.encerrarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => anes.encerrar(db, req.ctx, id, b)));
}));
api.post('/anesthesia/:id/recovery', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = anes.aldreteSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => anes.pontuar(db, req.ctx, id, b)));
}));
api.post('/anesthesia/:id/discharge', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = anes.altaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => anes.liberar(db, req.ctx, id, b)));
}));

// ── Balanço hídrico (ADR-323) ──
api.get('/fluid-balance', allow(...STAFF), h(async (req, res) => {
  const q = bhd.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => bhd.painel(db, req.ctx, q)));
}));
api.post('/fluid-balance', allow(...STAFF), h(async (req, res) => {
  const b = bhd.lancamentoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => bhd.lancar(db, req.ctx, b)));
}));

// ── Glasgow (ADR-324) ──
api.get('/neuro-assessments', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => gla.painel(db)));
}));
api.post('/neuro-assessments', allow(...STAFF), h(async (req, res) => {
  const b = gla.avaliacaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => gla.avaliar(db, req.ctx, b)));
}));

// ── NEWS2 (ADR-325) ──
api.get('/news-scores', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => nws.painel(db)));
}));
api.post('/news-scores', allow(...STAFF), h(async (req, res) => {
  const b = nws.afericaoSchema.parse(req.body ?? {});
  // no internado, a piora pede a avaliação de sepse (ADR-736)
  res.status(201).json(await tx(req, async (db) => { const r = await nws.aferir(db, req.ctx, b), s = await sepsis.situacaoDe(db, b.paciente_id); return { ...r, avaliar_sepse: !!s.alerta }; }));
}));

// ── Visita diária, trombose e sepse do internado (ADR-734 a 736) ──
api.get('/daily-rounds', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => { res.json(await tx(req, (db) => visitaDia.painel(db, req.ctx))); }));
api.get('/daily-rounds/patient', allow(...STAFF), h(async (req, res) => {
  const q = visitaDia.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => visitaDia.doPaciente(db, req.ctx, q)));
}));
api.post('/daily-rounds/goals/:id', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = visitaDia.fecharSchema.parse(req.body);
  res.json(await tx(req, (db) => visitaDia.fecharMeta(db, req.ctx, id, b)));
}));
api.get('/daily-rounds/:id', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => visitaDia.ver(db, req.ctx, id)));
}));
api.post('/daily-rounds/:id', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = visitaDia.visitaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => visitaDia.registrar(db, req.ctx, id, b)));
}));
api.post('/daily-rounds/:id/goals', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = visitaDia.metaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => visitaDia.incluirMeta(db, req.ctx, id, b)));
}));
api.get('/vte-prevention', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => { res.json(await tx(req, (db) => trombo.painel(db, req.ctx))); }));
api.post('/vte-prevention', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = trombo.avaliarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => trombo.avaliar(db, req.ctx, b)));
}));
api.get('/sepsis', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => { res.json(await tx(req, (db) => sepsis.painel(db))); }));
api.post('/sepsis', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = sepsis.abrirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sepsis.abrir(db, req.ctx, b)));
}));
api.post('/sepsis/rule-out', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = sepsis.afastarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sepsis.afastar(db, req.ctx, b)));
}));
api.post('/sepsis/:id/steps', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = sepsis.etapaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sepsis.registrarEtapa(db, req.ctx, id, b)));
}));
api.post('/sepsis/:id/close', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = sepsis.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => sepsis.encerrar(db, req.ctx, id, b)));
}));

// ── Material por cirurgia, preparo antes da cirurgia e glicemia do internado (ADR-737 a 739) ──
api.get('/surgery-materials', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const q = matCir.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => matCir.painel(db, req.ctx, q)));
}));
api.post('/surgery-materials/lists', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = matCir.listaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => matCir.gravarLista(db, req.ctx, b)));
}));
api.post('/surgery-materials/lists/:id/close', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => matCir.encerrarLista(db, req.ctx, id)));
}));
api.get('/surgery-materials/:id', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => matCir.ver(db, req.ctx, id)));
}));
api.post('/surgery-materials/:id/separate', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = matCir.separarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => matCir.separar(db, req.ctx, id, b)));
}));
api.post('/surgery-materials/:id/return', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = matCir.devolverSchema.parse(req.body);
  res.json(await tx(req, (db) => matCir.devolver(db, req.ctx, id, b)));
}));
api.post('/surgery-materials/:id/check', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = matCir.conferirSchema.parse(req.body);
  res.json(await tx(req, (db) => matCir.conferir(db, req.ctx, id, b)));
}));
api.get('/prehab', allow('recepcao', 'admin'), h(async (req, res) => { res.json(await tx(req, (db) => prehab.painel(db, req.ctx))); }));
api.get('/prehab/patient', allow(...STAFF), h(async (req, res) => {
  const q = prehab.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => prehab.doPaciente(db, req.ctx, q)));
}));
api.post('/prehab', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = prehab.planoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => prehab.abrir(db, req.ctx, b)));
}));
api.post('/prehab/waive', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = prehab.dispensarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => prehab.dispensar(db, req.ctx, b)));
}));
api.post('/prehab/:id/checkins', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = prehab.contatoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => prehab.contato(db, req.ctx, id, b)));
}));
api.post('/prehab/:id/close', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = prehab.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => prehab.encerrar(db, req.ctx, id, b)));
}));
api.get('/inpatient-glucose', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => { res.json(await tx(req, (db) => glicemia.painel(db))); }));
api.get('/inpatient-glucose/patient', allow('recepcao', 'farmacia', 'admin'), h(async (req, res) => {
  const q = glicemia.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => glicemia.ver(db, q.paciente_id)));
}));
api.post('/inpatient-glucose', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = glicemia.medidaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => glicemia.medir(db, req.ctx, b)));
}));
api.post('/inpatient-glucose/schemes', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = glicemia.esquemaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => glicemia.prescrever(db, req.ctx, b)));
}));
api.post('/inpatient-glucose/schemes/:id/stop', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = glicemia.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => glicemia.suspender(db, req.ctx, id, b)));
}));
api.post('/inpatient-glucose/:id/treat', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), b = glicemia.condutaSchema.parse(req.body);
  res.json(await tx(req, (db) => glicemia.tratar(db, req.ctx, id, b)));
}));

// ── Cateter vesical (ADR-326) ──
api.get('/urinary-catheters', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => svd.painel(db, req.ctx)));
}));
api.post('/urinary-catheters', allow(...STAFF), h(async (req, res) => {
  const b = svd.insercaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => svd.inserir(db, req.ctx, b)));
}));
api.post('/urinary-catheters/:id/checks', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = svd.checagemSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => svd.checar(db, req.ctx, id, b)));
}));
api.post('/urinary-catheters/:id/remove', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = svd.retiradaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => svd.retirar(db, req.ctx, id, b)));
}));

// ── Aprazamento e checagem da medicação (ADR-327) ──
api.get('/med-schedule', allow(...STAFF), h(async (req, res) => {
  const q = apz.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => apz.painel(db, req.ctx, q)));
}));
api.post('/med-orders', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = apz.prescricaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => apz.prescrever(db, req.ctx, b)));
}));
api.post('/med-orders/:id/suspend', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = apz.suspensaoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => apz.suspender(db, req.ctx, id, b)));
}));
api.post('/med-orders/:id/administrations', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = apz.checagemSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => apz.checar(db, req.ctx, id, b)));
}));

// ── Checagem da medicação pela pulseira (ADR-701) ──
api.post('/bedside/scan', allow(...STAFF), h(async (req, res) => {
  const b = bl.conferirSchema.parse(req.body);
  res.json(await tx(req, (db) => bl.conferir(db, req.ctx, b)));
}));
api.get('/bedside/policy', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => bl.politica(db))); }));
api.put('/bedside/policy', allow('admin'), h(async (req, res) => {
  const b = bl.politicaSchema.parse(req.body);
  res.json(await tx(req, (db) => bl.definirPolitica(db, req.ctx, b)));
}));
api.get('/bedside/report', allow(...STAFF), h(async (req, res) => {
  const q = bl.relatorioSchema.parse(req.query);
  res.json(await tx(req, (db) => bl.relatorio(db, req.ctx, q)));
}));
api.get('/med-schedule/labels', allow(...STAFF), h(async (req, res) => {
  const q = bl.etiquetasSchema.parse(req.query);
  const html = await tx(req, (db) => bl.etiquetas(db, req.ctx, q));
  res.type('html').send(html);
}));

// ── Feridas e estomias (ADR-702) ──
api.get('/wounds', allow(...STAFF), h(async (req, res) => {
  const q = ferid.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => ferid.listar(db, req.ctx, q)));
}));
api.get('/wounds/patient', allow(...STAFF), h(async (req, res) => {
  const q = ferid.pacienteSchema.parse(req.query);
  res.json(await tx(req, (db) => ferid.doPaciente(db, req.ctx, q)));
}));
api.get('/wounds/materials', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => ferid.materiais(db))); }));
api.post('/wounds', allow(...STAFF), h(async (req, res) => {
  const b = ferid.abrirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ferid.abrir(db, req.ctx, b)));
}));
api.post('/wounds/:id/assessments', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req), b = ferid.avaliarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ferid.avaliar(db, req.ctx, id, b)));
}));
api.post('/wounds/:id/close', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req), b = ferid.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => ferid.encerrar(db, req.ctx, id, b)));
}));
api.post('/wounds/assessments/:id/void', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req), b = ferid.anularSchema.parse(req.body);
  res.json(await tx(req, (db) => ferid.anular(db, req.ctx, id, b)));
}));
api.get('/wounds/assessments/:id/photo', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req), f = await tx(req, (db) => ferid.foto(db, id));
  res.type(f.mime).send(f.conteudo);
}));

// ── Produção por profissional (ADR-703) ──
api.get('/professional-output', allow('faturamento', 'admin'), h(async (req, res) => {
  const q = prodProf.producaoSchema.parse(req.query);
  res.json(await tx(req, (db) => prodProf.producao(db, req.ctx, q)));
}));
api.get('/professional-output/:id', allow('faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req), q = prodProf.producaoSchema.parse(req.query);
  res.json(await tx(req, (db) => prodProf.detalhe(db, req.ctx, id, q)));
}));

// ── Mensagens pelo portal (ADR-704): o serviço confere se o perfil responde ──
api.get('/portal-messages', allow(...STAFF), h(async (req, res) => {
  const q = msgp.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => msgp.lista(db, req.ctx, q)));
}));
api.put('/portal-messages/settings', allow('admin'), h(async (req, res) => {
  const b = msgp.configSchema.parse(req.body);
  res.json(await tx(req, (db) => msgp.definirConfig(db, req.ctx, b)));
}));
api.post('/portal-messages/templates', allow(...STAFF), h(async (req, res) => {
  const b = msgp.modeloSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => msgp.salvarModelo(db, req.ctx, null, b)));
}));
api.put('/portal-messages/templates/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req), b = msgp.modeloSchema.parse(req.body);
  res.json(await tx(req, (db) => msgp.salvarModelo(db, req.ctx, id, b)));
}));
api.post('/portal-messages/templates/:id/remove', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => msgp.retirarModelo(db, req.ctx, id)));
}));
api.get('/portal-messages/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => msgp.ver(db, req.ctx, id)));
}));
api.post('/portal-messages/:id/reply', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req), b = msgp.responderSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => msgp.responder(db, req.ctx, id, b)));
}));
api.post('/portal-messages/:id/assign', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req), b = msgp.atribuirSchema.parse(req.body);
  res.json(await tx(req, (db) => msgp.atribuir(db, req.ctx, id, b)));
}));
api.post('/portal-messages/:id/close', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => msgp.encerrar(db, req.ctx, id)));
}));

// ── Simulador de agenda (ADR-705) ──
api.post('/schedule-simulator', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = simul.simularSchema.parse(req.body);
  res.json(await tx(req, (db) => simul.simular(db, req.ctx, b)));
}));
api.post('/schedule-simulator/apply', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = simul.aplicarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => simul.aplicar(db, req.ctx, b)));
}));

// ── Descrição cirúrgica e implantes (ADR-706); /surgeries/:id é a cirurgia ──
api.get('/surgical-notes', allow(...STAFF), h(async (req, res) => {
  const q = cirg.painelSchema.parse(req.query);
  res.json(await tx(req, (db) => cirg.painel(db, req.ctx, q)));
}));
api.get('/surgical-notes/templates', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => cirg.modelos(db))); }));
api.post('/surgical-notes/templates', allow('recepcao'), h(async (req, res) => {
  const b = cirg.modeloSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cirg.salvarModelo(db, req.ctx, null, b)));
}));
api.put('/surgical-notes/templates/:id', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req), b = cirg.modeloSchema.parse(req.body);
  res.json(await tx(req, (db) => cirg.salvarModelo(db, req.ctx, id, b)));
}));
api.post('/surgical-notes/templates/:id/remove', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cirg.retirarModelo(db, req.ctx, id)));
}));
api.get('/surgical-notes/:id/print', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.type('html').send(await tx(req, (db) => cirg.imprimir(db, req.ctx, id, `${baseLink(req)}/verificar`)));
}));
api.post('/surgical-notes/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req), b = cirg.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => cirg.cancelar(db, req.ctx, id, b)));
}));
api.get('/surgeries/:id/note', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cirg.ver(db, id)));
}));
api.post('/surgeries/:id/note', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req), b = cirg.emitirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cirg.emitir(db, req.ctx, id, b)));
}));
api.get('/implants', allow('recepcao', 'farmacia'), h(async (req, res) => {
  const q = cirg.buscaSchema.parse(req.query);
  res.json(await tx(req, (db) => cirg.buscar(db, req.ctx, q)));
}));
api.get('/implants.csv', allow('recepcao', 'farmacia'), h(async (req, res) => {
  const q = cirg.buscaSchema.parse(req.query), csv = await tx(req, (db) => cirg.buscarCsv(db, req.ctx, q));
  res.type('text/csv').setHeader('Content-Disposition', 'attachment; filename="implantes-recolhimento.csv"');
  res.send(csv);
}));

// ── Alergia e interação na prescrição (ADR-675): a farmácia mantém e valida as regras ──
api.get('/prescription-safety', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => seg.painel(db)));
}));
api.post('/prescription-safety/check', allow(...STAFF), h(async (req, res) => {
  const b = seg.conferirSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => seg.conferir(db, b)));
}));
api.post('/prescription-safety/suggestions', allow('farmacia', 'admin'), h(async (req, res) => {
  res.status(201).json(await tx(req, (db) => seg.carregarSugestoes(db, req.ctx)));
}));
api.post('/prescription-safety/groups', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = seg.grupoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => seg.criarGrupo(db, req.ctx, b)));
}));
api.post('/prescription-safety/interactions', allow('farmacia', 'admin'), h(async (req, res) => {
  const b = seg.interacaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => seg.criarInteracao(db, req.ctx, b)));
}));
for (const [caminho, tipo] of [['groups', 'grupo'], ['interactions', 'interacao']] as const) {
  api.post(`/prescription-safety/${caminho}/:id/validate`, allow('farmacia', 'admin'), h(async (req, res) => {
    const id = uuidParam(req);
    res.json(await tx(req, (db) => seg.validar(db, req.ctx, tipo, id)));
  }));
  api.post(`/prescription-safety/${caminho}/:id/deactivate`, allow('farmacia', 'admin'), h(async (req, res) => {
    const id = uuidParam(req);
    const b = seg.inativarSchema.parse(req.body ?? {});
    res.json(await tx(req, (db) => seg.inativar(db, req.ctx, tipo, id, b)));
  }));
}

// ── Quimioterapia oral (ADR-676) ──
api.get('/oral-chemo', allow(...STAFF), h(async (req, res) => {
  const q = qor.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => qor.listar(db, req.ctx, q)));
}));
api.post('/oral-chemo', allow('recepcao'), h(async (req, res) => {
  const b = qor.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => qor.criar(db, req.ctx, b)));
}));
api.get('/oral-chemo/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => qor.ver(db, req.ctx, id)));
}));
api.post('/oral-chemo/:id/dispense', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = qor.entregaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => qor.entregar(db, req.ctx, id, b)));
}));
api.post('/oral-chemo/:id/status', allow('recepcao', 'farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = qor.situacaoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => qor.situacao(db, req.ctx, id, b)));
}));
api.post('/oral-chemo/dispensings/:id/count', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = qor.contagemSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => qor.contar(db, req.ctx, id, b)));
}));
api.post('/oral-chemo/calls/:id/record', allow('recepcao', 'farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = qor.ligacaoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => qor.ligar(db, req.ctx, id, b)));
}));
api.post('/oral-chemo/calls/:id/review', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = qor.avaliacaoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => qor.avaliar(db, req.ctx, id, b)));
}));

// ── Hemoculturas (ADR-328) ──
api.get('/blood-cultures', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => hmc.painel(db)));
}));
api.post('/blood-cultures', allow(...STAFF), h(async (req, res) => {
  const b = hmc.coletaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => hmc.coletar(db, req.ctx, b)));
}));
api.post('/blood-cultures/:id/result', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = hmc.resultadoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => hmc.resultar(db, req.ctx, id, b)));
}));

// ── Ventilação mecânica (ADR-329) ──
api.get('/ventilations', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => vmc.painel(db, req.ctx)));
}));
api.post('/ventilations', allow(...STAFF), h(async (req, res) => {
  const b = vmc.inicioSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => vmc.iniciar(db, req.ctx, b)));
}));
api.post('/ventilations/:id/checks', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = vmc.checagemSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => vmc.checar(db, req.ctx, id, b)));
}));
api.post('/ventilations/:id/end', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = vmc.fimSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => vmc.encerrar(db, req.ctx, id, b)));
}));

// ── Nutrição parenteral (ADR-330) ──
api.get('/parenteral', allow(...STAFF), h(async (req, res) => {
  const q = npt.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => npt.painel(db, req.ctx, q)));
}));
api.post('/parenteral', allow('recepcao', 'admin'), h(async (req, res) => {
  const b = npt.prescricaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => npt.prescrever(db, req.ctx, b)));
}));
api.post('/parenteral/:id/validate', allow('farmacia', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => npt.validar(db, req.ctx, id)));
}));
api.post('/parenteral/:id/glucose', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = npt.glicemiaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => npt.glicemia(db, req.ctx, id, b)));
}));

// ── AVC e infarto: porta-agulha (ADR-331) ──
api.get('/time-critical', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => tpa.painel(db)));
}));
api.post('/time-critical', allow(...STAFF), h(async (req, res) => {
  const b = tpa.casoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tpa.abrir(db, req.ctx, b)));
}));
api.post('/time-critical/:id/exam', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tpa.exameSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => tpa.exame(db, req.ctx, id, b)));
}));
api.post('/time-critical/:id/treatment', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tpa.tratamentoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => tpa.tratar(db, req.ctx, id, b)));
}));

// ── Morte encefálica e doação (ADR-332) ──
api.get('/brain-death', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => mte.painel(db)));
}));
api.post('/brain-death', allow(...STAFF), h(async (req, res) => {
  const b = mte.aberturaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => mte.abrir(db, req.ctx, b)));
}));
api.post('/brain-death/:id/steps', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = mte.etapaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => mte.etapa(db, req.ctx, id, b)));
}));

// ── Notificação compulsória (ADR-333) ──
api.get('/compulsory-notifications', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => ncp.painel(db)));
}));
api.post('/compulsory-notifications', allow(...STAFF), h(async (req, res) => {
  const b = ncp.suspeitaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => ncp.registrar(db, req.ctx, b)));
}));
api.post('/compulsory-notifications/:id/notify', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ncp.notificacaoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => ncp.notificar(db, req.ctx, id, b)));
}));

// ── Comissão de óbitos (ADR-334) ──
api.get('/death-reviews', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => cmo.painel(db)));
}));
api.post('/patient-deaths/:id/review', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cmo.revisaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => cmo.revisar(db, req.ctx, id, b)));
}));

// ── Revisão de prontuários (ADR-335) ──
api.get('/record-reviews', allow(...STAFF), h(async (req, res) => {
  const q = rvx.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => rvx.painel(db, q)));
}));
api.post('/record-reviews', allow('admin'), h(async (req, res) => {
  const b = rvx.revisaoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => rvx.revisar(db, req.ctx, b)));
}));

// ── Credenciamento do corpo clínico (ADR-336) ──
api.get('/credentials', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => crd.painel(db)));
}));
api.post('/credentials', allow('admin'), h(async (req, res) => {
  const b = crd.credSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => crd.credenciar(db, req.ctx, b)));
}));
api.post('/credentials/:id/suspend', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = crd.suspensaoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => crd.suspender(db, req.ctx, id, b)));
}));

// ── Colaboradores e educação continuada (ADR-337) ──
api.get('/staff-members', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => edc.colaboradores(db)));
}));
api.post('/staff-members', allow('admin'), h(async (req, res) => {
  const b = edc.colaboradorSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => edc.cadastrar(db, req.ctx, b)));
}));
api.post('/staff-members/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = edc.desligamentoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => edc.desligar(db, req.ctx, id, b)));
}));
api.get('/education', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => edc.painel(db)));
}));
api.post('/education', allow('admin'), h(async (req, res) => {
  const b = edc.treinoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => edc.treinar(db, req.ctx, b)));
}));
api.post('/education/:id/attendance', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = edc.presencaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => edc.presenca(db, req.ctx, id, b)));
}));

// ── Saúde ocupacional (ADR-338) ──
api.get('/occupational-health', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => soc.painel(db, req.ctx)));
}));
api.post('/occupational-exams', allow('admin'), h(async (req, res) => {
  const b = soc.asoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => soc.aso(db, req.ctx, b)));
}));
api.post('/staff-vaccinations', allow('admin'), h(async (req, res) => {
  const b = soc.vacinaSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => soc.vacinar(db, req.ctx, b)));
}));

// ── Acidente com material biológico (ADR-339) ──
api.get('/biological-exposures', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => abx.painel(db, req.ctx)));
}));
api.post('/biological-exposures', allow(...STAFF), h(async (req, res) => {
  const b = abx.acidenteSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => abx.registrar(db, req.ctx, b)));
}));
api.post('/biological-exposures/:id/pep', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = abx.pepSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => abx.pep(db, req.ctx, id, b)));
}));
api.post('/biological-exposures/:id/followups', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = abx.seguimentoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => abx.seguimento(db, req.ctx, id, b)));
}));

// ── PMOC: climatização (ADR-340) ──
api.get('/hvac', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => pmc.painel(db, req.ctx)));
}));
api.post('/hvac', allow('admin'), h(async (req, res) => {
  const b = pmc.aparelhoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pmc.cadastrar(db, req.ctx, b)));
}));
api.post('/hvac/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pmc.desativarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => pmc.desativar(db, req.ctx, id, b)));
}));
api.post('/hvac/:id/services', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pmc.servicoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pmc.servico(db, req.ctx, id, b)));
}));

// ── Controle de pragas (ADR-341) ──
api.get('/pest-control', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => cpg.painel(db, req.ctx)));
}));
api.post('/pest-control/services', allow('admin'), h(async (req, res) => {
  const b = cpg.servicoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => cpg.servico(db, req.ctx, b)));
}));
api.post('/pest-control/sightings', allow(...STAFF), h(async (req, res) => {
  const b = cpg.avistamentoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => cpg.avistar(db, req.ctx, b)));
}));
api.post('/pest-control/sightings/:id/resolve', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cpg.resolucaoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => cpg.resolver(db, req.ctx, id, b)));
}));

// ── Extintores e brigada (ADR-342) ──
api.get('/fire-safety', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => exb.painel(db, req.ctx)));
}));
api.post('/extinguishers', allow('admin'), h(async (req, res) => {
  const b = exb.extintorSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => exb.cadastrar(db, req.ctx, b)));
}));
api.post('/extinguishers/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = exb.desativarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => exb.desativar(db, req.ctx, id, b)));
}));
api.post('/extinguishers/:id/services', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = exb.servicoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => exb.servico(db, req.ctx, id, b)));
}));
api.post('/brigade-trainings', allow('admin'), h(async (req, res) => {
  const b = exb.treinoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => exb.treinar(db, req.ctx, b)));
}));
api.post('/fire-drills', allow('admin'), h(async (req, res) => {
  const b = exb.simuladoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => exb.simulado(db, req.ctx, b)));
}));

// ── Plano de alta hospitalar (ADR-343) ──
api.get('/discharge-plans', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => pla.painel(db, req.ctx)));
}));
api.post('/discharge-plans', allow(...STAFF), h(async (req, res) => {
  const b = pla.planoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pla.abrir(db, req.ctx, b)));
}));
api.post('/discharge-plans/:id/items', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pla.itemSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => pla.concluirItem(db, req.ctx, id, b)));
}));
api.post('/discharge-plans/:id/discharge', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pla.altaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => pla.alta(db, req.ctx, id, b)));
}));

// ── Transporte interno (ADR-344) ──
api.get('/internal-transports', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => tin.painel(db, req.ctx)));
}));
api.post('/internal-transports', allow(...STAFF), h(async (req, res) => {
  const b = tin.pedidoSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => tin.pedir(db, req.ctx, b)));
}));
api.post('/internal-transports/:id/start', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tin.saidaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => tin.sair(db, req.ctx, id, b)));
}));
api.post('/internal-transports/:id/arrive', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tin.chegar(db, req.ctx, id)));
}));
api.post('/internal-transports/:id/cancel', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tin.cancelaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => tin.cancelar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- consulta por valor crítico (ADR-216)
api.get('/critical-followup-settings', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => vcr.configuracoes(db)));
}));
api.post('/critical-followup-settings', allow('admin'), h(async (req, res) => {
  const b = vcr.configSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => vcr.criarConfig(db, req.ctx, b)));
}));
api.post('/critical-followup-settings/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => vcr.desativarConfig(db, req.ctx, id)));
}));
api.get('/critical-followups', allow(...STAFF), h(async (req, res) => {
  const q = vcr.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => vcr.painel(db, req.ctx, q)));
}));
api.post('/critical-followups/:id/schedule', allow('recepcao', 'admin'), idempotency(), h(async (req, res) => {
  const id = uuidParam(req); const b = vcr.marcarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => vcr.marcar(db, req.ctx, id, b)));
}));
api.post('/critical-followups/:id/dismiss', allow('recepcao', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = vcr.dispensarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => vcr.dispensar(db, req.ctx, id, b)));
}));

// ---------------------------------------------------------------- retorno programado (ADR-098)
api.get('/follow-ups', allow(...STAFF), h(async (req, res) => {
  const q = rtn.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => rtn.listar(db, req.ctx, q)));
}));
api.post('/follow-ups', allow('recepcao'), h(async (req, res) => {
  const b = rtn.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rtn.criar(db, req.ctx, b)));
}));
api.get('/follow-ups/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rtn.ver(db, req.ctx, id)));
}));
api.patch('/follow-ups/:id', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rtn.alterarSchema.parse(req.body);
  res.json(await tx(req, (db) => rtn.alterar(db, req.ctx, id, b)));
}));
api.post('/follow-ups/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = rtn.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => rtn.cancelar(db, req.ctx, id, b)));
}));

// comissões de equipe e parceiros (ADR-093): admin cadastra comissionados e regras; recepção (ou o bot, pelo código) atribui; faturamento apura
api.get('/comissoes/comissionados', allow('recepcao', 'faturamento'), h(async (req, res) => { res.json(await tx(req, (db) => com.listarComissionados(db))); }));
api.post('/comissoes/comissionados', allow('admin'), h(async (req, res) => {
  const b = com.comissionadoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => com.criarComissionado(db, req.ctx, b)));
}));
api.patch('/comissoes/comissionados/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = com.editarComissionadoSchema.parse(req.body);
  res.json(await tx(req, (db) => com.editarComissionado(db, req.ctx, id, b)));
}));
api.post('/comissoes/regras', allow('admin'), h(async (req, res) => {
  const b = com.regraSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => com.criarRegra(db, req.ctx, b)));
}));
api.post('/comissoes/regras/:id/encerrar', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = com.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => com.encerrarRegra(db, req.ctx, id, b)));
}));
api.get('/comissoes/atribuicoes', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const q = com.listaAtribuicoesSchema.parse(req.query);
  res.json(await tx(req, (db) => com.listarAtribuicoes(db, req.ctx, q)));
}));
api.post('/comissoes/atribuicoes', allow('recepcao', 'faturamento', 'api_bot_whatsapp'), h(async (req, res) => {
  const b = com.atribuirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => com.atribuir(db, req.ctx, b)));
}));
api.post('/comissoes/atribuicoes/:id/remover', allow('recepcao', 'faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = com.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => com.removerAtribuicao(db, req.ctx, id, b)));
}));
api.get('/comissoes/previa', allow('faturamento'), h(async (req, res) => {
  const q = com.previaSchema.parse(req.query);
  res.json(await tx(req, (db) => com.previa(db, req.ctx, q)));
}));
api.get('/comissoes/apuracoes', allow('faturamento'), h(async (req, res) => {
  const q = com.listaApuracoesSchema.parse(req.query);
  res.json(await tx(req, (db) => com.listarApuracoes(db, q)));
}));
api.post('/comissoes/apuracoes', allow('faturamento'), h(async (req, res) => {
  const b = com.apurarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => com.apurar(db, req.ctx, b)));
}));
api.get('/comissoes/apuracoes/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => com.obterApuracao(db, req.ctx, id)));
}));
api.post('/comissoes/apuracoes/:id/folha', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => com.lancarNaFolha(db, req.ctx, id)));
}));
api.post('/comissoes/apuracoes/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = com.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => com.cancelarApuracao(db, req.ctx, id, b)));
}));
// banco × contabilidade: extrato contra a conta contábil de Bancos, com o que explica a diferença (ADR-078)
api.get('/accounting/reports/bank-reconciliation', allow('faturamento'), h(async (req, res) => {
  const q = bancoContabilSchema.parse(req.query);
  res.json(await tx(req, (db) => bancoContabil(db, req.ctx, q)));
}));
api.get('/accounting/reports/bank-reconciliation.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.bancoContabilCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.bancoContabilCsv(db, req.ctx, q)));
}));
// margem por convênio e procedimento: receita líquida da glosa menos o custo por absorção (ADR-074)
api.get('/faturamento/margem', allow('faturamento'), h(async (req, res) => {
  const q = margemSchema.parse(req.query);
  res.json(await tx(req, (db) => margemPorConvenio(db, req.ctx, q)));
}));
api.post('/faturamento/margem/simulacao', allow('faturamento'), h(async (req, res) => {
  const b = simulacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => simularReajuste(db, req.ctx, b)));
}));
// cobrança complementar de reajuste (ADR-077)
api.get('/faturamento/complementos', allow('faturamento'), h(async (req, res) => {
  const q = listaComplementosSchema.parse(req.query);
  res.json(await tx(req, (db) => listarComplementos(db, req.ctx, q)));
}));
api.post('/faturamento/complementos', allow('faturamento'), h(async (req, res) => {
  const b = complementoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => registrarComplementos(db, req.ctx, b)));
}));
api.post('/faturamento/complementos/:id/cancel', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cancelarComplementoSchema.parse(req.body);
  res.json(await tx(req, (db) => cancelarComplemento(db, req.ctx, id, b)));
}));
api.get('/faturamento/margem.csv', allow('faturamento'), h(async (req, res) => {
  const q = exp.margemCsvSchema.parse(req.query);
  enviarCsv(res, await tx(req, (db) => exp.margemCsv(db, req.ctx, q)));
}));
// análise de glosas por motivo, convênio, procedimento e profissional (ADR-068)
api.get('/faturamento/glosas/analise', allow('faturamento'), h(async (req, res) => {
  const q = analiseGlosasSchema.parse(req.query);
  res.json(await tx(req, (db) => analiseGlosas(db, req.ctx, q)));
}));
// recurso de glosa TISS (ADR-066)
api.get('/tiss/recursos/glosas', allow('faturamento'), h(async (req, res) => {
  const q = tissRecursos.glosasSchema.parse(req.query);
  res.json(await tx(req, (db) => tissRecursos.glosasRecorriveis(db, req.ctx, q)));
}));
api.post('/tiss/recursos', allow('faturamento'), h(async (req, res) => {
  const b = tissRecursos.recursoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tissRecursos.gerarRecurso(db, req.ctx, b)));
}));
api.get('/tiss/recursos', allow('faturamento'), h(async (req, res) => {
  const q = tissRecursos.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => tissRecursos.listarRecursos(db, q)));
}));
api.get('/tiss/recursos/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tissRecursos.obterRecurso(db, id)));
}));
api.get('/tiss/recursos/:id/xml', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const f = await tx(req, (db) => tissRecursos.xmlDoRecurso(db, id));
  res.attachment(f.nome).set('Content-Type', 'application/xml; charset=ISO-8859-1').send(f.corpo);
}));
api.post('/tiss/recursos/:id/protocolo', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tissRecursos.protocoloSchema.parse(req.body);
  res.json(await tx(req, (db) => tissRecursos.registrarProtocolo(db, req.ctx, id, b)));
}));
api.post('/tiss/recursos/:id/cancelar', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = tissRecursos.cancelarSchema.parse(req.body);
  res.json(await tx(req, (db) => tissRecursos.cancelarRecurso(db, req.ctx, id, b)));
}));
api.post('/tiss/recursos-recibos', allow('faturamento'), h(async (req, res) => {
  const b = tissRecursos.reciboSchema.parse(req.body);
  res.json(await tx(req, (db) => tissRecursos.importarRecibo(db, req.ctx, b)));
}));
api.post('/tiss/demonstrativos', allow('faturamento'), h(async (req, res) => {
  const b = demonstrativoSchema.parse(req.body);
  res.json(await tx(req, (db) => importarDemonstrativo(db, req.ctx, b)));
}));
api.post('/tiss/recibos', allow('faturamento'), h(async (req, res) => {
  const b = tissLotes.reciboSchema.parse(req.body);
  res.json(await tx(req, (db) => tissLotes.importarRecibo(db, req.ctx, b)));
}));

api.get('/insurers', allow('faturamento'), h(async (req, res) => {
  res.json(await tx(req, (db) => listarConvenios(db)));
}));
api.post('/insurers', allow('faturamento'), h(async (req, res) => {
  const b = convenioSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarConvenio(db, req.ctx, b)));
}));
api.patch('/insurers/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = convenioUpdateSchema.parse(req.body);
  res.json(await tx(req, (db) => atualizarConvenio(db, req.ctx, id, b)));
}));
api.post('/insurers/:id/plans', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = planoConvenioSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarPlanoConvenio(db, req.ctx, id, b)));
}));
api.patch('/insurers/:id/plans/:planId', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const planId = z.string().uuid().parse(req.params.planId);
  const b = planoConvenioSchema.parse(req.body);
  res.json(await tx(req, (db) => renomearPlano(db, req.ctx, id, planId, b)));
}));
api.get('/insurers/:id/coverage', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const q = coberturaQuerySchema.parse(req.query);
  res.json(await tx(req, (db) => coberturaConvenio(db, id, q)));
}));
// reajuste de tabela com vigência (ADR-076)
api.get('/insurers/:id/amendments', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => adt.listarAditivos(db, req.ctx, id)));
}));
api.post('/insurers/:id/amendments', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = adt.aditivoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => adt.registrarAditivo(db, req.ctx, id, b)));
}));
api.post('/insurers/:id/amendments/:aid/cancel', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const aid = z.string().uuid({ message: 'id inválido' }).parse(req.params.aid); const b = adt.cancelarAditivoSchema.parse(req.body);
  res.json(await tx(req, (db) => adt.cancelarAditivo(db, req.ctx, id, aid, b)));
}));
api.get('/insurers/:id/price-history', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const q = adt.historicoSchema.parse(req.query);
  res.json(await tx(req, (db) => adt.historicoPrecos(db, req.ctx, id, q)));
}));
api.put('/insurers/:id/coverage', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = coberturaSchema.parse(req.body);
  res.json(await tx(req, (db) => salvarCobertura(db, req.ctx, id, b)));
}));

// CME: kits, cargas de esterilização (indicadores químico e biológico), uso no paciente e recolhimento
api.get('/cme', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => painelCme(db, req.ctx))); }));
api.post('/cme/kits', allow(...STAFF), h(async (req, res) => {
  const b = kitSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarKit(db, req.ctx, b)));
}));
api.get('/cme/kits/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterKit(db, req.ctx, id)));
}));
api.patch('/cme/kits/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = kitUpdateSchema.parse(req.body);
  res.json(await tx(req, (db) => atualizarKit(db, req.ctx, id, b)));
}));
api.post('/cme/kits/:id/use', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = usoKitSchema.parse(req.body);
  res.json(await tx(req, (db) => usarKit(db, req.ctx, id, b)));
}));
api.post('/cme/kits/:id/return', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => devolverKit(db, req.ctx, id)));
}));
api.post('/cme/loads', allow(...STAFF), h(async (req, res) => {
  const b = cargaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => abrirCarga(db, req.ctx, b)));
}));
api.get('/cme/loads/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterCarga(db, req.ctx, id)));
}));
api.post('/cme/loads/:id/result', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = resultadoCargaSchema.parse(req.body);
  res.json(await tx(req, (db) => registrarResultado(db, req.ctx, id, b)));
}));
api.post('/cme/loads/:id/biological', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = biologicoSchema.parse(req.body);
  res.json(await tx(req, (db) => registrarBiologico(db, req.ctx, id, b)));
}));

// Prescrição de quimioterapia: dose por SC/peso/AUC, teto e cumulativa; validação da farmácia = validação farmacêutica do agendamento
api.get('/chemo', allow(...STAFF), h(async (req, res) => {
  const q = painelQtSchema.parse(req.query);
  res.json(await tx(req, (db) => painelQuimio(db, req.ctx, q)));
}));
api.get('/chemo/protocols', allow(...STAFF), h(async (req, res) => { res.json({ protocolos: await tx(req, (db) => listarProtocolos(db)) }); }));
api.post('/chemo/protocols/:id/drugs', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req); const b = drogaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => incluirDroga(db, req.ctx, id, b)));
}));
api.patch('/chemo/protocol-drugs/:id', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req); const b = drogaUpdateSchema.parse(req.body);
  res.json(await tx(req, (db) => atualizarDroga(db, req.ctx, id, b)));
}));
api.post('/chemo/calculate', allow(...STAFF), h(async (req, res) => {
  const b = calculoSchema.parse(req.body);
  res.json(await tx(req, (db) => calcular(db, req.ctx, b)));
}));
api.post('/chemo/prescriptions', allow(...STAFF), h(async (req, res) => {
  const b = prescricaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => prescrever(db, req.ctx, b)));
}));
api.get('/chemo/prescriptions/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterPrescricao(db, req.ctx, id)));
}));
api.post('/chemo/prescriptions/:id/validate', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => validarPrescricao(db, req.ctx, id)));
}));
api.post('/chemo/prescriptions/:id/return', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req); const b = devolucaoPqSchema.parse(req.body);
  res.json(await tx(req, (db) => devolverPrescricao(db, req.ctx, id, b)));
}));
api.post('/chemo/prescriptions/:id/suspend', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = suspensaoSchema.parse(req.body);
  res.json(await tx(req, (db) => suspenderPrescricao(db, req.ctx, id, b)));
}));

// Contabilidade: plano de contas, lançamentos em partidas dobradas, integração com o operacional, fechamento e relatórios
api.get('/accounting/dashboard', allow('faturamento'), h(async (req, res) => { res.json(await tx(req, (db) => ctb.painel(db, req.ctx))); }));
api.get('/accounting/accounts', allow('faturamento'), h(async (req, res) => { res.json(await tx(req, (db) => ctb.listarContas(db))); }));
api.post('/accounting/accounts/default', allow('admin'), h(async (req, res) => { res.status(201).json(await tx(req, (db) => ctb.carregarPlanoPadrao(db, req.ctx))); }));
api.post('/accounting/accounts/default/complete', allow('admin'), h(async (req, res) => { res.json(await tx(req, (db) => ctb.completarPlanoPadrao(db, req.ctx))); }));
api.post('/accounting/accounts', allow('admin'), h(async (req, res) => {
  const b = ctb.contaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ctb.criarConta(db, req.ctx, b)));
}));
api.patch('/accounting/accounts/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = ctb.editarContaSchema.parse(req.body);
  res.json(await tx(req, (db) => ctb.editarConta(db, req.ctx, id, b)));
}));
api.put('/accounting/integration', allow('admin'), h(async (req, res) => {
  const b = ctb.integracaoSchema.parse(req.body);
  res.json(await tx(req, (db) => ctb.definirIntegracao(db, req.ctx, b)));
}));
api.get('/accounting/entries', allow('faturamento'), h(async (req, res) => {
  const q = ctb.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => ctb.listarLancamentos(db, req.ctx, q)));
}));
api.post('/accounting/entries', allow('faturamento'), h(async (req, res) => {
  const b = ctb.lancamentoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ctb.lancar(db, req.ctx, b)));
}));
api.get('/accounting/entries/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ctb.obterLancamento(db, id)));
}));
api.post('/accounting/entries/:id/reverse', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = ctb.estornoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ctb.estornar(db, req.ctx, id, b)));
}));
api.get('/accounting/integration/preview', allow('faturamento'), h(async (req, res) => {
  const q = ctb.competenciaSchema.parse(req.query);
  res.json(await tx(req, (db) => ctb.previaIntegracao(db, req.ctx, q.competencia)));
}));
api.post('/accounting/integration/run', allow('faturamento'), h(async (req, res) => {
  const b = ctb.competenciaSchema.parse(req.body);
  res.json(await tx(req, (db) => ctb.integrar(db, req.ctx, b)));
}));
api.get('/accounting/periods', allow('faturamento'), h(async (req, res) => { res.json(await tx(req, (db) => ctb.listarPeriodos(db))); }));
api.post('/accounting/periods/close', allow('faturamento'), h(async (req, res) => {
  const b = ctb.competenciaSchema.parse(req.body);
  res.json(await tx(req, (db) => ctb.fecharPeriodo(db, req.ctx, b)));
}));
api.post('/accounting/periods/reopen', allow('admin'), h(async (req, res) => {
  const b = ctb.competenciaSchema.extend({ motivo: z.string().trim().min(5).max(500) }).parse(req.body);
  res.json(await tx(req, (db) => ctb.reabrirPeriodo(db, req.ctx, b)));
}));
// retenções na fonte dos repasses de convênio (ADR-070)
api.get('/accounting/reports/withholdings', allow('faturamento'), h(async (req, res) => {
  const q = ctb.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => ctb.retencoes(db, req.ctx, q)));
}));
api.get('/accounting/reports/trial-balance', allow('faturamento'), h(async (req, res) => {
  const q = ctb.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => ctb.balancete(db, req.ctx, q)));
}));
api.get('/accounting/reports/ledger', allow('faturamento'), h(async (req, res) => {
  const q = ctb.razaoSchema.parse(req.query);
  res.json(await tx(req, (db) => ctb.razao(db, req.ctx, q)));
}));
api.get('/accounting/reports/income', allow('faturamento'), h(async (req, res) => {
  const q = ctb.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => ctb.dre(db, req.ctx, q)));
}));
api.get('/accounting/reports/balance-sheet', allow('faturamento'), h(async (req, res) => {
  const q = ctb.balancoSchema.parse(req.query);
  res.json(await tx(req, (db) => ctb.balanco(db, req.ctx, q)));
}));

// SUS AIH: laudo, autorização do gestor, internação, alta, lote por competência e retorno do SIH
api.get('/aih/dashboard', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => aih.painel(db, req.ctx))); }));
api.get('/aih', allow(...STAFF), h(async (req, res) => {
  const q = aih.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => aih.listar(db, req.ctx, q)));
}));
api.post('/aih', allow('recepcao'), h(async (req, res) => {
  const b = aih.solicitarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => aih.solicitar(db, req.ctx, b)));
}));
api.get('/aih/batches', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => aih.listarLotes(db))); }));
api.post('/aih/batches', allow('faturamento'), h(async (req, res) => {
  const b = aih.loteSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => aih.fecharLote(db, req.ctx, b)));
}));
api.get('/aih/batches/:id/export', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const out = await tx(req, (db) => aih.exportarLote(db, req.ctx, id));
  res.set('content-type', 'text/csv; charset=utf-8').set('content-disposition', `attachment; filename="${out.nome}"`)
     .set('cache-control', 'no-store').set('x-total-linhas', String(out.linhas)).send(out.csv);
}));
api.get('/aih/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => aih.obter(db, req.ctx, id)));
}));
api.post('/aih/:id/authorize', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = aih.autorizarSchema.parse(req.body);
  res.json(await tx(req, (db) => aih.autorizar(db, req.ctx, id, b)));
}));
api.post('/aih/:id/deny', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = aih.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => aih.negar(db, req.ctx, id, b)));
}));
api.post('/aih/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = aih.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => aih.cancelar(db, req.ctx, id, b)));
}));
api.post('/aih/:id/admit', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = aih.internarSchema.parse(req.body);
  res.json(await tx(req, (db) => aih.internar(db, req.ctx, id, b)));
}));
api.post('/aih/:id/discharge', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = aih.altaSchema.parse(req.body);
  res.json(await tx(req, (db) => aih.darAlta(db, req.ctx, id, b)));
}));
api.post('/aih/:id/return', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = aih.retornoSchema.parse(req.body);
  res.json(await tx(req, (db) => aih.registrarRetorno(db, req.ctx, id, b)));
}));
api.post('/aih/:id/resubmit', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = aih.reapresentarSchema.parse(req.body);
  res.json(await tx(req, (db) => aih.reapresentar(db, req.ctx, id, b)));
}));

// Conforto e Dietas: cardápio, mapa de dietas por refeição, jejum, refeição de acompanhante e pedidos de conforto
api.get('/comfort/dashboard', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => cd.painel(db, req.ctx))); }));
api.get('/comfort/menus', allow(...STAFF), h(async (req, res) => {
  const de = req.query.de ? z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.de) : undefined;
  res.json(await tx(req, (db) => cd.listarCardapio(db, req.ctx, de)));
}));
api.put('/comfort/menus', allow(...STAFF), h(async (req, res) => {
  const b = cd.cardapioSchema.parse(req.body);
  res.json(await tx(req, (db) => cd.salvarCardapio(db, req.ctx, b)));
}));
api.get('/comfort/map', allow(...STAFF), h(async (req, res) => {
  const q = cd.mapaSchema.parse(req.query);
  res.json(await tx(req, (db) => cd.obterMapa(db, req.ctx, q)));
}));
api.post('/comfort/map', allow(...STAFF), h(async (req, res) => {
  const b = cd.mapaSchema.parse(req.body);
  res.json(await tx(req, (db) => cd.gerarMapa(db, req.ctx, b)));
}));
api.post('/comfort/trays/:id/deliver', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cd.entregar(db, req.ctx, id)));
}));
api.post('/comfort/trays/:id/acceptance', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = cd.aceitacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => cd.registrarAceitacao(db, req.ctx, id, b)));
}));
api.post('/comfort/fasts', allow(...STAFF), h(async (req, res) => {
  const b = cd.jejumSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cd.registrarJejum(db, req.ctx, b)));
}));
api.post('/comfort/fasts/:id/lift', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cd.liberarJejum(db, req.ctx, id)));
}));
api.post('/comfort/companion-auth', allow('admin'), h(async (req, res) => {
  const b = cd.autorizacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cd.autorizarAcompanhante(db, req.ctx, b)));
}));
api.post('/comfort/companion-auth/:id/revoke', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cd.revogarAutorizacao(db, req.ctx, id)));
}));
api.get('/comfort/requests', allow(...STAFF), h(async (req, res) => {
  const situacao = z.enum(['aberto', 'atendido', 'cancelado', 'todos']).default('aberto').parse(req.query.situacao);
  res.json(await tx(req, (db) => cd.listarPedidos(db, req.ctx, situacao)));
}));
api.post('/comfort/requests', allow(...STAFF), h(async (req, res) => {
  const b = cd.pedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cd.abrirPedido(db, req.ctx, b)));
}));
api.post('/comfort/requests/:id/close', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = cd.fecharPedidoSchema.parse(req.body);
  res.json(await tx(req, (db) => cd.fecharPedido(db, req.ctx, id, b)));
}));
api.get('/comfort/patients/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cd.obterPaciente(db, req.ctx, id)));
}));

// Transplantes: lista de espera, ofertas da central (ABO e prova cruzada), transplante e seguimento
api.get('/transplants/dashboard', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => tpl.painel(db, req.ctx))); }));
api.get('/transplants/candidates', allow(...STAFF), h(async (req, res) => {
  const q = tpl.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => tpl.listarCandidatos(db, req.ctx, q)));
}));
api.post('/transplants/candidates', allow('recepcao'), h(async (req, res) => {
  const b = tpl.inscricaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tpl.inscrever(db, req.ctx, b)));
}));
api.get('/transplants/candidates/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tpl.obterCandidato(db, req.ctx, id)));
}));
api.post('/transplants/candidates/:id/data', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = tpl.dadosSchema.parse(req.body);
  res.json(await tx(req, (db) => tpl.atualizarDados(db, req.ctx, id, b)));
}));
api.post('/transplants/candidates/:id/status', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = tpl.situacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => tpl.mudarSituacao(db, req.ctx, id, b)));
}));
api.get('/transplants/offers', allow(...STAFF), h(async (req, res) => {
  const q = tpl.ofertasSchema.parse(req.query);
  res.json(await tx(req, (db) => tpl.listarOfertas(db, req.ctx, q)));
}));
api.post('/transplants/offers', allow('recepcao'), h(async (req, res) => {
  const b = tpl.ofertaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tpl.criarOferta(db, req.ctx, b)));
}));
api.get('/transplants/offers/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tpl.obterOferta(db, req.ctx, id)));
}));
api.post('/transplants/offers/:id/evaluations', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = tpl.avaliarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tpl.avaliar(db, req.ctx, id, b)));
}));
api.post('/transplants/offers/:id/close', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = tpl.encerrarOfertaSchema.parse(req.body);
  res.json(await tx(req, (db) => tpl.encerrarOferta(db, req.ctx, id, b)));
}));
api.post('/transplants/evaluations/:id/crossmatch', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = tpl.provaSchema.parse(req.body);
  res.json(await tx(req, (db) => tpl.provaCruzada(db, req.ctx, id, b)));
}));
api.post('/transplants/evaluations/:id/decision', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = tpl.decisaoSchema.parse(req.body);
  res.json(await tx(req, (db) => tpl.decidir(db, req.ctx, id, b)));
}));
api.get('/transplants/procedures', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => tpl.listarTransplantes(db, req.ctx))); }));
api.post('/transplants/procedures', allow('recepcao'), h(async (req, res) => {
  const b = tpl.transplanteSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tpl.transplantar(db, req.ctx, b)));
}));
api.get('/transplants/procedures/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tpl.obterTransplante(db, req.ctx, id)));
}));
api.post('/transplants/procedures/:id/followups', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = tpl.seguimentoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tpl.seguimento(db, req.ctx, id, b)));
}));

// Hemodiálise: máquinas (dedicação HBV e desinfecção), programa com sorologia e prescrição, sessões, faltas e exames mensais (Kt/V)
api.get('/dialysis/dashboard', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => hd.painel(db, req.ctx))); }));
api.get('/dialysis/day', allow(...STAFF), h(async (req, res) => {
  const q = hd.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => hd.dia(db, req.ctx, q)));
}));
api.get('/dialysis/machines', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => hd.listarMaquinas(db))); }));
api.post('/dialysis/machines', allow('admin'), h(async (req, res) => {
  const b = hd.maquinaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => hd.criarMaquina(db, req.ctx, b)));
}));
api.post('/dialysis/machines/:id/status', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = hd.maquinaSituacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => hd.situacaoMaquina(db, req.ctx, id, b)));
}));
api.get('/dialysis/patients', allow(...STAFF), h(async (req, res) => {
  const q = hd.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => hd.listar(db, req.ctx, q)));
}));
api.post('/dialysis/patients', allow('recepcao'), h(async (req, res) => {
  const b = hd.programaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => hd.inscrever(db, req.ctx, b)));
}));
api.get('/dialysis/patients/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => hd.obter(db, req.ctx, id)));
}));
api.post('/dialysis/patients/:id/prescription', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = hd.prescricaoSchema.parse(req.body);
  res.json(await tx(req, (db) => hd.ajustarPrescricao(db, req.ctx, id, b)));
}));
api.post('/dialysis/patients/:id/serology', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = hd.sorologiaSchema.parse(req.body);
  res.json(await tx(req, (db) => hd.registrarSorologia(db, req.ctx, id, b)));
}));
api.post('/dialysis/patients/:id/close', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = hd.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => hd.encerrar(db, req.ctx, id, b)));
}));
api.post('/dialysis/sessions', allow(...STAFF), h(async (req, res) => {
  const b = hd.inicioSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => hd.iniciar(db, req.ctx, b)));
}));
api.post('/dialysis/sessions/:id/finish', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = hd.fimSchema.parse(req.body);
  res.json(await tx(req, (db) => hd.finalizar(db, req.ctx, id, b)));
}));
api.post('/dialysis/sessions/:id/disinfection', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = hd.desinfeccaoSchema.parse(req.body);
  res.json(await tx(req, (db) => hd.desinfetar(db, req.ctx, id, b)));
}));
api.post('/dialysis/absences', allow(...STAFF), h(async (req, res) => {
  const b = hd.faltaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => hd.falta(db, req.ctx, b)));
}));
api.post('/dialysis/labs', allow(...STAFF), h(async (req, res) => {
  const b = hd.exameSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => hd.registrarExames(db, req.ctx, b)));
}));

// Home Care: admissão com elegibilidade, plano de visitas, agenda da semana, registro das visitas, insumos e alta
api.get('/homecare/dashboard', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => hc.painel(db, req.ctx))); }));
api.get('/homecare/admissions', allow(...STAFF), h(async (req, res) => {
  const q = hc.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => hc.listar(db, req.ctx, q)));
}));
api.post('/homecare/admissions', allow('recepcao'), h(async (req, res) => {
  const b = hc.admissaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => hc.admitir(db, req.ctx, b)));
}));
api.get('/homecare/admissions/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => hc.obter(db, req.ctx, id)));
}));
api.post('/homecare/admissions/:id/plan', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = hc.planoSchema.parse(req.body);
  res.json(await tx(req, (db) => hc.ajustarPlano(db, req.ctx, id, b)));
}));
api.post('/homecare/admissions/:id/visits', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = hc.avulsaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => hc.avulsa(db, req.ctx, id, b)));
}));
api.post('/homecare/admissions/:id/suspend', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = hc.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => hc.suspender(db, req.ctx, id, b)));
}));
api.post('/homecare/admissions/:id/resume', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => hc.reativar(db, req.ctx, id)));
}));
api.post('/homecare/admissions/:id/discharge', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = hc.altaSchema.parse(req.body);
  res.json(await tx(req, (db) => hc.darAlta(db, req.ctx, id, b)));
}));
api.post('/homecare/admissions/:id/supplies', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req); const b = hc.insumoSchema.parse(req.body);
  res.json(await tx(req, (db) => hc.enviarInsumo(db, req.ctx, id, b)));
}));
api.post('/homecare/admissions/:id/supplies/return', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req); const b = hc.insumoSchema.parse(req.body);
  res.json(await tx(req, (db) => hc.devolverInsumo(db, req.ctx, id, b)));
}));
api.post('/homecare/schedule', allow('recepcao'), h(async (req, res) => {
  const b = hc.semanaSchema.parse(req.body);
  res.json(await tx(req, (db) => hc.gerarSemana(db, req.ctx, b)));
}));
api.get('/homecare/visits', allow(...STAFF), h(async (req, res) => {
  const q = hc.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => hc.agendaDoDia(db, req.ctx, q)));
}));
api.post('/homecare/visits/:id/record', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = hc.registroSchema.parse(req.body);
  res.json(await tx(req, (db) => hc.registrar(db, req.ctx, id, b)));
}));
api.post('/homecare/visits/:id/cancel', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = hc.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => hc.cancelarVisita(db, req.ctx, id, b)));
}));

// Check-up: pacotes, pedidos, vínculo com a agenda, devolutiva e rateio do preço
api.get('/checkup/packages', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => chk.listarPacotes(db))); }));
api.post('/checkup/packages', allow('admin'), h(async (req, res) => {
  const b = chk.pacoteSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => chk.criarPacote(db, req.ctx, b)));
}));
api.post('/checkup/packages/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = chk.pacoteAjusteSchema.parse(req.body);
  res.json(await tx(req, (db) => chk.ajustarPacote(db, req.ctx, id, b)));
}));
api.get('/checkup/dashboard', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => chk.painel(db, req.ctx))); }));
api.get('/checkup/orders', allow(...STAFF), h(async (req, res) => {
  const q = chk.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => chk.listar(db, req.ctx, q)));
}));
api.post('/checkup/orders', allow('recepcao'), h(async (req, res) => {
  const b = chk.pedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => chk.abrirPedido(db, req.ctx, b)));
}));
api.get('/checkup/orders/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => chk.obterPedido(db, req.ctx, id)));
}));
api.post('/checkup/items/:id/link', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req); const b = chk.vinculoSchema.parse(req.body);
  res.json(await tx(req, (db) => chk.vincular(db, req.ctx, id, b)));
}));
api.post('/checkup/items/:id/waive', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = chk.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => chk.dispensar(db, req.ctx, id, b)));
}));
api.post('/checkup/orders/:id/complete', allow('recepcao'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => chk.concluir(db, req.ctx, id)));
}));
api.post('/checkup/orders/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = chk.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => chk.cancelar(db, req.ctx, id, b)));
}));

// Projetos de investimento: fluxo de caixa, VPL/TIR/payback, aprovação, desembolsos e pós-avaliação
api.get('/investments/dashboard', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => inv.painel(db, req.ctx))); }));
api.get('/investments', allow(...STAFF), h(async (req, res) => {
  const q = inv.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => inv.listar(db, req.ctx, q)));
}));
api.post('/investments', allow('faturamento'), h(async (req, res) => {
  const b = inv.projetoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => inv.criar(db, req.ctx, b)));
}));
api.get('/investments/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => inv.obter(db, req.ctx, id)));
}));
api.post('/investments/:id/cashflows', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = inv.fluxosBodySchema.parse(req.body);
  res.json(await tx(req, (db) => inv.atualizarFluxos(db, req.ctx, id, b)));
}));
api.post('/investments/:id/approve', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = inv.aprovacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => inv.aprovar(db, req.ctx, id, b)));
}));
api.post('/investments/:id/reject', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = inv.notaSchema.parse(req.body);
  res.json(await tx(req, (db) => inv.rejeitar(db, req.ctx, id, b)));
}));
api.post('/investments/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = inv.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => inv.cancelar(db, req.ctx, id, b)));
}));
api.post('/investments/:id/disbursements', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = inv.desembolsoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => inv.desembolsar(db, req.ctx, id, b)));
}));
api.post('/investments/disbursements/:id/reverse', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = inv.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => inv.estornar(db, req.ctx, id, b)));
}));
api.post('/investments/:id/revise', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = inv.revisaoSchema.parse(req.body);
  res.json(await tx(req, (db) => inv.revisar(db, req.ctx, id, b)));
}));
api.post('/investments/:id/complete', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = inv.notaSchema.parse(req.body);
  res.json(await tx(req, (db) => inv.concluir(db, req.ctx, id, b)));
}));

// Licitações e contratos: processo, propostas, homologação, contrato, aditivos e execução
api.get('/procurement/dashboard', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => lic.painel(db, req.ctx))); }));
api.get('/procurement', allow(...STAFF), h(async (req, res) => {
  const q = lic.listaProcessosSchema.parse(req.query);
  res.json(await tx(req, (db) => lic.listarProcessos(db, req.ctx, q)));
}));
api.post('/procurement', allow('admin'), h(async (req, res) => {
  const b = lic.processoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lic.criarProcesso(db, req.ctx, b)));
}));
api.get('/procurement/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lic.obterProcesso(db, req.ctx, id)));
}));
api.post('/procurement/:id/bids', allow('farmacia', 'faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = lic.propostaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lic.registrarProposta(db, req.ctx, id, b)));
}));
api.post('/procurement/bids/:id/disqualify', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = lic.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => lic.desclassificar(db, req.ctx, id, b)));
}));
api.post('/procurement/:id/award', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = lic.homologacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => lic.homologar(db, req.ctx, id, b)));
}));
api.post('/procurement/:id/close', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = lic.encerramentoSchema.parse(req.body);
  res.json(await tx(req, (db) => lic.encerrarProcesso(db, req.ctx, id, b)));
}));
api.post('/procurement/:id/contracts', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = lic.contratoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lic.gerarContrato(db, req.ctx, id, b)));
}));
api.get('/contracts', allow(...STAFF), h(async (req, res) => {
  const q = lic.listaContratosSchema.parse(req.query);
  res.json(await tx(req, (db) => lic.listarContratos(db, req.ctx, q)));
}));
api.get('/contracts/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lic.obterContrato(db, req.ctx, id)));
}));
api.post('/contracts/:id/amendments', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = lic.aditivoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lic.aditar(db, req.ctx, id, b)));
}));
api.post('/contracts/:id/executions', allow('farmacia', 'faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = lic.execucaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lic.executar(db, req.ctx, id, b)));
}));
api.post('/contracts/executions/:id/reverse', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = lic.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => lic.estornar(db, req.ctx, id, b)));
}));
api.post('/contracts/:id/close', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = lic.encerrarContratoSchema.parse(req.body);
  res.json(await tx(req, (db) => lic.encerrarContrato(db, req.ctx, id, b)));
}));

// BSC: objetivos por perspectiva, indicadores, metas e medições
api.get('/bsc', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => bsc.mapa(db, req.ctx))); }));
api.post('/bsc/objectives', allow('admin'), h(async (req, res) => {
  const b = bsc.objetivoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => bsc.criarObjetivo(db, req.ctx, b)));
}));
api.post('/bsc/indicators', allow('admin'), h(async (req, res) => {
  const b = bsc.indicadorSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => bsc.criarIndicador(db, req.ctx, b)));
}));
api.get('/bsc/indicators/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => bsc.obterIndicador(db, req.ctx, id)));
}));
api.post('/bsc/indicators/:id/target', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = bsc.metaSchema.parse(req.body);
  res.json(await tx(req, (db) => bsc.alterarMeta(db, req.ctx, id, b)));
}));
api.post('/bsc/indicators/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = bsc.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => bsc.inativar(db, req.ctx, id, b)));
}));
api.post('/bsc/indicators/:id/measurements', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = bsc.medicaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => bsc.registrarMedicao(db, req.ctx, id, b)));
}));
api.post('/bsc/measurements/:id/correct', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = bsc.correcaoSchema.parse(req.body);
  res.json(await tx(req, (db) => bsc.corrigirMedicao(db, req.ctx, id, b)));
}));

// Planejamento estratégico: planos de ação 5W2H
api.get('/plans', allow(...STAFF), h(async (req, res) => {
  const q = pln.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => pln.listar(db, req.ctx, q)));
}));
api.get('/plans/dashboard', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => pln.painel(db, req.ctx))); }));
api.post('/plans', allow('admin'), h(async (req, res) => {
  const b = pln.planoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pln.criarPlano(db, req.ctx, b)));
}));
api.get('/plans/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pln.obterPlano(db, req.ctx, id)));
}));
api.post('/plans/:id/actions', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = pln.acaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pln.adicionarAcao(db, req.ctx, id, b)));
}));
api.post('/plans/:id/complete', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = pln.balancoSchema.parse(req.body);
  res.json(await tx(req, (db) => pln.concluirPlano(db, req.ctx, id, b)));
}));
api.post('/plans/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = pln.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => pln.cancelarPlano(db, req.ctx, id, b)));
}));
api.post('/plans/actions/:id/progress', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = pln.andamentoSchema.parse(req.body);
  res.json(await tx(req, (db) => pln.andamento(db, req.ctx, id, b)));
}));
api.post('/plans/actions/:id/done', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = pln.conclusaoSchema.parse(req.body);
  res.json(await tx(req, (db) => pln.concluir(db, req.ctx, id, b)));
}));
api.post('/plans/actions/:id/reschedule', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = pln.reprogramacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => pln.reprogramar(db, req.ctx, id, b)));
}));
api.post('/plans/actions/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = pln.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => pln.cancelarAcao(db, req.ctx, id, b)));
}));

// Rouparia: enxoval, distribuição por setor e lavanderia
api.get('/linen', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rou.painel(db, req.ctx))); }));
api.get('/linen/setup', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => rou.cadastro(db))); }));
api.post('/linen/items', allow('admin'), h(async (req, res) => {
  const b = rou.itemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rou.criarItem(db, req.ctx, b)));
}));
api.post('/linen/sectors', allow('admin'), h(async (req, res) => {
  const b = rou.setorSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rou.criarSetor(db, req.ctx, b)));
}));
api.post('/linen/pars', allow('admin'), h(async (req, res) => {
  const b = rou.cotaSchema.parse(req.body);
  res.json(await tx(req, (db) => rou.definirCota(db, req.ctx, b)));
}));
api.post('/linen/stock-in', allow('admin'), h(async (req, res) => {
  const b = rou.entradaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rou.entrada(db, req.ctx, b)));
}));
api.get('/linen/sectors/:id/suggestion', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => rou.sugestao(db, id)));
}));
api.post('/linen/distribution', allow(...STAFF), h(async (req, res) => {
  const b = rou.distribuicaoSchema.parse(req.body);
  res.json(await tx(req, (db) => rou.distribuir(db, req.ctx, b)));
}));
api.post('/linen/collection', allow(...STAFF), h(async (req, res) => {
  const b = rou.coletaSchema.parse(req.body);
  res.json(await tx(req, (db) => rou.coletar(db, req.ctx, b)));
}));
api.post('/linen/write-off', allow(...STAFF), h(async (req, res) => {
  const b = rou.baixaSchema.parse(req.body);
  res.json(await tx(req, (db) => rou.baixar(db, req.ctx, b)));
}));
api.get('/linen/batches', allow(...STAFF), h(async (req, res) => {
  const q = z.object({ abertas: z.enum(['1', 'true']).optional() }).parse(req.query);
  res.json(await tx(req, (db) => rou.remessas(db, req.ctx, !!q.abertas)));
}));
api.post('/linen/batches', allow(...STAFF), h(async (req, res) => {
  const b = rou.remessaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => rou.enviar(db, req.ctx, b)));
}));
api.post('/linen/batches/:id/return', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = rou.retornoSchema.parse(req.body);
  res.json(await tx(req, (db) => rou.receber(db, req.ctx, id, b)));
}));
api.post('/linen/batches/:id/close', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = rou.encerrarSchema.parse(req.body);
  res.json(await tx(req, (db) => rou.encerrar(db, req.ctx, id, b)));
}));

// SAME: arquivo de prontuários físicos
api.get('/same', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => same.painel(db, req.ctx))); }));
api.get('/same/patient', allow(...STAFF), h(async (req, res) => {
  const q = same.consultaSchema.parse(req.query);
  res.json(await tx(req, (db) => same.consultar(db, req.ctx, q)));
}));
api.post('/same/volumes', allow(...STAFF), h(async (req, res) => {
  const b = same.volumeSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => same.abrirVolume(db, req.ctx, b)));
}));
api.post('/same/volumes/:id/location', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = same.localSchema.parse(req.body);
  res.json(await tx(req, (db) => same.mudarLocal(db, req.ctx, id, b)));
}));
api.post('/same/volumes/:id/found', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = same.localizadoSchema.parse(req.body);
  res.json(await tx(req, (db) => same.localizado(db, req.ctx, id, b)));
}));
api.get('/same/loans', allow(...STAFF), h(async (req, res) => {
  const q = same.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => same.listar(db, req.ctx, q)));
}));
api.post('/same/loans', allow(...STAFF), h(async (req, res) => {
  const b = same.pedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => same.solicitar(db, req.ctx, b)));
}));
api.get('/same/pull-list', allow(...STAFF), h(async (req, res) => {
  const q = same.separacaoSchema.parse(req.query);
  res.json(await tx(req, (db) => same.separacao(db, req.ctx, q)));
}));
api.post('/same/pull-list', allow(...STAFF), h(async (req, res) => {
  const b = same.loteSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => same.pedirLote(db, req.ctx, b)));
}));
api.post('/same/loans/:id/deliver', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = same.entregaSchema.parse(req.body);
  res.json(await tx(req, (db) => same.entregar(db, req.ctx, id, b)));
}));
api.post('/same/loans/:id/return', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = same.devolucaoSchema.parse(req.body);
  res.json(await tx(req, (db) => same.devolver(db, req.ctx, id, b)));
}));
api.post('/same/loans/:id/cancel', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = same.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => same.cancelar(db, req.ctx, id, b)));
}));
api.post('/same/loans/:id/lost', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = same.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => same.extravio(db, req.ctx, id, b)));
}));

// Tesouraria: caixa da recepção (turnos, recebimentos, sangria, fechamento cego e conferência)
const CAIXA = ['recepcao', 'faturamento'] as const;
api.get('/cash/registers', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => tes.listarCaixas(db))); }));
api.post('/cash/registers', allow('admin'), h(async (req, res) => {
  const b = tes.caixaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tes.criarCaixa(db, req.ctx, b)));
}));
api.post('/cash/registers/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tes.desativarCaixa(db, req.ctx, id)));
}));
api.get('/cash', allow(...CAIXA), h(async (req, res) => {
  const q = tes.diaSchema.parse(req.query);
  res.json(await tx(req, (db) => tes.painel(db, req.ctx, q)));
}));
api.get('/cash/period', allow('faturamento'), h(async (req, res) => {   // ADR-684
  const q = cxp.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => cxp.periodo(db, req.ctx, q)));
}));
// transferência entre caixas (ADR-688)
api.get('/cash/transfers', allow(...CAIXA), h(async (req, res) => { res.json(await tx(req, (db) => trf.listar(db, req.ctx))); }));
api.post('/cash/sessions/:id/transfer', allow(...CAIXA), h(async (req, res) => {
  const id = uuidParam(req), b = trf.enviarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => trf.enviar(db, req.ctx, id, b)));
}));
api.post('/cash/transfers/:id/receive', allow(...CAIXA), h(async (req, res) => { const id = uuidParam(req); res.json(await tx(req, (db) => trf.receber(db, req.ctx, id))); }));
api.post('/cash/transfers/:id/refuse', allow(...CAIXA), h(async (req, res) => {
  const id = uuidParam(req), b = trf.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => trf.recusar(db, req.ctx, id, b)));
}));
api.post('/cash/transfers/:id/cancel', allow(...CAIXA), h(async (req, res) => {
  const id = uuidParam(req), b = trf.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => trf.cancelar(db, req.ctx, id, b)));
}));
api.get('/cash/mine', allow(...CAIXA), h(async (req, res) => { res.json(await tx(req, (db) => tes.meuTurno(db, req.ctx))); }));
api.get('/cash/receivables', allow(...CAIXA), h(async (req, res) => { res.json(await tx(req, (db) => tes.aReceber(db))); }));
api.post('/cash/sessions', allow(...CAIXA), h(async (req, res) => {
  const b = tes.abrirSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tes.abrir(db, req.ctx, b)));
}));
api.get('/cash/sessions/:id', allow(...CAIXA), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => tes.obterTurno(db, req.ctx, id)));
}));
api.post('/cash/sessions/:id/receive', allow(...CAIXA), h(async (req, res) => {
  const id = uuidParam(req); const b = tes.receberSchema.parse(req.body);
  res.json(await tx(req, (db) => tes.receber(db, req.ctx, id, b)));
}));
api.post('/cash/sessions/:id/withdrawal', allow(...CAIXA), h(async (req, res) => {
  const id = uuidParam(req); const b = tes.sangriaSchema.parse(req.body);
  res.json(await tx(req, (db) => tes.sangria(db, req.ctx, id, b)));
}));
api.post('/cash/sessions/:id/deposit', allow(...CAIXA), h(async (req, res) => {
  const id = uuidParam(req); const b = tes.suprimentoSchema.parse(req.body);
  res.json(await tx(req, (db) => tes.suprimento(db, req.ctx, id, b)));
}));
api.post('/cash/sessions/:id/close', allow(...CAIXA), h(async (req, res) => {
  const id = uuidParam(req); const b = tes.fecharSchema.parse(req.body);
  res.json(await tx(req, (db) => tes.fechar(db, req.ctx, id, b)));
}));
api.post('/cash/sessions/:id/review', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = tes.conferirSchema.parse(req.body);
  res.json(await tx(req, (db) => tes.conferir(db, req.ctx, id, b)));
}));
// correções só do admin, com motivo: reabrir turno (ADR-690) e baixa retroativa (ADR-691)
api.post('/cash/sessions/:id/reopen', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), b = ccx.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => ccx.reabrir(db, req.ctx, id, b)));
}));
api.post('/financial/:id/backdated-payment', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), b = ccx.baixaSchema.parse(req.body);
  res.json(await tx(req, (db) => ccx.baixar(db, req.ctx, id, b)));
}));
api.post('/financial/:id/backdated-payment/undo', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), b = ccx.motivoSchema.parse(req.body);
  res.json(await tx(req, (db) => ccx.desfazerBaixa(db, req.ctx, id, b)));
}));
api.post('/cash/movements/:id/reverse', allow(...CAIXA), h(async (req, res) => {
  const id = uuidParam(req); const b = tes.estornoSchema.parse(req.body);
  res.json(await tx(req, (db) => tes.estornar(db, req.ctx, id, b)));
}));
// Adiantamento / crédito do paciente (ADR-635)
api.post('/cash/sessions/:id/advance', allow(...CAIXA), h(async (req, res) => {
  const id = uuidParam(req); const b = adi.adiantarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => adi.adiantar(db, req.ctx, id, b)));
}));
// Reembolso ao paciente (ADR-658): sai pelo caixa, com autorização do admin
api.post('/cash/sessions/:id/refund', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = tes.devolverSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => tes.devolver(db, req.ctx, id, b)));
}));
api.post('/patient-credit/apply', allow(...CAIXA), h(async (req, res) => {
  const b = adi.aplicarSchema.parse(req.body);
  res.json(await tx(req, (db) => adi.aplicar(db, req.ctx, b)));
}));
api.get('/patients/:id/credit', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => adi.extrato(db, req.ctx, id)));
}));
// Orçamento avulso / rápido (ADR-636)
api.get('/quick-quotes', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const vazioUndef = (v: unknown) => (v === '' ? undefined : v);
  const q = z.object({ busca: z.string().optional(), situacao: z.preprocess(vazioUndef, z.enum(['aberto', 'fechado']).optional()) }).parse(req.query);
  res.json(await tx(req, (db) => oav.listar(db, req.ctx, q)));
}));
api.post('/quick-quotes', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const b = oav.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => oav.criar(db, req.ctx, b)));
}));
api.get('/quick-quotes/:id', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => oav.obter(db, req.ctx, id)));
}));
api.patch('/quick-quotes/:id', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = oav.editarSchema.parse(req.body);
  res.json(await tx(req, (db) => oav.editar(db, req.ctx, id, b)));
}));
api.post('/quick-quotes/:id/close', allow('recepcao', 'faturamento', 'admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => oav.fechar(db, req.ctx, id)));
}));

// SAC / Ouvidoria e pesquisa de satisfação
api.get('/ombudsman', allow(...STAFF), h(async (req, res) => {
  const q = ouv.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => ouv.listar(db, req.ctx, q)));
}));
api.get('/ombudsman/dashboard', allow(...STAFF), h(async (req, res) => {
  const q = ouv.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => ouv.painel(db, req.ctx, q)));
}));
api.get('/ombudsman/nps', allow(...STAFF), h(async (req, res) => {
  const q = ouv.periodoSchema.parse(req.query);
  res.json(await tx(req, (db) => ouv.nps(db, req.ctx, q)));
}));
api.post('/ombudsman/surveys', allow(...STAFF), h(async (req, res) => {
  const b = ouv.pesquisaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ouv.registrarPesquisa(db, req.ctx, b)));
}));
api.post('/ombudsman/surveys/:id/case', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = ouv.daPesquisaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ouv.manifestacaoDaPesquisa(db, req.ctx, id, b)));
}));
api.post('/ombudsman', allow(...STAFF), h(async (req, res) => {
  const b = ouv.manifestacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ouv.registrar(db, req.ctx, b)));
}));
api.get('/ombudsman/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => ouv.obter(db, req.ctx, id)));
}));
for (const [rota, schema, fn] of [
  ['forward', ouv.encaminharSchema, ouv.encaminhar], ['opinion', ouv.parecerSchema, ouv.parecer], ['answer', ouv.respostaSchema, ouv.responder],
  ['close', ouv.encerrarSchema, ouv.encerrar], ['reopen', ouv.reabrirSchema, ouv.reabrir],
] as const) {
  api.post(`/ombudsman/:id/${rota}`, allow(...STAFF), h(async (req, res) => {
    const id = uuidParam(req); const b = (schema as z.ZodTypeAny).parse(req.body);
    res.json(await tx(req, (db) => (fn as any)(db, req.ctx, id, b)));
  }));
}

// Visitas: visitantes e acompanhantes na portaria
api.get('/visits', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => vis.painel(db, req.ctx))); }));
api.get('/visits/patient', allow(...STAFF), h(async (req, res) => {
  const q = vis.consultaSchema.parse(req.query);
  res.json(await tx(req, (db) => vis.consultar(db, req.ctx, q)));
}));
api.post('/visits', allow(...STAFF), h(async (req, res) => {
  const b = vis.entradaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => vis.registrarEntrada(db, req.ctx, b)));
}));
api.post('/visits/exit', allow(...STAFF), h(async (req, res) => {
  const b = z.object({ cracha: z.string().trim().min(5).max(30) }).parse(req.body);
  res.json(await tx(req, (db) => vis.saidaPorCracha(db, req.ctx, b.cracha)));
}));
api.post('/visits/:id/exit', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => vis.registrarSaida(db, req.ctx, id)));
}));
api.post('/visits/restrictions', allow(...STAFF), h(async (req, res) => {
  const b = vis.restricaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => vis.restringir(db, req.ctx, b)));
}));
api.post('/visits/restrictions/:id/end', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = vis.encerrarRestricaoSchema.parse(req.body);
  res.json(await tx(req, (db) => vis.encerrarRestricao(db, req.ctx, id, b)));
}));

// Controle bancário: contas, extrato (OFX/CSV) e conciliação
api.get('/bank/accounts', allow('faturamento'), h(async (req, res) => { res.json(await tx(req, (db) => bco.listarContas(db, req.ctx))); }));
api.post('/bank/accounts', allow('admin'), h(async (req, res) => {
  const b = bco.contaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => bco.incluirConta(db, req.ctx, b)));
}));
api.post('/bank/accounts/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => bco.desativarConta(db, req.ctx, id)));
}));
api.get('/bank/accounts/:id/statement', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const q = bco.extratoSchema.parse(req.query);
  res.json(await tx(req, (db) => bco.extrato(db, req.ctx, id, q)));
}));
api.post('/bank/accounts/:id/import', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = bco.importSchema.parse(req.body);
  res.json(await tx(req, (db) => bco.importar(db, req.ctx, id, b)));
}));
api.post('/bank/accounts/:id/lines', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = bco.lancamentoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => bco.lancar(db, req.ctx, id, b)));
}));
api.post('/bank/accounts/:id/auto-match', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => bco.automatico(db, req.ctx, id)));
}));
api.get('/bank/lines/:id/suggestions', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => bco.sugestoes(db, req.ctx, id)));
}));
api.post('/bank/lines/:id/match', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = bco.conciliacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => bco.conciliar(db, req.ctx, id, b)));
}));
api.post('/bank/lines/:id/unmatch', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = bco.desfazerSchema.parse(req.body);
  res.json(await tx(req, (db) => bco.desfazer(db, req.ctx, id, b)));
}));

// Patrimônio: bens, depreciação, transferência, baixa e inventário físico
api.get('/assets', allow('faturamento'), h(async (req, res) => {
  const q = pat.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => pat.listar(db, req.ctx, q)));
}));
api.post('/assets', allow('faturamento'), h(async (req, res) => {
  const b = pat.bemSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pat.incluir(db, req.ctx, b)));
}));
api.get('/assets/inventories', allow('faturamento'), h(async (req, res) => { res.json(await tx(req, (db) => pat.listarInventarios(db))); }));
api.post('/assets/inventories', allow('faturamento'), h(async (req, res) => { res.status(201).json(await tx(req, (db) => pat.abrirInventario(db, req.ctx))); }));
api.get('/assets/inventories/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pat.obterInventario(db, req.ctx, id)));
}));
api.post('/assets/inventories/:id/counts', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = pat.conferenciaSchema.parse(req.body);
  res.json(await tx(req, (db) => pat.conferir(db, req.ctx, id, b)));
}));
api.post('/assets/inventories/:id/close', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pat.encerrarInventario(db, req.ctx, id)));
}));
api.get('/assets/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pat.obter(db, req.ctx, id)));
}));
api.post('/assets/:id/transfer', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = pat.transferenciaSchema.parse(req.body);
  res.json(await tx(req, (db) => pat.transferir(db, req.ctx, id, b)));
}));
api.post('/assets/:id/dispose', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = pat.baixaSchema.parse(req.body);
  res.json(await tx(req, (db) => pat.baixar(db, req.ctx, id, b)));
}));

// Orçamento anual por centro de custo: planejado x realizado
api.get('/budgets', allow('faturamento'), h(async (req, res) => {
  const q = orc.anoSchema.parse(req.query);
  res.json(await tx(req, (db) => orc.obter(db, req.ctx, q)));
}));
api.post('/budgets', allow('faturamento'), h(async (req, res) => {
  const b = orc.criarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => orc.criar(db, req.ctx, b)));
}));
api.put('/budgets/:id/lines', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = orc.linhaSchema.parse(req.body);
  res.json(await tx(req, (db) => orc.definirLinha(db, req.ctx, id, b)));
}));
api.post('/budgets/:id/approve', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => orc.aprovar(db, req.ctx, id)));
}));
api.post('/budgets/:id/reopen', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = orc.reabrirSchema.parse(req.body);
  res.json(await tx(req, (db) => orc.reabrir(db, req.ctx, id, b)));
}));

// Custos por absorção: centros de custo, rateio das contas a pagar, relatório mensal e custo por procedimento
api.get('/costs/centers', allow('faturamento'), h(async (req, res) => { res.json(await tx(req, (db) => cst.listarCentros(db))); }));
api.post('/costs/centers/default', allow('admin'), h(async (req, res) => { res.json(await tx(req, (db) => cst.carregarCentrosPadrao(db, req.ctx))); }));
api.post('/costs/centers', allow('admin'), h(async (req, res) => {
  const b = cst.centroSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => cst.incluirCentro(db, req.ctx, b)));
}));
api.post('/costs/centers/:id/deactivate', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => cst.desativarCentro(db, req.ctx, id)));
}));
api.get('/costs/payables', allow('faturamento'), h(async (req, res) => {
  const q = cst.competenciaSchema.parse(req.query);
  res.json(await tx(req, (db) => cst.contasParaRatear(db, req.ctx, q)));
}));
api.post('/costs/payables/:id/allocation', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = cst.rateioSchema.parse(req.body);
  res.json(await tx(req, (db) => cst.ratear(db, req.ctx, id, b)));
}));
api.get('/costs/report', allow('faturamento'), h(async (req, res) => {
  const q = cst.competenciaSchema.parse(req.query);
  res.json(await tx(req, (db) => cst.relatorio(db, req.ctx, q)));
}));

// SOS / emergência interna: códigos, time de resposta rápida, cronologia da parada e carrinho de emergência
api.get('/sos', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => sos.painelSos(db, req.ctx))); }));
api.get('/sos/calls/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => sos.obterChamado(db, req.ctx, id)));
}));
api.post('/sos/calls', allow(...STAFF), h(async (req, res) => {
  const b = sos.acionamentoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sos.acionar(db, req.ctx, b)));
}));
api.post('/sos/calls/:id/arrival', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sos.chegadaSchema.parse(req.body);
  res.json(await tx(req, (db) => sos.chegada(db, req.ctx, id, b)));
}));
api.post('/sos/calls/:id/events', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sos.eventoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sos.registrarEvento(db, req.ctx, id, b)));
}));
api.post('/sos/calls/:id/close', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = sos.encerramentoSchema.parse(req.body);
  res.json(await tx(req, (db) => sos.encerrar(db, req.ctx, id, b)));
}));
api.post('/sos/cart-checks', allow(...STAFF), h(async (req, res) => {
  const b = sos.carrinhoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => sos.checarCarrinho(db, req.ctx, b)));
}));

// Prontuário eletrônico: resumo, alergias, problemas (CID-10), evoluções assinadas com adendo e linha do tempo
api.get('/records', allow(...STAFF), h(async (req, res) => {
  const q = z.object({ prontuario: z.string().trim().min(1).max(40) }).parse(req.query);
  res.json(await tx(req, (db) => pep.resumo(db, req.ctx, q)));
}));
api.get('/records/timeline', allow(...STAFF), h(async (req, res) => {
  const q = pep.linhaDoTempoSchema.parse(req.query);
  res.json(await tx(req, (db) => pep.linhaDoTempo(db, req.ctx, q)));
}));
api.post('/records/allergies', allow(...STAFF), h(async (req, res) => {
  const b = pep.alergiaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pep.registrarAlergia(db, req.ctx, b)));
}));
api.post('/records/allergies/:id/inactivate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pep.inativarAlergiaSchema.parse(req.body);
  res.json(await tx(req, (db) => pep.inativarAlergia(db, req.ctx, id, b)));
}));
api.post('/records/no-known-allergies', allow(...STAFF), h(async (req, res) => {
  const b = pep.negaAlergiaSchema.parse(req.body);
  res.json(await tx(req, (db) => pep.negarAlergias(db, req.ctx, b)));
}));
api.post('/records/problems', allow(...STAFF), h(async (req, res) => {
  const b = pep.problemaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pep.registrarProblema(db, req.ctx, b)));
}));
api.post('/records/problems/:id/resolve', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pep.resolverProblemaSchema.parse(req.body);
  res.json(await tx(req, (db) => pep.resolverProblema(db, req.ctx, id, b)));
}));
api.post('/records/notes', allow(...STAFF), h(async (req, res) => {
  const b = pep.evolucaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pep.evoluir(db, req.ctx, b)));
}));
api.post('/records/notes/:id/addendum', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = pep.adendoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pep.adendo(db, req.ctx, id, b)));
}));
api.get('/records/note-templates', allow(...STAFF), h(async (req, res) => {   // ADR-648: modelos de evolução (SOAP)
  res.json(await tx(req, (db) => pep.listarModelos(db, req.ctx)));
}));
api.post('/records/note-templates', allow(...STAFF), h(async (req, res) => {
  const b = pep.modeloEvolucaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pep.criarModelo(db, req.ctx, b)));
}));
api.post('/records/note-templates/:id/inactivate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => pep.inativarModelo(db, req.ctx, id)));
}));
// fichas por especialidade (ADR-698): modelo do administrador e fichas do paciente
api.get('/clinical-forms', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => fic.listar(db))); }));
api.post('/clinical-forms', allow('admin'), h(async (req, res) => {
  const b = fic.fichaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => fic.criar(db, req.ctx, b)));
}));
api.put('/clinical-forms/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), b = fic.fichaSchema.parse(req.body);
  res.json(await tx(req, (db) => fic.alterar(db, req.ctx, id, b)));
}));
api.patch('/clinical-forms/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req), b = fic.situacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => fic.situacao(db, req.ctx, id, b)));
}));
api.get('/records/forms', allow(...STAFF), h(async (req, res) => {
  const q = fic.listaSchema.parse(req.query);
  res.json(await tx(req, (db) => fic.doPaciente(db, q)));
}));
api.post('/records/forms', allow(...STAFF), h(async (req, res) => {
  const b = fic.preencherSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => fic.preencher(db, req.ctx, b)));
}));
api.get('/records/vital-signs', allow(...STAFF), h(async (req, res) => {   // ADR-649: série p/ gráfico de sinais vitais
  const q = z.object({ prontuario: z.string().trim().min(1).max(40) }).parse(req.query);
  res.json(await tx(req, (db) => pep.sinaisVitais(db, req.ctx, q)));
}));

// Nutrição: avaliação com NRS 2002 e caquexia, metas de energia e proteína, prescrição dietética
api.get('/nutrition', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => nut.painelNutricao(db, req.ctx))); }));
api.post('/nutrition/assessments', allow(...STAFF), h(async (req, res) => {
  const b = nut.avaliacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => nut.avaliar(db, req.ctx, b)));
}));
api.post('/nutrition/diets', allow(...STAFF), h(async (req, res) => {
  const b = nut.dietaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => nut.prescreverDieta(db, req.ctx, b)));
}));
api.post('/nutrition/diets/:id/suspend', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = nut.suspensaoDietaSchema.parse(req.body);
  res.json(await tx(req, (db) => nut.suspenderDieta(db, req.ctx, id, b)));
}));
api.get('/nutrition/patient', allow(...STAFF), h(async (req, res) => {
  const q = z.object({ prontuario: z.string().trim().min(1).max(40) }).parse(req.query);
  res.json(await tx(req, (db) => nut.historico(db, req.ctx, q)));
}));

// Imunização: catálogo e lotes, aplicação com bloqueio de vacina viva em quimioterapia, carteira e rede de frio
api.get('/immunization', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => imu.painelImunizacao(db, req.ctx))); }));
api.post('/immunization/vaccines/default', allow('admin'), h(async (req, res) => { res.json(await tx(req, (db) => imu.carregarVacinasPadrao(db, req.ctx))); }));
api.post('/immunization/vaccines', allow('admin'), h(async (req, res) => {
  const b = imu.vacinaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => imu.incluirVacina(db, req.ctx, b)));
}));
api.post('/immunization/lots', allow('farmacia'), h(async (req, res) => {
  const b = imu.loteSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => imu.receberLote(db, req.ctx, b)));
}));
api.post('/immunization/lots/:id/discard', allow('farmacia'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = imu.descarteLoteSchema.parse(req.body);
  res.json(await tx(req, (db) => imu.descartarLote(db, req.ctx, id, b)));
}));
api.post('/immunization/applications', allow(...STAFF), h(async (req, res) => {
  const b = imu.aplicacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => imu.aplicar(db, req.ctx, b)));
}));
api.get('/immunization/card', allow(...STAFF), h(async (req, res) => {
  const q = z.object({ prontuario: z.string().trim().min(1).max(40) }).parse(req.query);
  res.json(await tx(req, (db) => imu.carteira(db, req.ctx, q)));
}));
api.post('/immunization/cold-chain', allow(...STAFF), h(async (req, res) => {
  const b = imu.temperaturaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => imu.registrarTemperatura(db, req.ctx, b)));
}));

// CCIH: liberação de antimicrobiano com revisão no 3º dia, vigilância de IRAS e precauções de isolamento
api.get('/ccih', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => ccih.painelCcih(db, req.ctx))); }));
api.post('/ccih/antimicrobials', allow(...STAFF), h(async (req, res) => {
  const b = ccih.atbSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ccih.solicitarAtb(db, req.ctx, b)));
}));
api.post('/ccih/antimicrobials/:id/decide', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ccih.decisaoAtbSchema.parse(req.body);
  res.json(await tx(req, (db) => ccih.decidirAtb(db, req.ctx, id, b)));
}));
api.post('/ccih/antimicrobials/:id/review', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ccih.revisaoAtbSchema.parse(req.body);
  res.json(await tx(req, (db) => ccih.revisarAtb(db, req.ctx, id, b)));
}));
api.post('/ccih/antimicrobials/:id/end', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ccih.fimAtbSchema.parse(req.body);
  res.json(await tx(req, (db) => ccih.encerrarAtb(db, req.ctx, id, b)));
}));
api.post('/ccih/infections', allow(...STAFF), h(async (req, res) => {
  const b = ccih.irasSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ccih.notificarIras(db, req.ctx, b)));
}));
api.post('/ccih/infections/:id/close', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ccih.fechamentoIrasSchema.parse(req.body);
  res.json(await tx(req, (db) => ccih.fecharIras(db, req.ctx, id, b)));
}));
api.post('/ccih/precautions', allow(...STAFF), h(async (req, res) => {
  const b = ccih.precaucaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => ccih.iniciarPrecaucao(db, req.ctx, b)));
}));
api.post('/ccih/precautions/:id/end', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = ccih.fimPrecaucaoSchema.parse(req.body);
  res.json(await tx(req, (db) => ccih.encerrarPrecaucao(db, req.ctx, id, b)));
}));

// Laboratório: catálogo de analitos, pedido, coleta, resultados, valor crítico comunicado e liberação por outra pessoa
api.get('/lab', allow(...STAFF), h(async (req, res) => {
  const q = lab.painelLabSchema.parse(req.query);
  res.json(await tx(req, (db) => lab.painelLaboratorio(db, req.ctx, q)));
}));
api.get('/lab/analytes', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => lab.listarAnalitos(db))); }));
api.post('/lab/analytes/default', allow('admin'), h(async (req, res) => { res.json(await tx(req, (db) => lab.carregarPadrao(db, req.ctx))); }));
api.post('/lab/analytes', allow('admin'), h(async (req, res) => {
  const b = lab.analitoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lab.incluirAnalito(db, req.ctx, b)));
}));
api.patch('/lab/analytes/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lab.analitoUpdateSchema.parse(req.body);
  res.json(await tx(req, (db) => lab.atualizarAnalito(db, req.ctx, id, b)));
}));
api.post('/lab/orders', allow(...STAFF), h(async (req, res) => {
  const b = lab.pedidoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => lab.solicitar(db, req.ctx, b)));
}));
api.get('/lab/orders/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lab.obterPedido(db, req.ctx, id)));
}));
api.post('/lab/orders/:id/collect', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lab.coletar(db, req.ctx, id)));
}));
api.post('/lab/orders/:id/results', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lab.resultadosSchema.parse(req.body);
  res.json(await tx(req, (db) => lab.lancarResultados(db, req.ctx, id, b)));
}));
api.post('/lab/orders/:id/release', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lab.liberar(db, req.ctx, id)));
}));
api.post('/lab/orders/:id/cancel', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lab.cancelamentoLabSchema.parse(req.body);
  res.json(await tx(req, (db) => lab.cancelarPedido(db, req.ctx, id, b)));
}));
api.post('/lab/results/:id/communicate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = lab.comunicacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => lab.comunicarCritico(db, req.ctx, id, b)));
}));
// Laboratório, da coleta à liberação (ADR-661 a 664)
api.post('/lab/orders/:id/reject', allow(...STAFF), h(async (req, res) => {   // rejeição de amostra e recoleta (ADR-661)
  const id = uuidParam(req);
  const b = lab.rejeitarSchema.parse(req.body);
  res.json(await tx(req, (db) => lab.rejeitarAmostra(db, req.ctx, id, b)));
}));
api.post('/lab/results/:id/delta-ack', allow(...STAFF), h(async (req, res) => {   // conferência do delta check (ADR-663)
  const id = uuidParam(req);
  res.json(await tx(req, (db) => lab.conferirDelta(db, req.ctx, id)));
}));
api.get('/lab/collection-map', allow(...STAFF), h(async (req, res) => {   // mapa de coleta (ADR-662)
  res.json(await tx(req, (db) => lab.mapaColeta(db, req.ctx)));
}));
api.post('/lab/orders/:id/store', allow(...STAFF), h(async (req, res) => {   // soroteca: guardar amostra (ADR-664)
  const id = uuidParam(req);
  const b = lab.guardarSchema.parse(req.body);
  res.json(await tx(req, (db) => lab.guardarAmostra(db, req.ctx, id, b)));
}));
api.get('/lab/storage', allow(...STAFF), h(async (req, res) => {   // soroteca: painel (ADR-664)
  const q = lab.sorotecaSchema.parse(req.query);
  res.json(await tx(req, (db) => lab.sorotecaPainel(db, req.ctx, q)));
}));
api.post('/lab/storage/:id/discard', allow(...STAFF), h(async (req, res) => {   // soroteca: descartar amostra (ADR-664)
  const id = uuidParam(req);
  const b = lab.descartarSchema.parse(req.body);
  res.json(await tx(req, (db) => lab.descartarAmostra(db, req.ctx, id, b)));
}));

// Enfermagem na central de infusão: sinais vitais, checagem à beira do leito com dupla conferência, reações e extravasamento
api.get('/nursing', allow(...STAFF), h(async (req, res) => {
  const q = painelEnfSchema.parse(req.query);
  res.json(await tx(req, (db) => painelEnfermagem(db, req.ctx, q)));
}));
api.post('/nursing/vital-signs', allow(...STAFF), h(async (req, res) => {
  const b = sinaisSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => registrarSinais(db, req.ctx, b)));
}));
api.post('/nursing/administrations', allow(...STAFF), h(async (req, res) => {
  const b = administracaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => iniciarAdministracao(db, req.ctx, b)));
}));
api.post('/nursing/administrations/:id/finish', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = fimAdmSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => concluirAdministracao(db, req.ctx, id, b)));
}));
api.post('/nursing/administrations/:id/interrupt', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  const b = interrupcaoSchema.parse(req.body);
  res.json(await tx(req, (db) => interromperAdministracao(db, req.ctx, id, b)));
}));
api.post('/nursing/reactions', allow(...STAFF), h(async (req, res) => {
  const b = reacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => registrarReacao(db, req.ctx, b)));
}));

// Pronto-atendimento oncológico: chegada, classificação de risco, alerta de neutropenia febril/sepse, atendimento e desfecho
api.get('/emergency', allow(...STAFF), h(async (req, res) => {
  const q = listaPaSchema.parse(req.query);
  res.json(await tx(req, (db) => painelPa(db, req.ctx, q)));
}));
api.post('/emergency', allow(...STAFF), h(async (req, res) => {
  const b = chegadaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => registrarChegada(db, req.ctx, b)));
}));
api.get('/emergency/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterPassagem(db, req.ctx, id)));
}));
api.post('/emergency/:id/triage', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = triagemSchema.parse(req.body);
  res.json(await tx(req, (db) => triar(db, req.ctx, id, b)));
}));
api.post('/emergency/:id/call', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = chamadaSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => chamarPaciente(db, req.ctx, id, b)));
}));
api.post('/emergency/:id/antibiotic', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => registrarAntibiotico(db, req.ctx, id)));
}));
api.post('/emergency/:id/observation', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => colocarEmObservacao(db, req.ctx, id)));
}));
api.post('/emergency/:id/outcome', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = desfechoSchema.parse(req.body);
  res.json(await tx(req, (db) => registrarDesfecho(db, req.ctx, id, b)));
}));
api.post('/emergency/:id/evasion', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = evasaoSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => registrarEvasao(db, req.ctx, id, b)));
}));

// Agência transfusional: bolsas, solicitação com tipagem, reserva com prova cruzada, transfusão e reação (hemovigilância)
api.get('/blood-bank', allow(...STAFF), h(async (req, res) => { res.json(await tx(req, (db) => painelAgencia(db, req.ctx))); }));
api.post('/blood-bank/units', allow(...STAFF), h(async (req, res) => {
  const b = bolsaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => receberBolsa(db, req.ctx, b)));
}));
api.post('/blood-bank/units/:id/discard', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = descarteSchema.parse(req.body);
  res.json(await tx(req, (db) => descartarBolsa(db, req.ctx, id, b)));
}));
api.post('/blood-bank/requests', allow(...STAFF), h(async (req, res) => {
  const b = solicitacaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => solicitarTransfusao(db, req.ctx, b)));
}));
api.get('/blood-bank/requests/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterSolicitacao(db, req.ctx, id)));
}));
api.post('/blood-bank/requests/:id/reserve', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = reservaSchema.parse(req.body);
  res.json(await tx(req, (db) => reservarBolsas(db, req.ctx, id, b)));
}));
api.post('/blood-bank/requests/:id/cancel', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = cancelamentoStSchema.parse(req.body);
  res.json(await tx(req, (db) => cancelarSolicitacao(db, req.ctx, id, b)));
}));
api.post('/blood-bank/transfusions/:id/start', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = inicioSchema.parse(req.body);
  res.json(await tx(req, (db) => iniciarTransfusao(db, req.ctx, id, b)));
}));
api.post('/blood-bank/transfusions/:id/finish', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = fimSchema.parse(req.body);
  res.json(await tx(req, (db) => finalizarTransfusao(db, req.ctx, id, b)));
}));
api.post('/blood-bank/transfusions/:id/return', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = devolucaoSchema.parse(req.body);
  res.json(await tx(req, (db) => devolverBolsa(db, req.ctx, id, b)));
}));

// Anatomia patológica: coleta → laboratório → laudo → comunicação; prazos de 30 dias (laudo) e 60 dias (tratamento)
api.get('/pathology', allow(...STAFF), h(async (req, res) => {
  const q = listaApSchema.parse(req.query);
  res.json(await tx(req, (db) => painelAp(db, req.ctx, q)));
}));
api.post('/pathology', allow(...STAFF), h(async (req, res) => {
  const b = coletaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => registrarColeta(db, req.ctx, b)));
}));
api.get('/pathology/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterExameAp(db, req.ctx, id)));
}));
api.post('/pathology/:id/send', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = envioSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => enviarAoLaboratorio(db, req.ctx, id, b)));
}));
api.post('/pathology/:id/result', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = resultadoApSchema.parse(req.body);
  res.json(await tx(req, (db) => registrarResultadoAp(db, req.ctx, id, b)));
}));
api.post('/pathology/:id/communicate', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = comunicacaoSchema.parse(req.body);
  res.json(await tx(req, (db) => comunicarResultado(db, req.ctx, id, b)));
}));
api.post('/pathology/:id/treatment', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = tratamentoSchema.parse(req.body);
  res.json(await tx(req, (db) => informarInicioTratamento(db, req.ctx, id, b)));
}));
api.post('/pathology/:id/cancel', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = cancelamentoApSchema.parse(req.body);
  res.json(await tx(req, (db) => cancelarExameAp(db, req.ctx, id, b)));
}));

// Higienização: terminal (alta) e concorrente (rotina), com checklist; leito com terminal aberta não interna
api.get('/cleaning', allow(...STAFF), h(async (req, res) => {
  const q = listaLimpezaSchema.parse(req.query);
  res.json(await tx(req, (db) => listarLimpezas(db, req.ctx, q)));
}));
api.post('/cleaning', allow(...STAFF), h(async (req, res) => {
  const b = pedirLimpezaSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => pedirLimpeza(db, req.ctx, b)));
}));
api.post('/cleaning/routine', allow(...STAFF), h(async (req, res) => {
  res.json(await tx(req, (db) => gerarRotina(db, req.ctx)));
}));
api.post('/cleaning/:id/start', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => iniciarLimpeza(db, req.ctx, id)));
}));
api.post('/cleaning/:id/finish', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req); const b = concluirLimpezaSchema.parse(req.body);
  res.json(await tx(req, (db) => concluirLimpeza(db, req.ctx, id, b)));
}));
api.post('/cleaning/:id/cancel', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = cancelarLimpezaSchema.parse(req.body);
  res.json(await tx(req, (db) => cancelarLimpeza(db, req.ctx, id, b)));
}));

// Segurança do paciente: a equipe notifica; o núcleo de segurança (admin) analisa, planeja ações, notifica a ANVISA e conclui
api.get('/safety-events', allow(...STAFF), h(async (req, res) => {
  const q = listaEventosSchema.parse(req.query);
  res.json(await tx(req, (db) => listarEventos(db, req.ctx, q)));
}));
api.post('/safety-events', allow(...STAFF), h(async (req, res) => {
  const b = notificarSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => notificarEvento(db, req.ctx, b)));
}));
api.get('/safety-events/:id', allow(...STAFF), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterEvento(db, req.ctx, id)));
}));
api.post('/safety-events/:id/analysis', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = analiseSchema.parse(req.body);
  res.json(await tx(req, (db) => analisarEvento(db, req.ctx, id, b)));
}));
api.post('/safety-events/:id/notivisa', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = notivisaSchema.parse(req.body);
  res.json(await tx(req, (db) => registrarNotivisa(db, req.ctx, id, b)));
}));
api.post('/safety-events/:id/actions', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = acaoSchema.parse(req.body);
  res.status(201).json(await tx(req, (db) => criarAcao(db, req.ctx, id, b)));
}));
api.post('/safety-actions/:id/finish', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = acaoFimSchema.parse(req.body);
  res.json(await tx(req, (db) => encerrarAcao(db, req.ctx, id, b)));
}));
api.post('/safety-events/:id/close', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => concluirEvento(db, req.ctx, id)));
}));
api.post('/safety-events/:id/discard', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req); const b = descartarSchema.parse(req.body);
  res.json(await tx(req, (db) => descartarEvento(db, req.ctx, id, b)));
}));

// Auditoria de contas: conferência das contas de convênio realizadas antes do envio à operadora
api.get('/account-audits', allow('faturamento'), h(async (req, res) => {
  const q = listaAuditoriaSchema.parse(req.query);
  res.json(await tx(req, (db) => listarContas(db, req.ctx, q)));
}));
api.get('/account-audits/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req);
  res.json(await tx(req, (db) => obterConta(db, req.ctx, id)));
}));
api.post('/account-audits/:id', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = auditarSchema.parse(req.body);
  res.json(await tx(req, (db) => auditarConta(db, req.ctx, id, b)));
}));
api.patch('/account-audits/:id/guide', allow('faturamento'), h(async (req, res) => {
  const id = uuidParam(req); const b = guiaSchema.parse(req.body);
  res.json(await tx(req, (db) => corrigirGuia(db, req.ctx, id, b)));
}));

// Fluxo de caixa (financeiro): realizado, previsto e atrasado no período
api.get('/cash-flow', allow('faturamento'), h(async (req, res) => {
  const q = fluxoSchema.parse(req.query);
  res.json(await tx(req, (db) => fluxoDeCaixa(db, req.ctx, q)));
}));

// Destinos dos webhooks (ADR-188): o administrador cadastra pela tela (ex.: o LigaZap)
api.get('/webhooks/subscriptions', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, (db) => whd.lista(db)));
}));
api.post('/webhooks/subscriptions', allow('admin'), h(async (req, res) => {
  const b = whd.criarSchema.parse(req.body ?? {});
  res.status(201).json(await tx(req, (db) => whd.criar(db, req.ctx, b)));
}));
api.patch('/webhooks/subscriptions/:id', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  const b = whd.alterarSchema.parse(req.body ?? {});
  res.json(await tx(req, (db) => whd.alterar(db, req.ctx, id, b)));
}));
api.post('/webhooks/subscriptions/:id/test', allow('admin'), h(async (req, res) => {
  const id = uuidParam(req);
  res.status(202).json(await tx(req, (db) => whd.testar(db, req.ctx, id)));
}));

api.get('/webhooks/outbox', allow('admin'), h(async (req, res) => {
  res.json(await tx(req, async (db) => ({ eventos: (await db.query(
    `SELECT o.id, o.event_id, o.event_type, o.status, o.attempts, o.last_error, o.created_at, o.sent_at, s.url
       FROM webhook_outbox o JOIN webhook_subscriptions s ON s.id = o.subscription_id ORDER BY o.id DESC LIMIT 100`)).rows })));
}));
