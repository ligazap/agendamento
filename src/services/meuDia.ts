/**
 * Meu dia (ADR-349): ao entrar, cada perfil vê as pendências que são dele, com atalho para a tela.
 *  - Só contagens (nada de nome de paciente); o RLS limita ao hospital da sessão.
 *  - Cada indicador diz o tom: "alerta" quando há algo vencido ou fora do prazo, "atencao" quando há fila, "ok" quando zerado.
 */
import type { Db } from '../db.js';
import type { Ctx, Role } from '../middleware/auth.js';
import { PROXIMA_TROCA_SQL } from './feridas.js';
import { DIAS_ALERTA, DIAS_AVISO } from './copiaSeguranca.js';
import { alertasSql } from './acessosProntuario.js';
import { CONTAGEM_SQL as SEM_DESFECHO_SQL } from './semDesfecho.js';
import { CONTAGEM_SQL as RECURSOS_SQL } from './recursoNegativa.js';
import { MEU_DIA_SQL as REGULACAO_SQL } from './regulacao.js';
import { MEU_DIA_SQL as CUIDADOR_SQL } from './cuidador.js';
import { MEU_DIA_SQL as LIGACAO_QT_SQL } from './ligacaoQuimio.js';
import { MEU_DIA_SQL as ALTO_CUSTO_SQL } from './altoCusto.js';
import { MEU_DIA_SQL as LEITURA_SQL } from './leituraResultado.js';
import { MEU_DIA_SQL as FRASCOS_SQL } from './aproveitamentoFrascos.js';
import { MEU_DIA_SQL as ENTRE_UNIDADES_SQL } from './transferenciaEstoque.js';
import { MEU_DIA_SQL as TRANSFERENCIA_SQL } from './transferenciaHospital.js';
import { MEU_DIA_SQL as PREPARO_SQL } from './preparoCirurgia.js';
import { MEU_DIA_SQL as POS_OP_SQL } from './posOperatorio.js';
import { MEU_DIA_SQL as REINTERNA_SQL } from './reinternacao.js';
import { MEU_DIA_SQL as VISITA_SQL } from './visitaDiaria.js';
import { MEU_DIA_SQL as TROMBOSE_SQL } from './trombose.js';
import { MEU_DIA_SQL as SEPSE_SQL } from './sepse.js';
import { MEU_DIA_SQL as MATERIAL_SQL } from './materialCirurgia.js';
import { MEU_DIA_SQL as PREHAB_SQL } from './preHabilitacao.js';
import { MEU_DIA_SQL as GLICEMIA_SQL } from './glicemiaInternado.js';
import { MEU_DIA_SQL as SOCIAL_SQL } from './servicoSocial.js';
import { MEU_DIA_SQL as RECOLHE_SQL } from './recolhimentoLote.js';
import { MEU_DIA_SQL as REAB_SQL } from './reabilitacao.js';
import { MEU_DIA_SQL as DIMENS_SQL } from './dimensionamento.js';

type Indicador = {
  id: string; titulo: string; aba: string; perfis: Role[]; icone: string;
  sql: string; descricao: (n: number, extra: number) => string; alerta?: boolean; soUnidades?: boolean;   // soUnidades: só com mais de uma unidade
};

// $1 = fuso do hospital. Cada consulta devolve (n, extra): extra é o "vencido" que torna o cartão um alerta.
const INDICADORES: Indicador[] = [
  { id: 'agenda_hoje', titulo: 'Agenda de hoje', aba: 'agenda', perfis: ['recepcao', 'admin'], icone: 'agenda',
    sql: `SELECT count(*) FILTER (WHERE status::text IN ('agendado','confirmado','em_atendimento'))::int AS n,
                 count(*) FILTER (WHERE status::text = 'agendado')::int AS extra
            FROM appointments WHERE (start_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date`,
    descricao: (n, e) => (n ? `${n} atendimento(s) hoje${e ? `, ${e} sem confirmação` : ''}` : 'Nenhum atendimento hoje') },
  // dia passado sem realizado nem falta (ADR-709)
  { id: 'sem_desfecho', titulo: 'Atendimentos sem desfecho', aba: 'semdesfecho', perfis: ['recepcao', 'admin'], icone: 'relogio', alerta: true, sql: SEM_DESFECHO_SQL,
    descricao: (n, e) => (n ? `${n} de dias passados a encerrar${e ? `, ${e} há mais de 7 dias` : ''}` : 'Tudo encerrado') },
  // mensagens do portal (ADR-704): só para quem responde; o alerta é o prazo vencido ou um sinal de alarme no texto
  { id: 'mensagens_portal', titulo: 'Mensagens do portal', aba: 'mensagensportal', perfis: ['recepcao', 'admin'], icone: 'conversa', alerta: true,
    sql: `SELECT count(*)::int AS n, count(*) FILTER (WHERE due_at < now() OR alarm)::int AS extra FROM portal_threads WHERE status = 'aguardando'`,
    descricao: (n, e) => (n ? `${n} mensagem(ns) a responder${e ? `, ${e} vencida(s) ou com sinal de alarme` : ''}` : 'Nenhuma mensagem a responder') },
  { id: 'respostas_whatsapp', titulo: 'Respostas do WhatsApp', aba: 'respostaszap', perfis: ['recepcao', 'admin'], icone: 'conversa', alerta: true,
    sql: `SELECT count(*)::int AS n, count(*) FILTER (WHERE received_at < now() - interval '24 hours')::int AS extra
            FROM whatsapp_replies WHERE status = 'pendente'`,
    descricao: (n, e) => (n ? `${n} resposta(s) a tratar${e ? `, ${e} há mais de 24 h` : ''}` : 'Nenhuma resposta pendente') },
  // espera longa (ADR-559): o limite da sala, o padrão do hospital ou 30 minutos
  { id: 'espera_longa', titulo: 'Espera na recepção', aba: 'chamada', perfis: ['recepcao', 'admin'], icone: 'relogio', alerta: true,
    sql: `SELECT count(*)::int AS n,
                 count(*) FILTER (WHERE now() - q.arrived_at >= make_interval(mins => coalesce(ls.minutes, lp.minutes, 30)))::int AS extra
            FROM queue_tickets q LEFT JOIN queue_wait_limits ls ON ls.room_id = q.room_id
            LEFT JOIN queue_wait_limits lp ON lp.room_id IS NULL
           WHERE q.status = 'aguardando' AND q.day = (now() AT TIME ZONE $1)::date`,
    descricao: (n, e) => (n ? `${n} aguardando${e ? `, ${e} além do limite de espera` : ''}` : 'Ninguém aguardando agora') },
  { id: 'encaixes', titulo: 'Pedidos de encaixe', aba: 'pedidosencaixe', perfis: ['recepcao', 'admin'], icone: 'relogio', alerta: true,
    sql: `SELECT count(*)::int AS n, count(*) FILTER (WHERE desired_date < (now() AT TIME ZONE $1)::date)::int AS extra
            FROM fit_in_requests WHERE status = 'pendente'`,
    descricao: (n, e) => (n ? `${n} aguardando decisão${e ? `, ${e} com a data passada` : ''}` : 'Nenhum pedido aguardando') },
  { id: 'valor_critico', titulo: 'Valores críticos', aba: 'valorcritico', perfis: ['recepcao', 'admin'], icone: 'alerta', alerta: true,
    sql: `SELECT count(*)::int AS n, count(*) FILTER (WHERE due_at < now())::int AS extra
            FROM critical_result_followups WHERE status = 'pendente'`,
    descricao: (n, e) => (n ? `${n} consulta(s) a marcar${e ? `, ${e} fora do prazo` : ''}` : 'Nenhuma consulta pendente') },
  { id: 'faltas', titulo: 'Faltas recentes', aba: 'faltosos', perfis: ['recepcao', 'admin'], icone: 'pessoa',
    sql: `SELECT count(*)::int AS n, 0 AS extra FROM appointments
           WHERE status::text = 'faltou' AND start_at > now() - interval '7 days'`,
    descricao: (n) => (n ? `${n} falta(s) nos últimos 7 dias` : 'Nenhuma falta nos últimos 7 dias') },
  // acessos ao prontuário fora do padrão (ADR-692)
  { id: 'acessos_prontuario', titulo: 'Acessos ao prontuário', aba: 'acessospep', perfis: ['admin'], icone: 'cadeado', alerta: true,
    sql: `SELECT count(*)::int AS n, count(*) FILTER (WHERE a.tipo IN ('colega','volume'))::int AS extra FROM (${alertasSql(7)}) a
           WHERE NOT EXISTS (SELECT 1 FROM record_access_reviews r WHERE r.alert_key = a.chave)`,
    descricao: (n) => (n ? `${n} aviso(s) a conferir nos últimos 7 dias` : 'Nenhum acesso fora do padrão') },
  // curativo ou bolsa de estomia com a troca para hoje ou atrasada (ADR-702)
  { id: 'curativos', titulo: 'Curativos', aba: 'feridas', perfis: ['recepcao', 'admin'], icone: 'pessoa', alerta: true,
    sql: `SELECT count(*)::int AS n, count(*) FILTER (WHERE x.dia < (now() AT TIME ZONE $1)::date)::int AS extra
            FROM (${PROXIMA_TROCA_SQL}) x WHERE x.dia <= (now() AT TIME ZONE $1)::date`,
    descricao: (n, e) => (n ? `${n} troca(s) a fazer${e ? `, ${e} atrasada(s)` : ''}` : 'Nenhuma troca para hoje') },
  // cópia de segurança velha ou nunca feita (ADR-696)
  { id: 'copia_seguranca', titulo: 'Cópia de segurança', aba: 'copiaseg', perfis: ['admin'], icone: 'baixar', alerta: true,
    sql: `SELECT (x.dias IS NULL OR x.dias >= ${DIAS_AVISO})::int AS n, (x.dias IS NULL OR x.dias >= ${DIAS_ALERTA})::int AS extra
            FROM (SELECT extract(day FROM now() - max(finished_at)) AS dias FROM backup_runs WHERE status = 'concluida') x`,
    descricao: (n, e) => (n ? (e ? `Sem cópia nos últimos ${DIAS_ALERTA} dias` : `A última tem mais de ${DIAS_AVISO} dias`) : 'Em dia') },
  // só para o hospital que já usa o pacote: hoje ainda não foi gerado, ou há atendimento em papel a registrar (ADR-697)
  { id: 'contingencia', titulo: 'Contingência', aba: 'contingencia', perfis: ['recepcao', 'admin'], icone: 'alerta',
    sql: `SELECT (EXISTS (SELECT 1 FROM contingency_packages WHERE created_at > now() - interval '15 days')
              AND NOT EXISTS (SELECT 1 FROM contingency_packages WHERE day = (now() AT TIME ZONE $1)::date))::int + p.n AS n, p.n AS extra
            FROM (SELECT count(*)::int AS n FROM contingency_entries WHERE outcome = 'sem_agendamento' AND resolved_at IS NULL) p`,
    descricao: (n, e) => (n ? [n > e ? 'gerar o pacote de hoje' : '', e ? `${e} atendimento(s) em papel a registrar` : ''].filter(Boolean).join('; ') : 'Nada pendente') },
  { id: 'lista_espera', titulo: 'Lista de espera', aba: 'fila', perfis: ['recepcao', 'admin'], icone: 'fila',
    sql: `SELECT count(*)::int AS n, 0 AS extra FROM waitlist WHERE status::text = 'aguardando'`,
    descricao: (n) => (n ? `${n} paciente(s) aguardando vaga` : 'Ninguém aguardando') },
  { id: 'estoque', titulo: 'Estoque abaixo do mínimo', aba: 'estoque', perfis: ['farmacia', 'admin'], icone: 'caixa', alerta: true,
    sql: `SELECT count(*) FILTER (WHERE s.saldo < s.minimo)::int AS n,
                 count(*) FILTER (WHERE s.saldo = 0 AND s.minimo > 0)::int AS extra
            FROM inventory_items i CROSS JOIN LATERAL inventory_saldo(i.id) s WHERE i.active`,
    descricao: (n, e) => (n ? `${n} item(ns) abaixo do mínimo${e ? `, ${e} zerado(s)` : ''}` : 'Estoque acima do mínimo') },
  // linhas do livro sem a segunda conferência (ADR-699)
  { id: 'controlados', titulo: 'Livro de controlados', aba: 'controlados', perfis: ['farmacia', 'admin'], icone: 'prancheta', alerta: true,
    sql: `SELECT count(*)::int AS n, count(*) FILTER (WHERE created_at < now() - interval '3 days')::int AS extra FROM controlled_ledger WHERE checked_at IS NULL AND in_branch(branch_id)`,
    descricao: (n, e) => (n ? `${n} linha(s) sem conferência${e ? `, ${e} há mais de 3 dias` : ''}` : 'Livro conferido') },
  { id: 'glosas', titulo: 'Glosas em aberto', aba: 'glosas', perfis: ['faturamento', 'admin'], icone: 'documento', alerta: true,
    sql: `SELECT count(*)::int AS n, count(*) FILTER (WHERE appeal_deadline <= (now() AT TIME ZONE $1)::date + 5)::int AS extra
            FROM claim_denials WHERE status = 'aberta'`,
    descricao: (n, e) => (n ? `${n} glosa(s) em aberto${e ? `, ${e} com recurso vencendo em até 5 dias` : ''}` : 'Nenhuma glosa em aberto') },
  // negativa de autorização sem recurso ou com recurso em andamento (ADR-710)
  { id: 'recursos_negativa', titulo: 'Recursos de negativa', aba: 'recursonegativa', perfis: ['recepcao', 'faturamento', 'admin'], icone: 'documento', alerta: true, sql: RECURSOS_SQL,
    descricao: (n, e) => (n ? `${n} negativa(s) a tratar${e ? `, ${e} com prazo vencido ou tratamento ameaçado` : ''}` : 'Nenhuma negativa a tratar') },
  // solicitação do SISREG com prazo curto ou baixa a dar (ADR-713)
  { id: 'regulacao', titulo: 'Regulação SUS', aba: 'regulacao', perfis: ['recepcao', 'admin'], icone: 'documento', alerta: true, sql: REGULACAO_SQL,
    descricao: (n, e) => (n ? `${n} solicitação(ões) a resolver${e ? `, ${e} atrasada(s)` : ''}` : 'Nada a resolver') },
  // família a contatar depois do óbito e cuidador a revisar (ADR-714)
  { id: 'cuidador_luto', titulo: 'Cuidador e luto', aba: 'cuidador', perfis: ['recepcao', 'admin'], icone: 'coracao', alerta: true, sql: CUIDADOR_SQL,
    descricao: (n, e) => (n ? `${n} contato(s) ou revisão(ões)${e ? `, ${e} em atraso ou com risco` : ''}` : 'Nenhum contato para hoje') },
  // ligação da enfermagem de 24 a 72 h depois da infusão (ADR-715)
  { id: 'ligacao_quimio', titulo: 'Ligações da quimioterapia', aba: 'ligaquimio', perfis: ['recepcao', 'admin'], icone: 'coracao', alerta: true, sql: LIGACAO_QT_SQL,
    descricao: (n, e) => (n ? `${n} paciente(s) a ligar depois da infusão${e ? `, ${e} fora do prazo` : ''}` : 'Nenhuma ligação para agora') },
  // remédio do paciente que vai faltar, resposta a cobrar ou aprovação a renovar (ADR-716)
  { id: 'alto_custo', titulo: 'Medicamento de alto custo', aba: 'altocusto', perfis: ['recepcao', 'farmacia', 'admin'], icone: 'caixa', alerta: true, sql: ALTO_CUSTO_SQL,
    descricao: (n, e) => (n ? `${n} pedido(s) com pendência${e ? `, ${e} com remédio para faltar` : ''}` : 'Nenhum pedido com pendência') },
  // laudo, laboratório ou biópsia que nenhum médico leu (ADR-718)
  { id: 'resultados_ler', titulo: 'Resultados sem leitura', aba: 'resultadosler', perfis: ['recepcao', 'admin'], icone: 'documento', alerta: true, sql: LEITURA_SQL,
    descricao: (n, e) => (n ? `${n} resultado(s) que nenhum médico leu${e ? `, ${e} fora do prazo` : ''}` : 'Todos os resultados foram lidos') },
  // sobra de frasco aberto (ADR-719)
  { id: 'frascos', titulo: 'Frascos abertos', aba: 'frascos', perfis: ['farmacia', 'admin'], icone: 'caixa', alerta: true, sql: FRASCOS_SQL,
    descricao: (n, e) => (n ? `${n} frasco(s) com sobra${e ? `, ${e} vencido(s) a descartar` : ''}` : 'Nenhuma sobra de frasco') },
  // material a separar para outra unidade ou a conferir na chegada (ADR-729)
  { id: 'estoque_unidades', titulo: 'Material entre unidades', aba: 'estoqueunidades', perfis: ['farmacia', 'admin'], icone: 'caixa', alerta: true, soUnidades: true, sql: ENTRE_UNIDADES_SQL,
    descricao: (n, e) => (n ? `${n} a separar ou receber${e ? `, ${e} urgente(s) ou há mais de dois dias a caminho` : ''}` : 'Nada a separar nem a receber') },
  // pedido de vaga, vaga aceita ou paciente a caminho (ADR-720)
  { id: 'transferencias', titulo: 'Transferências entre hospitais', aba: 'transferencias', perfis: ['recepcao', 'admin'], icone: 'cama', alerta: true, sql: TRANSFERENCIA_SQL,
    descricao: (n, e) => (n ? `${n} em andamento${e ? `, ${e} esperando vaga há muito tempo` : ''}` : 'Nenhuma transferência em andamento') },
  // cirurgia perto com algo faltando (ADR-721)
  { id: 'preparo_cirurgia', titulo: 'Preparo para cirurgia', aba: 'preparocirurgia', perfis: ['recepcao', 'farmacia', 'admin'], icone: 'prancheta', alerta: true, sql: PREPARO_SQL,
    descricao: (n, e) => (n ? `${n} cirurgia(s) perto com algo faltando${e ? `, ${e} para hoje ou amanhã` : ''}` : 'Cirurgias próximas com o preparo em dia') },
  // contato da enfermagem depois da cirurgia e sinal de alarme sem conduta (ADR-731)
  { id: 'pos_operatorio', titulo: 'Pós-operatório', aba: 'posoperatorio', perfis: ['recepcao', 'admin'], icone: 'coracao', alerta: true, sql: POS_OP_SQL,
    descricao: (n, e) => (n ? `${n} paciente(s) a contatar ou avaliar${e ? `, ${e} fora do prazo` : ''}` : 'Nenhum contato para agora') },
  // volta ao hospital em até 30 dias sem análise (ADR-733)
  { id: 'reinternacao', titulo: 'Reinternações', aba: 'reinternacao', perfis: ['recepcao', 'admin'], icone: 'cama', alerta: true, sql: REINTERNA_SQL,
    descricao: (n, e) => (n ? `${n} reinternação(ões) a analisar${e ? `, ${e} há mais de 7 dias` : ''}` : 'Nenhuma reinternação a analisar') },
  // paciente internado: sepse, trombose e a visita do dia (ADR-734 a 736)
  { id: 'sepse', titulo: 'Sepse no internado', aba: 'sepse', perfis: ['recepcao', 'admin'], icone: 'coracao', alerta: true, sql: SEPSE_SQL,
    descricao: (n, e) => (n ? `${n} alerta(s) ou protocolo(s) aberto(s)${e ? `, ${e} fora do prazo` : ''}` : 'Nenhum alerta nem protocolo aberto') },
  { id: 'trombose', titulo: 'Prevenção de trombose', aba: 'trombose', perfis: ['recepcao', 'admin'], icone: 'prancheta', alerta: true, sql: TROMBOSE_SQL,
    descricao: (n, e) => (n ? `${n} internado(s) a avaliar ou prescrever${e ? `, ${e} fora do prazo` : ''}` : 'Internados com a prevenção em dia') },
  { id: 'visita_diaria', titulo: 'Visita diária', aba: 'visitadiaria', perfis: ['recepcao', 'admin'], icone: 'cama', alerta: true, sql: VISITA_SQL,
    descricao: (n, e) => (n ? `${n} internado(s) sem visita hoje${e ? `, ${e} também sem visita ontem` : ''}` : 'Todos os internados visitados hoje') },
  // glicemia do internado, material e preparo para a cirurgia (ADR-737 a 739)
  { id: 'glicemia', titulo: 'Glicemia no internado', aba: 'glicemia', perfis: ['recepcao', 'admin'], icone: 'coracao', alerta: true, sql: GLICEMIA_SQL,
    descricao: (n, e) => (n ? `${n} internado(s) a medir, tratar ou rever${e ? `, ${e} agora` : ''}` : 'Nenhuma pendência de glicemia') },
  { id: 'material_cirurgia', titulo: 'Material por cirurgia', aba: 'materialcirurgia', perfis: ['recepcao', 'farmacia', 'admin'], icone: 'prancheta', alerta: true, sql: MATERIAL_SQL,
    descricao: (n, e) => (n ? `${n} cirurgia(s) com material a separar, conferir ou devolver${e ? `, ${e} para agora` : ''}` : 'Nenhum material a separar ou conferir') },
  { id: 'prehab', titulo: 'Preparo antes da cirurgia', aba: 'prehabilitacao', perfis: ['recepcao', 'admin'], icone: 'coracao', alerta: true, sql: PREHAB_SQL,
    descricao: (n, e) => (n ? `${n} paciente(s) a planejar ou acompanhar${e ? `, ${e} com o plano a atualizar` : ''}` : 'Nenhum preparo pendente') },
  // encaminhamentos, retornos e prazos de benefícios (ADR-723)
  { id: 'servico_social', titulo: 'Serviço social', aba: 'servicosocial', perfis: ['recepcao', 'admin'], icone: 'pessoa', alerta: true, sql: SOCIAL_SQL,
    descricao: (n, e) => (n ? `${n} item(ns) para o serviço social${e ? `, ${e} com prazo vencido` : ''}` : 'Nada pendente no serviço social') },
  { id: 'recolhimento_lote', titulo: 'Lotes recolhidos', aba: 'recolhimentos', perfis: ['recepcao', 'farmacia', 'admin'], icone: 'alerta', alerta: true, sql: RECOLHE_SQL,
    descricao: (n, e) => (n ? `${n} recolhimento(s) em andamento${e ? `, ${e} paciente(s) por avisar` : ''}` : 'Nenhum lote em recolhimento') },
  { id: 'reabilitacao', titulo: 'Reabilitação', aba: 'reabilitacao', perfis: ['recepcao', 'admin'], icone: 'pessoa', alerta: true, sql: REAB_SQL,
    descricao: (n, e) => (n ? `${n} paciente(s) para ver${e ? `, ${e} faltando ou sem sessão` : ''}` : 'Nada pendente na reabilitação') },
  { id: 'dimensionamento', titulo: 'Classificação dos internados', aba: 'dimensionamento', perfis: ['recepcao', 'admin'], icone: 'cama', alerta: true, sql: DIMENS_SQL,
    descricao: (n, e) => (n ? `${n} internado(s) sem a classificação de hoje${e ? `, ${e} sem nenhuma desde ontem` : ''}` : 'Todos os internados classificados hoje') },
  { id: 'contas_pagar', titulo: 'Contas a pagar', aba: 'contas', perfis: ['faturamento', 'admin'], icone: 'moeda', alerta: true,
    sql: `SELECT count(*) FILTER (WHERE due_date <= (now() AT TIME ZONE $1)::date + 3)::int AS n,
                 count(*) FILTER (WHERE due_date < (now() AT TIME ZONE $1)::date)::int AS extra
            FROM payables WHERE status = 'aberto'`,
    descricao: (n, e) => (n ? `${n} vencendo em até 3 dias${e ? `, ${e} vencida(s)` : ''}` : 'Nada vencendo nos próximos dias') },
];

export async function painel(db: Db, ctx: Ctx) {
  const varias = (await db.query(`SELECT tem_unidades($1) AS v`, [ctx.tenantId])).rows[0].v as boolean;
  const meus = INDICADORES.filter((i) => i.perfis.includes(ctx.role) && (varias || !i.soUnidades));
  const indicadores = [], achados = new Map<string, { n?: unknown; extra?: unknown }>();
  for (let k = 0; k < meus.length; k += 10) {   // dez indicadores por consulta: menos idas ao banco
    const sql = meus.slice(k, k + 10).map((i) => `SELECT '${i.id}' AS id, to_jsonb(q) AS r FROM (${i.sql}) q`).join(' UNION ALL ');
    const { rows } = await db.query(sql, sql.includes('$1') ? [ctx.timezone] : []);
    for (const x of rows) achados.set(x.id, x.r);
  }
  for (const i of meus) {
    const r = achados.get(i.id);
    const n = Number(r?.n ?? 0); const extra = Number(r?.extra ?? 0);
    const tom = n === 0 ? 'ok' : i.alerta && extra > 0 ? 'alerta' : 'atencao';
    indicadores.push({ id: i.id, titulo: i.titulo, aba: i.aba, icone: i.icone, total: n, destaque: extra, tom, descricao: i.descricao(n, extra) });
  }
  // carga da semana (ADR-363): atendimentos ativos de hoje até daqui a 6 dias, só para quem vê a agenda
  let semana: { data: string; dia: string; total: number }[] | null = null;
  if (meus.some((i) => i.id === 'agenda_hoje')) {
    const { rows } = await db.query(
      `SELECT d::date::text AS data, to_char(d, 'ID')::int AS dow,
              (SELECT count(*)::int FROM appointments a
                WHERE (a.start_at AT TIME ZONE $1)::date = d::date AND a.status::text IN ('agendado','confirmado','em_atendimento','realizado')) AS total
         FROM generate_series((now() AT TIME ZONE $1)::date, (now() AT TIME ZONE $1)::date + 6, interval '1 day') d ORDER BY d`, [ctx.timezone]);
    const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
    semana = rows.map((r: any) => ({ data: r.data as string, dia: DIAS[Number(r.dow) - 1], total: Number(r.total) }));
  }
  const hora = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hourCycle: 'h23', timeZone: ctx.timezone }).format(new Date()));
  const saudacao = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  return {
    saudacao, nome: ctx.actorName, hospital: ctx.tenantName,
    data: new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: ctx.timezone }).format(new Date()),
    alertas: indicadores.filter((i) => i.tom === 'alerta').length,
    indicadores,
    semana,
  };
}
