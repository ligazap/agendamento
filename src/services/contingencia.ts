/**
 * Plano para queda de internet (ADR-697).
 *  - Pacote do dia: uma página só, que abre sem internet, com a agenda por profissional (contato, alergias, alertas), os
 *    internados com leito, os ramais e fichas em branco. É gerado antes; fica no papel ou no computador de quem baixou.
 *  - Lançar depois: quem foi atendido e quem faltou, em lote, cada um pela mesma regra da ação individual. O que foi feito sem
 *    agendamento vira pendência até alguém registrar no lugar certo.
 *  - A evolução não entra por aqui: quem atendeu escreve e assina a sua, ou a folha é digitalizada na ficha do paciente.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { audit } from './audit.js';
import { diaIso } from './atestados.js';
import { changeStatus } from './appointments.js';
import { alertasDe } from './pacienteExtra.js';

const DIAS_FRENTE = 7, DIAS_TRAS = 15;
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'data inválida');
export const pacoteSchema = z.object({ dia, fichas: z.number().int().min(0).max(30).default(10) }).strict();
export const diaSchema = z.object({ dia: dia.optional() });
export const lancarSchema = z.object({ dia, itens: z.array(z.object({
  id: z.string().uuid(), resultado: z.enum(['realizado', 'faltou']), hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), obs: z.string().trim().min(3).max(500).optional(),
}).strict()).min(1).max(10).refine((l) => new Set(l.map((x) => x.id)).size === l.length, 'agendamento repetido') }).strict();
export const semAgendamentoSchema = z.object({ dia, paciente: z.string().trim().min(3).max(120), hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), obs: z.string().trim().min(3, 'diga o que foi feito').max(500) }).strict();
export const resolverSchema = z.object({ como: z.string().trim().min(3).max(300) }).strict();

const mais = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const br = (d: string) => d.split('-').reverse().join('/');
function dentro(ctx: Ctx, d: string, passado: boolean) {
  const hoje = diaIso(new Date(), ctx.timezone);
  if (passado ? d > hoje || d < mais(hoje, -DIAS_TRAS) : d < hoje || d > mais(hoje, DIAS_FRENTE))
    throw new AppError(422, 'DIA_FORA_DO_PRAZO', passado ? `Lance o que foi feito hoje ou nos últimos ${DIAS_TRAS} dias` : `O pacote é de hoje até ${DIAS_FRENTE} dias à frente`);
}

export async function pacote(db: Db, ctx: Ctx, b: z.infer<typeof pacoteSchema>) {
  dentro(ctx, b.dia, false);
  const { rows: ag } = await db.query(
    `SELECT a.id, a.protocol, a.type::text AS tipo, a.status::text AS status, a.patient_id, to_char(a.start_at AT TIME ZONE $2, 'HH24:MI') AS hora, a.notes,
            pr.name AS servico, rm.name AS sala, pf.name AS medico, coalesce(i.name, 'Particular') AS convenio, f.status::text AS fin
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id JOIN rooms rm ON rm.id = a.room_id LEFT JOIN professionals pf ON pf.id = a.professional_id
       LEFT JOIN financial_records f ON f.appointment_id = a.id LEFT JOIN insurers i ON i.id = f.insurer_id
      WHERE a.start_at >= ($1::date)::timestamp AT TIME ZONE $2 AND a.start_at < ($1::date + 1)::timestamp AT TIME ZONE $2 AND a.status NOT IN ('cancelado','reagendado')
      ORDER BY pf.name NULLS LAST, rm.name, a.start_at LIMIT 1500`, [b.dia, ctx.timezone]);
  const { rows: leitos } = await db.query(
    `SELECT bd.code AS leito, bd.unit AS unidade, a.patient_id, pr.name AS servico, pf.name AS medico
       FROM bed_reservations br JOIN beds bd ON bd.id = br.bed_id JOIN appointments a ON a.id = br.appointment_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id WHERE br.status = 'ocupado' ORDER BY bd.unit, bd.code LIMIT 500`);
  const ids = [...new Set([...ag, ...leitos].map((x: any) => x.patient_id as string))];
  const { rows: pacs } = await db.query(
    `SELECT p.id, p.name, d.social_name, p.birth_date, p.medical_record, p.phone_whatsapp, d.phone2, d.emergency_name, d.emergency_phone, p.no_known_allergies,
            (SELECT string_agg(al.substance || ' (' || al.severity || ')', ', ' ORDER BY al.substance) FROM patient_allergies al WHERE al.patient_id = p.id AND al.status = 'ativa') AS alergias
       FROM patients p JOIN patients_data d ON d.id = p.id WHERE p.id = ANY($1::uuid[])`, [ids]);
  const avisos = await alertasDe(db, ids);
  const { rows: ramais } = await db.query(`SELECT sector, name, extension FROM phone_directory WHERE active ORDER BY sector, name LIMIT 400`);
  const { rows: [r] } = await db.query(`INSERT INTO contingency_packages (tenant_id, day, patients, created_by) VALUES ($1,$2,$3,$4) RETURNING id, created_at`, [ctx.tenantId, b.dia, ids.length, ctx.actorName]);
  await audit(db, ctx, { entity: 'contingency_package', entityId: r.id, action: 'pacote_gerado', diff: { dia: b.dia, pacientes: ids.length } });
  return pagina({ hospital: ctx.tenantName, tz: ctx.timezone, dia: b.dia, por: ctx.actorName, em: r.created_at, ag, leitos, pacs: new Map(pacs.map((p: any) => [p.id, p])), avisos, ramais, fichas: b.fichas });
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const FIN: Record<string, string> = { pendente_autorizacao: 'aguardando autorização', negado: 'guia negada', particular_pendente: 'a receber' };
function pagina(x: { hospital: string; tz: string; dia: string; por: string; em: Date; ag: any[]; leitos: any[]; pacs: Map<string, any>; avisos: Awaited<ReturnType<typeof alertasDe>>; ramais: any[]; fichas: number }) {
  const idade = (n: string | null) => { if (!n) return ''; const a = Number(x.dia.slice(0, 4)) - Number(n.slice(0, 4)) - (x.dia.slice(5) < n.slice(5, 10) ? 1 : 0); return `${br(n.slice(0, 10))} (${a} anos)`; };
  const paciente = (id: string) => { const p = x.pacs.get(id) ?? {}; return `<b>${esc(p.social_name || p.name)}</b>${p.social_name ? ` <span class="m">(${esc(p.name)})</span>` : ''}<br><span class="m">${esc(p.medical_record ?? '')} · ${esc(idade(p.birth_date))}</span>`; };
  const contato = (id: string) => { const p = x.pacs.get(id) ?? {}; return [p.phone_whatsapp, p.phone2, p.emergency_phone && `emergência: ${p.emergency_name ?? ''} ${p.emergency_phone}`].filter(Boolean).map(esc).join('<br>') || '—'; };
  const alergia = (id: string) => { const p = x.pacs.get(id) ?? {}; const a = (x.avisos[id] ?? []).map((v) => `<div>⚑ ${esc(v.nome)}${v.nota ? `: ${esc(v.nota)}` : ''}</div>`).join('');
    return `${p.alergias ? `<b class="al">ALERGIA: ${esc(p.alergias)}</b>` : p.no_known_allergies ? 'nega alergias' : '<span class="m">alergias não informadas: pergunte</span>'}${a}`; };
  const grupos = new Map<string, any[]>();
  for (const a of x.ag) { const k = a.medico ?? `Sem profissional · ${a.sala}`; (grupos.get(k) ?? grupos.set(k, []).get(k)!).push(a); }
  const agenda = [...grupos].map(([k, l]) => `<section class="folha"><h2>${esc(k)}</h2><p class="m">${esc([...new Set(l.map((a) => a.sala))].join(', '))} · ${l.length} paciente(s)</p>
<table><thead><tr><th>Hora</th><th>Paciente</th><th>Contato</th><th>Serviço</th><th>Alergias e alertas</th><th>Chegou</th><th>Atendido às</th><th>Faltou</th></tr></thead><tbody>${l.map((a) =>
    `<tr><td><b>${esc(a.hora)}</b></td><td>${paciente(a.patient_id)}</td><td>${contato(a.patient_id)}</td><td>${esc(a.servico)}<br><span class="m">${esc(a.convenio)}${FIN[a.fin] ? ` · ${FIN[a.fin]}` : ''}${a.status === 'confirmado' ? ' · confirmado' : ''}</span>${
      a.notes ? `<br><span class="m">${esc(a.notes)}</span>` : ''}</td><td>${alergia(a.patient_id)}</td><td class="q">☐</td><td class="q">__:__</td><td class="q">☐</td></tr>`).join('')}</tbody></table></section>`).join('');
  const linhas = (n: number) => '<div class="l"></div>'.repeat(n);
  const ficha = `<section class="folha ficha"><h2>Ficha de atendimento (sem sistema)</h2><p class="m">${esc(x.hospital)}</p>
<p>Paciente: <span class="c g"></span> Nascimento: <span class="c"></span></p><p>CPF ou prontuário: <span class="c"></span> Telefone: <span class="c"></span> Convênio: <span class="c"></span></p>
<p>Data: <span class="c p"></span> Chegada: <span class="c p"></span> Início: <span class="c p"></span> Fim: <span class="c p"></span></p>
<p><b>Alergias:</b> ☐ nega ☐ sim, quais: <span class="c g"></span></p><p>PA: <span class="c p"></span> FC: <span class="c p"></span> Temp.: <span class="c p"></span> SpO₂: <span class="c p"></span> Peso: <span class="c p"></span> Dor (0-10): <span class="c p"></span></p>
<h3>Queixa e história</h3>${linhas(7)}<h3>Exame e avaliação</h3>${linhas(7)}<h3>Conduta, medicamentos dados (dose, via e hora) e orientações</h3>${linhas(9)}
<p class="ass">Nome, conselho e assinatura: <span class="c g"></span></p><p class="m">☐ Lançado no sistema em __/__ por ______________ ☐ Folha digitalizada na ficha do paciente</p></section>`;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Pacote de contingência ${br(x.dia)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:13px;color:#111;background:#fff;margin:0;padding:16px;line-height:1.35}h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:0 0 4px}h3{font-size:13px;margin:12px 0 2px}
.m{color:#555;font-size:12px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #888;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eee}tr{break-inside:avoid}thead{display:table-header-group}.q{text-align:center;white-space:nowrap;font-size:15px}
.al{color:#a10000}.folha{margin:0 0 24px}.aviso{border:2px solid #a10000;padding:8px 12px;margin:12px 0}.l{border-bottom:1px solid #999;height:24px}.c{display:inline-block;border-bottom:1px solid #555;min-width:150px}.c.g{min-width:290px}.c.p{min-width:60px}.ass{margin-top:28px}
@page{size:A4 landscape;margin:10mm}@page ficha{size:A4 portrait;margin:12mm}
@media print{.ficha{page:ficha}.folha:last-child{break-after:auto}body{padding:0}.folha{break-after:page}.naoimprime{display:none}}</style></head><body>
<section class="folha"><h1>Pacote de contingência · ${br(x.dia)}</h1><p>${esc(x.hospital)} · gerado em ${esc(new Date(x.em).toLocaleString('pt-BR', { timeZone: x.tz, dateStyle: 'short', timeStyle: 'short' }))} por ${esc(x.por)}</p>
<div class="aviso"><b>Contém dados de pacientes.</b> Guarde em lugar fechado e destrua depois do uso. Mudanças na agenda depois desta hora não aparecem aqui.</div>
<h2>Sem sistema, faça assim</h2><ol><li>Use esta agenda: marque quem chegou, a hora do atendimento e quem faltou.</li><li>Confirme a identidade (nome e nascimento) e as alergias com o próprio paciente.</li><li>Escreva o atendimento na ficha em branco, uma por paciente, com nome, conselho e assinatura.</li>
<li>Paciente sem agendamento: preencha a ficha e anote na lista do fim do pacote.</li><li>Quando o sistema voltar: Contingência → Lançar o que foi feito no papel. Depois, digitalize as folhas na ficha de cada paciente.</li></ol>
<p>${x.ag.length} agendamento(s) · ${x.leitos.length} internado(s) · ${x.ramais.length} ${x.ramais.length === 1 ? 'ramal' : 'ramais'} · ${x.fichas} ficha(s) em branco</p><p class="naoimprime m">Para imprimir: Ctrl+P. Para guardar: este arquivo abre sem internet.</p></section>
${agenda || '<section class="folha"><h2>Agenda</h2><p>Nenhum agendamento neste dia.</p></section>'}
${x.leitos.length ? `<section class="folha"><h2>Internados na hora em que o pacote foi gerado</h2><table><thead><tr><th>Leito</th><th>Paciente</th><th>Contato</th><th>Motivo e médico</th><th>Alergias e alertas</th></tr></thead><tbody>${x.leitos.map((l) =>
    `<tr><td><b>${esc(l.leito)}</b><br><span class="m">${esc(l.unidade ?? '')}</span></td><td>${paciente(l.patient_id)}</td><td>${contato(l.patient_id)}</td><td>${esc(l.servico)}<br><span class="m">${esc(l.medico ?? '')}</span></td><td>${alergia(l.patient_id)}</td></tr>`).join('')}</tbody></table></section>` : ''}
${x.ramais.length ? `<section class="folha"><h2>Ramais</h2><table><thead><tr><th>Setor</th><th>Nome</th><th>Ramal</th></tr></thead><tbody>${x.ramais.map((r) => `<tr><td>${esc(r.sector)}</td><td>${esc(r.name)}</td><td><b>${esc(r.extension)}</b></td></tr>`).join('')}</tbody></table></section>` : ''}
${ficha.repeat(x.fichas)}
<section class="folha"><h2>Atendidos sem agendamento</h2><table><thead><tr><th>Hora</th><th>Nome completo</th><th>Nascimento</th><th>Telefone</th><th>O que foi feito</th><th>Quem atendeu</th></tr></thead><tbody>${'<tr><td>&nbsp;<br>&nbsp;</td><td></td><td></td><td></td><td></td><td></td></tr>'.repeat(12)}</tbody></table></section></body></html>`;
}

export async function ver(db: Db, ctx: Ctx, d?: string) {
  const hoje = diaIso(new Date(), ctx.timezone), alvo = d ?? hoje;
  dentro(ctx, alvo, true);
  const { rows: pk } = await db.query(`SELECT day, patients, created_by, created_at FROM contingency_packages WHERE day >= $1 ORDER BY day, created_at DESC LIMIT 60`, [hoje]);
  const { rows: ag } = await db.query(
    `SELECT a.id, a.protocol, to_char(a.start_at AT TIME ZONE $2, 'HH24:MI') AS hora, a.status::text AS status, p.id AS pid, p.name, p.medical_record, pr.name AS servico, pf.name AS medico
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN professionals pf ON pf.id = a.professional_id
      WHERE a.start_at >= ($1::date)::timestamp AT TIME ZONE $2 AND a.start_at < ($1::date + 1)::timestamp AT TIME ZONE $2 AND a.start_at <= now()
        AND a.status IN ('agendado','confirmado','em_atendimento') ORDER BY pf.name NULLS LAST, a.start_at LIMIT 500`, [alvo, ctx.timezone]);
  const { rows: la } = await db.query(
    `SELECT e.*, to_char(e.at_time, 'HH24:MI') AS hora, p.name, p.medical_record, p.id AS pid FROM contingency_entries e LEFT JOIN appointments a ON a.id = e.appointment_id LEFT JOIN patients p ON p.id = a.patient_id
      WHERE e.day = $1 OR (e.outcome = 'sem_agendamento' AND e.resolved_at IS NULL) ORDER BY e.created_at DESC LIMIT 500`, [alvo]);
  const vistos = new Set<string>(), item = (e: any) => ({ id: e.id as string, dia: e.day as string, resultado: e.outcome as string, hora: e.hora as string | null, obs: e.note as string | null, por: e.created_by as string, em: e.created_at as Date,
    paciente: { id: e.pid as string | null, nome: (e.name ?? e.patient_name) as string, prontuario: (e.medical_record ?? null) as string | null }, resolvido: e.resolved_at ? { em: e.resolved_at as Date, por: e.resolved_by as string, como: e.resolution as string } : null });
  return { dia: alvo, hoje, primeiro_dia: mais(hoje, -DIAS_TRAS), ultimo_dia: mais(hoje, DIAS_FRENTE),
    pacotes: pk.filter((r: any) => !vistos.has(r.day) && vistos.add(r.day)).map((r: any) => ({ dia: r.day as string, pacientes: r.patients as number, por: r.created_by as string, em: r.created_at as Date })),
    a_lancar: ag.map((a: any) => ({ id: a.id as string, protocolo: a.protocol as string, hora: a.hora as string, situacao: a.status as string, servico: a.servico as string, medico: a.medico as string | null, paciente: { id: a.pid as string, nome: a.name as string, prontuario: a.medical_record as string } })),
    lancados: la.filter((e: any) => e.appointment_id).map(item), sem_agendamento: la.filter((e: any) => !e.appointment_id).map(item) };
}

export async function lancar(db: Db, ctx: Ctx, b: z.infer<typeof lancarSchema>) {
  dentro(ctx, b.dia, true);
  const { rows } = await db.query(`SELECT id, status::text AS status, start_at > now() AS futuro, (start_at AT TIME ZONE $2)::date::text AS dia FROM appointments WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [b.itens.map((x) => x.id), ctx.timezone]);
  const de = new Map(rows.map((r: any) => [r.id as string, r])), itens: { id: string; ok: boolean; aviso?: string | null; erro?: { codigo: string; mensagem: string } }[] = [];
  for (const x of b.itens) {
    await db.query('SAVEPOINT item_papel');
    try {
      const a = de.get(x.id);
      if (!a) throw notFound('Agendamento');
      if (a.dia !== b.dia) throw new AppError(422, 'OUTRO_DIA', 'O agendamento é de outro dia');
      if (a.futuro) throw new AppError(422, 'AINDA_NAO_CHEGOU', 'O horário ainda não chegou');
      const motivo = `Lançado do papel (contingência)${x.obs ? `: ${x.obs}` : ''}`.slice(0, 300);
      const r: any = await changeStatus(db, ctx, x.id, { status: x.resultado, motivo });
      await db.query(`INSERT INTO contingency_entries (tenant_id, day, appointment_id, outcome, at_time, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [ctx.tenantId, b.dia, x.id, x.resultado, x.hora ?? null, x.obs ?? null, ctx.actorName]);
      await db.query('RELEASE SAVEPOINT item_papel');
      itens.push({ id: x.id, ok: true, aviso: r?.taxa?.mensagem ?? null });
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      await db.query('ROLLBACK TO SAVEPOINT item_papel');
      itens.push({ id: x.id, ok: false, erro: { codigo: e.code, mensagem: e.message } });
    }
  }
  const feitos = itens.filter((i) => i.ok).length;
  if (feitos) await audit(db, ctx, { entity: 'contingency', entityId: b.dia, action: 'lancamento_do_papel', diff: { feitos, falhas: itens.length - feitos } });
  return { feitos, falhas: itens.length - feitos, itens };
}

export async function anotarSemAgendamento(db: Db, ctx: Ctx, b: z.infer<typeof semAgendamentoSchema>) {
  dentro(ctx, b.dia, true);
  const { rows: [r] } = await db.query(`INSERT INTO contingency_entries (tenant_id, day, outcome, at_time, patient_name, note, created_by) VALUES ($1,$2,'sem_agendamento',$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.dia, b.hora ?? null, b.paciente, b.obs, ctx.actorName]);
  await audit(db, ctx, { entity: 'contingency_entry', entityId: r.id, action: 'sem_agendamento' });
  return { id: r.id as string };
}
export async function resolver(db: Db, ctx: Ctx, id: string, b: z.infer<typeof resolverSchema>) {
  const { rows: [e] } = await db.query(`SELECT outcome, resolved_at FROM contingency_entries WHERE id = $1 FOR UPDATE`, [id]);
  if (!e || e.outcome !== 'sem_agendamento') throw notFound('Anotação');
  if (e.resolved_at) throw new AppError(409, 'JA_RESOLVIDA', 'Esta anotação já foi resolvida');
  await db.query(`UPDATE contingency_entries SET resolved_at = now(), resolved_by = $2, resolution = $3 WHERE id = $1`, [id, ctx.actorName, b.como]);
  await audit(db, ctx, { entity: 'contingency_entry', entityId: id, action: 'resolvido', reason: b.como });
  return { ok: true };
}
