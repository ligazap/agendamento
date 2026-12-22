/**
 * Cirurgia segura (ADR-322): checklist da OMS por cirurgia do mapa.
 *  - Três fases, na ordem: antes da indução (sign in), antes da incisão (time out) e antes de o paciente sair da sala
 *    (sign out). Cada fase uma vez, com todos os itens confirmados (422 ITENS_PENDENTES com os que faltam); fora de
 *    ordem → 422 FASE_ANTERIOR_PENDENTE; repetida → 409. Só inserção.
 *  - Painel do dia: as cirurgias do mapa (exceto suspensas) com as fases feitas e a próxima.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
export const FASES: Record<string, { nome: string; itens: Record<string, string> }> = {
  sign_in: { nome: 'Antes da indução anestésica', itens: { identidade: 'Identidade, sítio, procedimento e consentimento confirmados', sitio_marcado: 'Sítio demarcado',
    anestesia_checada: 'Equipamento e medicação anestésica checados', oximetro: 'Oxímetro no paciente e funcionando', alergias: 'Alergias conhecidas verificadas',
    via_aerea: 'Via aérea difícil ou risco de aspiração avaliados', risco_sangramento: 'Risco de perda sanguínea avaliado (acesso e sangue disponíveis)' } },
  time_out: { nome: 'Antes da incisão', itens: { equipe_apresentada: 'Equipe apresentada por nome e função', paciente_procedimento_sitio: 'Paciente, procedimento e sítio confirmados em voz alta',
    antibiotico: 'Antibiótico profilático nos últimos 60 minutos (ou não indicado)', eventos_criticos: 'Eventos críticos previstos (cirurgião, anestesia e enfermagem)',
    imagens: 'Imagens essenciais disponíveis' } },
  sign_out: { nome: 'Antes da saída da sala', itens: { procedimento_registrado: 'Nome do procedimento registrado', contagem: 'Contagem de instrumentais, compressas e agulhas correta',
    amostras: 'Amostras identificadas', equipamentos: 'Problemas com equipamentos resolvidos ou registrados', recuperacao: 'Cuidados da recuperação revisados' } },
};
const ORDEM = ['sign_in', 'time_out', 'sign_out'];

export const faseSchema = z.object({ fase: z.enum(['sign_in', 'time_out', 'sign_out']), itens: z.array(z.string().max(40)).max(20), observacao: z.string().trim().min(3).max(500).optional() }).strict();
export const diaSchema = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

export async function registrar(db: Db, ctx: Ctx, surgeryId: string, b: z.infer<typeof faseSchema>) {
  const { rows: [s] } = await db.query(`SELECT id, map_status FROM surgeries WHERE id = $1 FOR UPDATE`, [surgeryId]);
  if (!s) throw notFound('Cirurgia');
  if (s.map_status === 'suspenso') throw new AppError(422, 'CIRURGIA_SUSPENSA', 'Cirurgia suspensa');
  const { rows: feitas } = await db.query(`SELECT phase FROM safe_surgery_checks WHERE surgery_id = $1`, [surgeryId]);
  const set = new Set(feitas.map((f: any) => f.phase));
  if (set.has(b.fase)) throw new AppError(409, 'FASE_REGISTRADA', 'Esta fase já foi registrada');
  const ant = ORDEM[ORDEM.indexOf(b.fase) - 1];
  if (ant && !set.has(ant)) throw new AppError(422, 'FASE_ANTERIOR_PENDENTE', `Registre antes: ${FASES[ant].nome}`);
  const req = Object.keys(FASES[b.fase].itens);
  const faltam = req.filter((i) => !b.itens.includes(i));
  if (faltam.length) throw new AppError(422, 'ITENS_PENDENTES', 'Confirme todos os itens da fase', { faltam: faltam.map((i) => FASES[b.fase].itens[i]) });
  const { rows: [r] } = await db.query(`INSERT INTO safe_surgery_checks (tenant_id, surgery_id, phase, items, notes, done_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, surgeryId, b.fase, req, b.observacao ?? null, ator(ctx)]);
  await audit(db, ctx, { entity: 'safe_surgery_check', entityId: r.id, action: b.fase, reason: b.observacao, diff: { cirurgia: surgeryId } });
  return { id: r.id as string, cirurgia_id: surgeryId, fase: b.fase, completo: b.fase === 'sign_out' };
}

export async function painel(db: Db, ctx: Ctx, q: z.infer<typeof diaSchema>) {
  const dia = q.data ?? new Date().toLocaleDateString('sv-SE', { timeZone: ctx.timezone });
  const { rows } = await db.query(
    `SELECT s.id, s.map_status, s.laterality, a.start_at, a.protocol, p.name AS paciente, pr.name AS procedimento,
            coalesce((SELECT json_agg(json_build_object('fase', c.phase, 'em', c.done_at, 'por', c.done_by)) FROM safe_surgery_checks c WHERE c.surgery_id = s.id), '[]') AS fases
       FROM surgeries s JOIN appointments a ON a.id = s.appointment_id JOIN patients p ON p.id = a.patient_id LEFT JOIN procedures pr ON pr.id = a.procedure_id
      WHERE (a.start_at AT TIME ZONE $2)::date = $1 AND s.map_status <> 'suspenso' ORDER BY a.start_at LIMIT 200`, [dia, ctx.timezone]);
  const itens = rows.map((r: any) => {
    const feitas = new Set(r.fases.map((f: any) => f.fase));
    const prox = ORDEM.find((f) => !feitas.has(f)) ?? null;
    return { id: r.id, protocolo: r.protocol, paciente: r.paciente, procedimento: r.procedimento, inicio: r.start_at, lateralidade: r.laterality, status_mapa: r.map_status,
      fases: r.fases, proxima: prox, proxima_nome: prox ? FASES[prox].nome : null, completo: !prox };
  });
  return { data: dia, fases: Object.fromEntries(Object.entries(FASES).map(([k, f]) => [k, { nome: f.nome, itens: Object.entries(f.itens).map(([id, nome]) => ({ id, nome })) }])),
    resumo: { cirurgias: itens.length, completas: itens.filter((i) => i.completo).length }, itens };
}
