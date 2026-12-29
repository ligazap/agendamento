/**
 * Ficha do paciente (ADR-528) e indicadores de comparecimento (ADR-532).
 *  - Ficha: o cadastro (com o que falta completar), as alergias ativas, os próximos agendamentos, os documentos emitidos
 *    (atestados, receitas, encaminhamentos e pedidos de exames: só código, tipo e data, sem o texto) e a pendência financeira.
 *  - Indicadores: atendimentos realizados, faltas e a taxa de faltas (faltas ÷ (realizados + faltas)), o último atendimento e o
 *    próximo. "Falta muito" = ao menos 3 faltas e taxa de 30% ou mais: o Novo agendamento avisa (sem bloquear).
 */
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { getPatient } from './patientAdmin.js';
import { avaliar } from './bloqueioDebito.js';
import { doPaciente as responsaveisDo } from './responsaveis.js';
import { alertas as alertasDo, idsUnificados } from './pacienteExtra.js';

export const FALTA_MUITO = { faltas: 3, taxa: 0.3 };

export async function indicadores(db: Db, ctx: Ctx, patientId: string) {
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE a.status = 'realizado')::int AS realizados,
            count(*) FILTER (WHERE a.status = 'faltou')::int AS faltas,
            count(*) FILTER (WHERE a.status = 'cancelado')::int AS cancelados,
            (SELECT json_build_object('data', (u.start_at AT TIME ZONE $2)::date::text, 'servico', pr.name, 'prestador', pf.name)
               FROM appointments u JOIN procedures pr ON pr.id = u.procedure_id LEFT JOIN professionals pf ON pf.id = u.professional_id
              WHERE u.patient_id = $1 AND u.status = 'realizado' ORDER BY u.start_at DESC LIMIT 1) AS ultimo,
            (SELECT json_build_object('id', x.id, 'inicio', x.start_at, 'data', (x.start_at AT TIME ZONE $2)::date::text,
                    'hora', to_char(x.start_at AT TIME ZONE $2, 'HH24:MI'), 'servico', pr.name, 'prestador', pf.name, 'status', x.status::text)
               FROM appointments x JOIN procedures pr ON pr.id = x.procedure_id LEFT JOIN professionals pf ON pf.id = x.professional_id
              WHERE x.patient_id = $1 AND x.status IN ('agendado','confirmado','em_atendimento') AND x.end_at > now() ORDER BY x.start_at LIMIT 1) AS proximo
       FROM appointments a WHERE a.patient_id = $1`, [patientId, ctx.timezone]);
  const base = r.realizados + r.faltas;
  const taxa = base ? Math.round((r.faltas / base) * 1000) / 10 : 0;
  return { total: r.total as number, realizados: r.realizados as number, faltas: r.faltas as number, cancelados: r.cancelados as number,
    taxa_faltas: taxa, falta_muito: r.faltas >= FALTA_MUITO.faltas && taxa >= FALTA_MUITO.taxa * 100,
    ultimo: r.ultimo ?? null, proximo: r.proximo ?? null };
}

export async function ficha(db: Db, ctx: Ctx, patientId: string) {
  const paciente = await getPatient(db, patientId);
  const ids = await idsUnificados(db, patientId);   // documentos assinados de cadastros unificados ficam neles (ADR-534)
  const [{ rows: alergias }, { rows: [sem] }, { rows: proximos }, { rows: documentos }, fin, ind] = await Promise.all([
    db.query(`SELECT substance AS substancia, category AS categoria, reaction AS reacao, severity AS gravidade
                FROM patient_allergies WHERE patient_id = $1 AND status = 'ativa' ORDER BY (severity IN ('grave','anafilaxia')) DESC, substance`, [patientId]),
    db.query(`SELECT no_known_allergies AS nega FROM patients WHERE id = $1`, [patientId]),
    db.query(`SELECT a.id, a.protocol AS protocolo, a.type::text AS tipo, a.status::text AS status, (a.start_at AT TIME ZONE $2)::date::text AS data,
                     to_char(a.start_at AT TIME ZONE $2, 'HH24:MI') AS hora, pr.name AS servico, pf.name AS prestador, r.name AS sala
                FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms r ON r.id = a.room_id
                LEFT JOIN professionals pf ON pf.id = a.professional_id
               WHERE a.patient_id = $1 AND a.status IN ('agendado','confirmado','em_atendimento') AND a.end_at > now()
               ORDER BY a.start_at LIMIT 5`, [patientId, ctx.timezone]),
    db.query(`SELECT * FROM (
                SELECT CASE kind WHEN 'atestado' THEN 'Atestado' ELSE 'Declaração de comparecimento' END AS tipo, code AS codigo, issued_at AS emitido_em
                  FROM medical_documents WHERE patient_id = ANY($1::uuid[])
                UNION ALL SELECT 'Receita', code, issued_at FROM outpatient_prescriptions WHERE patient_id = ANY($1::uuid[])
                UNION ALL SELECT 'Encaminhamento', code, issued_at FROM referrals WHERE patient_id = ANY($1::uuid[])
                UNION ALL SELECT 'Pedido de exames', code, issued_at FROM exam_requests WHERE patient_id = ANY($1::uuid[])) d
               ORDER BY emitido_em DESC LIMIT 30`, [ids]),
    avaliar(db, ctx, patientId),
    indicadores(db, ctx, patientId),
  ]);
  const [al, { rows: [ex] }, { rows: unif }] = await Promise.all([alertasDo(db, patientId),
    db.query(`SELECT EXISTS (SELECT 1 FROM patient_photos WHERE patient_id = $1 AND removed_at IS NULL) AS foto,
      (SELECT count(*)::int FROM patient_attachments WHERE patient_id = ANY($2::uuid[]) AND removed_at IS NULL) AS anexos,
      (SELECT json_build_object('nome', m.name, 'data', r.referred_on) FROM patient_referrals r JOIN referring_physicians m ON m.id = r.physician_id
        WHERE r.patient_id = ANY($2::uuid[]) AND r.cancelled_at IS NULL ORDER BY r.referred_on DESC, r.created_at DESC LIMIT 1) AS encaminhador`, [patientId, ids]),
    db.query(`SELECT m.source_id AS id, p.medical_record AS prontuario, m.merged_at AS em, m.merged_by AS por, m.kept AS ficou
      FROM patient_merges m JOIN patients p ON p.id = m.source_id WHERE m.target_id = $1 ORDER BY m.merged_at`, [patientId])]);
  // histórico de chegadas (senha da recepção) e, só para quem mexe no cadastro, os responsáveis ativos (ADR-707)
  const { rows: chegadas } = await db.query(
    `SELECT q.arrived_at AS em, q.code AS senha, q.status AS situacao, pr.name AS servico, pf.name AS prestador,
            CASE WHEN q.first_called_at IS NOT NULL THEN greatest(0, round(extract(epoch FROM q.first_called_at - q.arrived_at) / 60))::int END AS espera_min
       FROM queue_tickets q JOIN appointments a ON a.id = q.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE q.patient_id = ANY($1::uuid[]) AND q.status <> 'cancelado' ORDER BY q.arrived_at DESC LIMIT 5`, [ids]);
  const responsaveis = ['recepcao', 'admin'].includes(ctx.role)
    ? (await responsaveisDo(db, { prontuario: paciente.prontuario })).responsaveis.filter((r) => !r.revogado) : null;
  return {
    paciente,
    chegadas: chegadas as { em: Date; senha: string; situacao: string; servico: string; prestador: string | null; espera_min: number | null }[],
    responsaveis,
    alergias: { ativas: alergias, nega_alergias: sem?.nega === true && !alergias.length, verificado: sem?.nega !== null && sem?.nega !== undefined || alergias.length > 0 },
    proximos,
    documentos,
    financeiro: { pendencia: fin.pendencia, bloqueio: fin.bloqueio },
    indicadores: ind,
    alertas_paciente: al,
    tem_foto: ex.foto as boolean,
    anexos: ex.anexos as number,
    encaminhador: (ex.encaminhador ?? null) as { nome: string; data: string } | null,
    unificados: unif.map((u: any) => ({ id: u.id as string, prontuario: u.prontuario as string, em: u.em as Date, por: u.por as string, ficou: Object.keys(u.ficou ?? {}) })),
  };
}
