/**
 * Recepção, leva ADR-546 a 556 (migration 246).
 *  - Totem de autoatendimento (ADR-546): o totem abre /totem/<token> sem login; o paciente digita CPF (ou lê o QR do
 *    cartão, que traz o prontuário) e a data de nascimento e recebe a senha do agendamento de hoje (de 2 h antes até o
 *    fim previsto). Dois identificadores; erro genérico (não diz se o paciente existe); 8 erros em 10 min travam o totem.
 *  - Ficha de atendimento impressa (ADR-547) e cartão do paciente com QR (ADR-548): páginas HTML para imprimir.
 *  - Varredura de duplicados (ADR-549): pares parecidos de toda a base (CNS, nome e nascimento, telefone); o admin unifica
 *    (ADR-534) ou marca "não é duplicado".
 *  - Carteirinhas a vencer (ADR-551) e aniversariantes (ADR-555): listas com a mensagem pronta para o WhatsApp; o envio
 *    manual fica registrado (patient_messages). Respeitam a recusa da LGPD (whatsapp_nao_essencial, campanhas).
 *  - Preferências de contato (ADR-552): canal, melhor horário e "não quero lembretes" (o gatilho do outbox descarta).
 *  - Comunicações (ADR-553) e termos (ADR-554) na ficha; qualidade do cadastro por atendente (ADR-556).
 */
import { createHash, randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { maskCpf, maskPhone } from '../lib/format.js';
import { audit } from './audit.js';
import { gerarSenha, ver as verSenha, CHEGADA } from './chamada.js';
import { diaIso } from './atestados.js';
import { getAppointment } from './appointments.js';
import { getPatient, nomesParecidos } from './patientAdmin.js';
import { ficha } from './fichaPaciente.js';
import { idsUnificados } from './pacienteExtra.js';
import { FINALIDADES, semConsentimento } from './lgpd.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const dataBR = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
const cpfFmt = (c: string | null | undefined) => (c && /^\d{11}$/.test(c) ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : c ?? '—');
const idade = (nasc: string | null, hoje: string) => {
  if (!nasc) return null;
  let n = Number(hoje.slice(0, 4)) - Number(nasc.slice(0, 4));
  if (hoje.slice(5) < nasc.slice(5, 10)) n--;
  return n;
};

// ------------------------------------------------------------------ totem de autoatendimento (ADR-546)
export const totemSchema = z.object({ nome: z.string().trim().min(2).max(80) }).strict();
const totemView = (k: any) => ({ id: k.id as string, nome: k.name as string, ativo: !k.revoked_at, usos: k.uses as number, pesquisa: k.survey as boolean,
  ultimo_uso: k.last_used_at as Date | null, criado: { em: k.created_at as Date, por: k.created_by as string },
  revogado: k.revoked_at ? { em: k.revoked_at as Date, por: k.revoked_by as string } : null });
export async function totens(db: Db) {
  const { rows } = await db.query(`SELECT * FROM checkin_kiosks ORDER BY revoked_at IS NOT NULL, created_at DESC LIMIT 100`);
  return { totens: rows.map(totemView) };
}
export async function criarTotem(db: Db, ctx: Ctx, b: z.infer<typeof totemSchema>, base: string) {
  const token = randomBytes(24).toString('base64url');
  const { rows: [k] } = await db.query(
    `INSERT INTO checkin_kiosks (tenant_id, name, token_hash, created_by) VALUES ($1,$2,$3,$4) RETURNING *`, [ctx.tenantId, b.nome, sha(token), ator(ctx)]);
  await audit(db, ctx, { entity: 'checkin_kiosk', entityId: k.id, action: 'criacao', diff: { nome: b.nome } });
  return { ...totemView(k), url: `${base}/totem/${token}`, aviso: 'O link só aparece agora: abra no navegador do totem (tela cheia) e guarde-o.' };
}
export async function revogarTotem(db: Db, ctx: Ctx, id: string) {
  const { rows: [k] } = await db.query(
    `UPDATE checkin_kiosks SET revoked_at = now(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING *`, [id, ator(ctx)]);
  if (!k) throw notFound('Totem ativo');
  await audit(db, ctx, { entity: 'checkin_kiosk', entityId: id, action: 'revogacao' });
  return totemView(k);
}
/** Do token do link ao totem (página pública). */
export async function localizarTotem(db: Db, token: string) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const { rows: [r] } = await db.query(`SELECT * FROM checkin_kiosk_lookup($1)`, [sha(token)]);
  return (r ?? null) as { kiosk_id: string; tenant_id: string } | null;
}
export async function infoTotem(db: Db, kioskId: string) {
  const { rows: [k] } = await db.query(`SELECT k.name, k.survey, t.name AS hospital FROM checkin_kiosks k JOIN tenants t ON t.id = k.tenant_id WHERE k.id = $1`, [kioskId]);
  return { totem: k.name as string, hospital: k.hospital as string, pesquisa: k.survey as boolean };
}

/** Erros por totem (memória do processo): 8 em 10 minutos travam o totem por 10 minutos. */
const ERROS = new Map<string, number[]>();
export const TOTEM_ERROS = { MAX: 8, JANELA_MS: 10 * 60_000 };
const errosRecentes = (id: string) => (ERROS.get(id) ?? []).filter((t) => Date.now() - t < TOTEM_ERROS.JANELA_MS);
export const totemTravado = (id: string) => errosRecentes(id).length >= TOTEM_ERROS.MAX;
const anotarErro = (id: string) => ERROS.set(id, [...errosRecentes(id), Date.now()]);
export const zerarErrosTotem = () => ERROS.clear();

export const checkinTotemSchema = z.object({
  documento: z.string().trim().min(3, 'Digite o CPF ou leia o cartão').max(30),
  nascimento: dia,
});
export type ResultadoTotem =
  | { ok: true; senha: string; sala: string; hora: string; nome: string; prioridade: boolean; ja_tinha: boolean }
  | { ok: false; codigo: 'NAO_ENCONTRADO' | 'CEDO' | 'TRAVADO'; mensagem: string };

export async function checkinTotem(db: Db, kioskId: string, b: z.infer<typeof checkinTotemSchema>): Promise<ResultadoTotem> {
  if (totemTravado(kioskId)) return { ok: false, codigo: 'TRAVADO', mensagem: 'Muitas tentativas. Procure a recepção.' };
  const { rows: [k] } = await db.query(
    `SELECT k.id, k.name, t.id AS tenant_id, t.name AS hospital, t.timezone, t.settings, t.licenses FROM checkin_kiosks k JOIN tenants t ON t.id = k.tenant_id WHERE k.id = $1`, [kioskId]);
  const ctx = { tenantId: k.tenant_id, tenantName: k.hospital, timezone: k.timezone, actorType: 'api_key', actorId: k.id, actorName: `Totem ${k.name}`,
    role: 'paciente', origin: 'sistema', isBot: true, settings: k.settings ?? {}, licenses: k.licenses ?? {}, requestId: randomBytes(8).toString('hex'), ip: '' } as unknown as Ctx;
  const doc = b.documento.trim(), digitos = doc.replace(/\D/g, '');
  const { rows: pacs } = await db.query(
    `SELECT p.id, p.name, p.birth_date::text AS nasc FROM patients p JOIN patients_data pd ON pd.id = p.id
      WHERE pd.merged_into IS NULL AND (($1 <> '' AND p.cpf_hash = private.pii_hash($1)) OR upper(p.medical_record) = upper($2)
        OR pd.foreign_doc_number = upper(regexp_replace($2, '\s', '', 'g')))`,
    [digitos.length === 11 ? digitos : '', doc]);
  const p = pacs.find((x: any) => x.nasc === b.nascimento);
  const naoAchou = (): ResultadoTotem => { anotarErro(kioskId); return { ok: false, codigo: 'NAO_ENCONTRADO', mensagem: 'Não encontramos atendimento para hoje com esses dados. Confira e tente de novo, ou procure a recepção.' }; };
  if (!p) return naoAchou();
  const hoje = diaIso(new Date(), ctx.timezone);
  const { rows: ags } = await db.query(
    `SELECT a.id, a.protocol, a.status, a.start_at, a.end_at, a.room_id, a.patient_id, p.birth_date, q.code AS senha, r.name AS sala
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN rooms r ON r.id = a.room_id
       LEFT JOIN queue_tickets q ON q.appointment_id = a.id AND q.status <> 'cancelado'
      WHERE a.patient_id = $1 AND a.status IN ('agendado','confirmado') AND (a.start_at AT TIME ZONE $2)::date = $3::date AND a.end_at > now()
      ORDER BY a.start_at`, [p.id, ctx.timezone, hoje]);
  if (!ags.length) return naoAchou();
  const hora = (d: Date) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: ctx.timezone, hour: '2-digit', minute: '2-digit' });
  const nome = String(p.name).split(/\s+/)[0];
  const ja = ags.find((a: any) => a.senha);
  if (ja) return { ok: true, senha: ja.senha, sala: ja.sala, hora: hora(ja.start_at), nome, prioridade: ja.senha.startsWith('P'), ja_tinha: true };
  const a = ags.find((x: any) => Date.now() >= new Date(x.start_at).getTime() - CHEGADA.ANTES_MIN * 60_000);
  if (!a) return { ok: false, codigo: 'CEDO', mensagem: `${nome}, seu horário é às ${hora(ags[0].start_at)}. O totem libera a senha ${CHEGADA.ANTES_MIN / 60} h antes: aguarde ou procure a recepção.` };
  await db.query(`SELECT 1 FROM appointments WHERE id = $1 FOR UPDATE`, [a.id]);
  const s = await verSenha(db, await gerarSenha(db, ctx, a, hoje, null, 'totem'));
  await db.query(`UPDATE checkin_kiosks SET uses = uses + 1, last_used_at = now() WHERE id = $1`, [kioskId]);
  return { ok: true, senha: s.senha, sala: s.sala.nome, hora: hora(a.start_at), nome, prioridade: s.prioridade > 0, ja_tinha: false };
}

// ------------------------------------------------------------------ código 39 em SVG (FAA e cartão)
const C39: Record<string, string> = { 0: 'nnnwwnwnn', 1: 'wnnwnnnnw', 2: 'nnwwnnnnw', 3: 'wnwwnnnnn', 4: 'nnnwwnnnw', 5: 'wnnwwnnnn', 6: 'nnwwwnnnn', 7: 'nnnwnnwnw', 8: 'wnnwnnwnn', 9: 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn',
  K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn',
  U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn' };
export function codigo39(txt: string, alto = 40) {
  const t = `*${txt.toUpperCase().replace(/[^0-9A-Z. -]/g, '')}*`;
  let x = 0, barras = '';
  for (const ch of t) {
    [...C39[ch]].forEach((w, i) => { const l = w === 'w' ? 3 : 1; if (i % 2 === 0) barras += `<rect x="${x}" y="0" width="${l}" height="${alto}"/>`; x += l; });
    x += 1;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x} ${alto}" width="${x * 1.2}" height="${alto}" role="img" aria-label="${esc(txt)}">${barras}</svg>`;
}

const PAGINA = (titulo: string, css: string, corpo: string) => `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title>
<meta name="robots" content="noindex"><style>body{font-family:Arial,Helvetica,sans-serif;color:#000;margin:16px}.dica{font-size:12px;color:#444;margin:0 0 10px}
@media print{.dica{display:none}body{margin:0}}${css}</style></head><body>${corpo}</body></html>`;

// ------------------------------------------------------------------ ficha de atendimento impressa (ADR-547)
const SEXO: Record<string, string> = { F: 'Feminino', M: 'Masculino', I: 'Intersexo', N: 'Não informado' };
export async function paginaFaa(db: Db, ctx: Ctx, appointmentId: string) {
  const a = await getAppointment(db, ctx, appointmentId);
  const pid = a._internal.patient_id;
  const [p, f, { rows: [q] }] = await Promise.all([getPatient(db, pid), ficha(db, ctx, pid),
    db.query(`SELECT code FROM queue_tickets WHERE appointment_id = $1 AND status <> 'cancelado'`, [appointmentId])]);
  const hoje = diaIso(new Date(), ctx.timezone), anos = idade(p.data_nascimento, hoje);
  const al = f.alergias.ativas.map((x: any) => x.substancia);
  const fin = a.financeiro;
  const end = [p.logradouro && `${p.logradouro}, ${p.numero ?? 's/n'}${p.complemento ? ` ${p.complemento}` : ''}`, p.bairro, p.cidade && `${p.cidade}/${p.uf ?? ''}`, p.cep && `CEP ${p.cep}`].filter(Boolean).join(' · ');
  const linha = (rot: string, v: unknown) => `<div class="c"><small>${esc(rot)}</small><b>${esc(v ?? '—') || '—'}</b></div>`;
  const css = `h1{font-size:17px;margin:0}header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px}
    .g{display:grid;grid-template-columns:repeat(4,1fr);gap:4px 10px;margin-bottom:8px}.c small{display:block;font-size:10px;color:#333;text-transform:uppercase}.c b{font-size:13px}
    .c2{grid-column:span 2}.c4{grid-column:span 4}h2{font-size:12px;text-transform:uppercase;background:#eee;padding:3px 6px;margin:10px 0 6px}
    .al{border:2px solid #000;padding:4px 8px;font-weight:bold;margin:6px 0}.campo{border:1px solid #000;min-height:70px;margin-bottom:6px;padding:4px;font-size:11px}
    .ass{display:flex;gap:30px;margin-top:28px}.ass div{flex:1;border-top:1px solid #000;text-align:center;font-size:11px;padding-top:3px}
    .senha{font-size:22px;font-weight:bold;text-align:right}`;
  const corpo = `<p class="dica">Ficha de atendimento: imprima com Ctrl+P (A4) e entregue ao profissional.</p>
<header><div><h1>${esc(ctx.tenantName)}</h1><div>Ficha de atendimento · ${esc(a.dia_semana)}, ${esc(a.inicio_local)}</div></div>
<div>${codigo39(a.protocolo, 34)}<div style="font-size:11px;text-align:center">${esc(a.protocolo)}</div>${q ? `<div class="senha">Senha ${esc(q.code)}</div>` : ''}</div></header>
<h2>Paciente</h2><div class="g">${linha('Nome', p.nome)}${linha('Nome social', p.nome_social)}${linha('Prontuário', p.prontuario)}${linha('Nascimento', `${dataBR(p.data_nascimento)}${anos != null ? ` (${anos} anos)` : ''}`)}
${linha('Sexo', SEXO[p.sexo as string] ?? p.sexo)}${linha('CPF', cpfFmt(p.cpf))}${linha('CNS', p.cns)}${linha('Telefone', maskPhone(p.telefone))}
<div class="c c2"><small>Nome da mãe</small><b>${esc(p.nome_mae ?? '—')}</b></div><div class="c c2"><small>Endereço</small><b>${esc(end || '—')}</b></div></div>
${al.length ? `<div class="al">ALERGIA: ${esc(al.join(', ').toUpperCase())}</div>` : f.alergias.nega_alergias ? '<div>Nega alergias.</div>' : '<div class="al">Alergias não verificadas: pergunte ao paciente.</div>'}
${f.alertas_paciente.length ? `<div><b>Alertas:</b> ${f.alertas_paciente.map((x: any) => esc(x.nome + (x.nota ? ` (${x.nota})` : ''))).join(' · ')}</div>` : ''}
<h2>Atendimento</h2><div class="g">${linha('Procedimento', a.procedimento.nome)}${linha('Especialidade', a.especialidade)}${linha('Profissional', a.profissional?.nome)}${linha('Sala', a.local.sala)}
${linha('Convênio', fin?.convenio ?? 'Particular')}${linha('Plano', fin?.plano)}${linha('Carteirinha', p.carteirinha)}${linha('Validade', dataBR(p.carteirinha_validade))}
${linha('Guia', fin?.guia)}${linha('Autorização', fin?.autorizacao)}${a.encaixe_motivo ? `<div class="c c2"><small>Encaixe</small><b>${esc(a.encaixe_motivo)}</b></div>` : ''}</div>
<h2>Registro do atendimento</h2>
<div class="campo">Queixa principal e história</div><div class="campo">Exame físico</div><div class="campo" style="min-height:40px">Hipótese diagnóstica / CID</div><div class="campo">Conduta</div>
<div class="ass"><div>Assinatura e carimbo do profissional</div><div>Assinatura do paciente ou responsável</div></div>`;
  await audit(db, ctx, { entity: 'appointment', entityId: appointmentId, action: 'faa_impressa' });
  return PAGINA(`Ficha de atendimento · ${a.protocolo}`, css, corpo);
}

// ------------------------------------------------------------------ cartão do paciente (ADR-548)
/** O QR traz só o prontuário: o leitor da recepção ou do totem digita no campo de busca. */
export const qrCartao = (prontuario: string) => QRCode.toString(prontuario, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
export async function paginaCartao(db: Db, ctx: Ctx, pacId: string) {
  const p = await getPatient(db, pacId);
  if (!p.prontuario) throw new AppError(422, 'SEM_PRONTUARIO', 'O paciente ainda não tem prontuário');
  const qr = await qrCartao(p.prontuario);
  const css = `.cartoes{display:flex;gap:6mm;flex-wrap:wrap}.cartao{width:85.6mm;height:54mm;border:1px solid #888;border-radius:3mm;padding:3mm 4mm;box-sizing:border-box;display:flex;gap:3mm;overflow:hidden}
    .cartao .qr svg{width:30mm;height:30mm;display:block}.cartao h1{font-size:11px;margin:0 0 2mm;text-transform:uppercase}.cartao .n{font-size:13px;font-weight:bold;line-height:1.15}
    .cartao small{display:block;font-size:10px;margin-top:1mm}.verso{flex-direction:column;justify-content:center;font-size:10px;line-height:1.35}
    @media print{.cartao{border-color:#bbb}}`;
  const corpo = `<p class="dica">Cartão do paciente (85,6 × 54 mm): imprima com Ctrl+P em papel cartão ou cartão PVC. Frente e verso.</p>
<div class="cartoes"><div class="cartao"><div class="qr">${qr}</div><div><h1>${esc(ctx.tenantName)}</h1><div class="n">${esc(p.nome_social || p.nome)}</div>
<small>Prontuário <b>${esc(p.prontuario)}</b></small><small>Nascimento ${esc(dataBR(p.data_nascimento))}</small>${p.convenio ? `<small>${esc(p.convenio)}${p.plano ? ` · ${esc(p.plano)}` : ''}</small>` : ''}</div></div>
<div class="cartao verso"><b>Cartão do paciente</b><div>Apresente este cartão na recepção ou leia o QR no totem de autoatendimento, com a sua data de nascimento.</div>
<div>Leve também um documento com foto e a carteirinha do convênio.</div><div>Perdeu? Peça a segunda via na recepção.</div></div></div>`;
  await audit(db, ctx, { entity: 'patient', entityId: pacId, action: 'cartao_impresso' });
  return PAGINA(`Cartão · ${p.nome}`, css, corpo);
}

// ------------------------------------------------------------------ varredura de duplicados (ADR-549)
type ParP = { id: string; nome: string; cpf: string | null; nascimento: string | null; prontuario: string | null; telefone: string | null; criado: Date; agendamentos: number };
export const varreduraSchema = z.object({ busca: z.string().trim().max(80).optional() });
export async function varreduraDuplicados(db: Db, q: z.infer<typeof varreduraSchema> = {}) {
  const base = `SELECT p.id, p.name AS nome, p.cpf, p.birth_date::text AS nascimento, p.medical_record AS prontuario, p.phone_whatsapp AS telefone, p.created_at AS criado,
      p.cns, p.phone_hash, (SELECT count(*) FROM appointments a WHERE a.patient_id = p.id)::int AS agendamentos
    FROM patients p JOIN patients_data pd ON pd.id = p.id WHERE pd.merged_into IS NULL`;
  const { rows: cand } = await db.query(`
    WITH b AS (${base}),
    pares AS (
      SELECT x.id AS a, y.id AS b, 'cns' AS m FROM b x JOIN b y ON x.cns = y.cns AND x.id < y.id WHERE x.cns IS NOT NULL
      UNION ALL SELECT x.id, y.id, 'nascimento' FROM b x JOIN b y ON x.nascimento = y.nascimento AND x.id < y.id
        AND split_part(translate(lower(x.nome), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), ' ', 1)
          = split_part(translate(lower(y.nome), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), ' ', 1)
      UNION ALL SELECT x.id, y.id, 'telefone' FROM b x JOIN b y ON x.phone_hash = y.phone_hash AND x.id < y.id WHERE x.phone_hash IS NOT NULL)
    SELECT a, b, array_agg(DISTINCT m) AS motivos FROM pares
     WHERE NOT EXISTS (SELECT 1 FROM patient_duplicate_dismissals d WHERE d.patient_a = pares.a AND d.patient_b = pares.b)
       AND ($1 = '' OR EXISTS (SELECT 1 FROM b n WHERE n.id IN (pares.a, pares.b)
             AND translate(lower(n.nome), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') LIKE '%' || $1 || '%'))
     GROUP BY a, b LIMIT 5000`, [q.busca ? q.busca.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() : '']);
  if (!cand.length) return { pares: [], total: 0 };
  const ids = [...new Set(cand.flatMap((c: any) => [c.a, c.b]))];
  const { rows: ps } = await db.query(`${base} AND p.id = ANY($1::uuid[])`, [ids]);
  const m = new Map(ps.map((p: any) => [p.id, p]));
  const pub = (p: any): ParP => ({ id: p.id, nome: p.nome, cpf: maskCpf(p.cpf), nascimento: p.nascimento, prontuario: p.prontuario,
    telefone: maskPhone(p.telefone), criado: p.criado, agendamentos: p.agendamentos });
  const pares = cand.map((c: any) => {
    const x = m.get(c.a), y = m.get(c.b);
    if (!x || !y) return null;
    const parecido = nomesParecidos(x.nome, y.nome), mesmoNasc = !!x.nascimento && x.nascimento === y.nascimento;
    const motivos: string[] = [];
    if (c.motivos.includes('cns')) motivos.push('o mesmo CNS');
    if (mesmoNasc && parecido) motivos.push('nome parecido e o mesmo nascimento');
    if (c.motivos.includes('telefone') && (parecido || mesmoNasc)) motivos.push(parecido ? 'nome parecido e o mesmo telefone' : 'o mesmo telefone e o mesmo nascimento');
    if (!motivos.length) return null;
    const cpfsDiferentes = !!x.cpf && !!y.cpf && x.cpf !== y.cpf;
    const forca = cpfsDiferentes ? 'baixa' : motivos.length > 1 || motivos[0] === 'o mesmo CNS' ? 'alta' : 'media';
    // o sugerido para ficar: o com mais agendamentos (depois o mais antigo)
    const [fica, sai] = x.agendamentos > y.agendamentos || (x.agendamentos === y.agendamentos && x.criado <= y.criado) ? [x, y] : [y, x];
    return { a: pub(fica), b: pub(sai), motivos, forca, cpfs_diferentes: cpfsDiferentes };
  }).filter(Boolean) as any[];
  const ordem = { alta: 0, media: 1, baixa: 2 } as Record<string, number>;
  pares.sort((p, q) => ordem[p.forca] - ordem[q.forca] || p.a.nome.localeCompare(q.a.nome));
  return { pares: pares.slice(0, 200), total: pares.length };
}
export const dispensaSchema = z.object({ a: z.string().uuid(), b: z.string().uuid(), motivo: z.string().trim().min(5).max(300) }).strict();
export async function dispensarPar(db: Db, ctx: Ctx, b: z.infer<typeof dispensaSchema>) {
  if (b.a === b.b) throw new AppError(422, 'PAR_INVALIDO', 'Escolha dois cadastros diferentes');
  const [x, y] = [b.a, b.b].sort();
  const { rowCount } = await db.query(
    `INSERT INTO patient_duplicate_dismissals (tenant_id, patient_a, patient_b, reason, created_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
    [ctx.tenantId, x, y, b.motivo, ator(ctx)]);
  if (rowCount) await audit(db, ctx, { entity: 'patient', entityId: x, action: 'nao_e_duplicado', diff: { outro: y, motivo: b.motivo } });
  return { ok: true };
}

// ------------------------------------------------------------------ mensagens manuais (carteirinha, aniversário)
const wa = (tel: string | null, texto: string) => (tel ? `https://wa.me/${tel.replace(/\D/g, '')}?text=${encodeURIComponent(texto)}` : null);
export const mensagemSchema = z.object({ tipo: z.enum(['carteirinha', 'aniversario', 'atraso', 'kit', 'nao_chegou', 'modelo', 'outro']), texto: z.string().trim().min(2).max(1000) }).strict();
export async function registrarMensagem(db: Db, ctx: Ctx, pacId: string, b: z.infer<typeof mensagemSchema>) {
  const { rows: [m] } = await db.query(
    `INSERT INTO patient_messages (tenant_id, patient_id, kind, body, sent_by) VALUES ($1,$2,$3,$4,$5) RETURNING id, sent_at`,
    [ctx.tenantId, pacId, b.tipo, b.texto, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient', entityId: pacId, action: 'mensagem_manual', diff: { tipo: b.tipo } });
  return { id: m.id as string, em: m.sent_at as Date };
}

// ------------------------------------------------------------------ carteirinhas a vencer (ADR-551)
export const carteirinhasSchema = z.object({ dias: z.coerce.number().int().min(7).max(90).default(30) });
export async function carteirinhasAVencer(db: Db, ctx: Ctx, q: z.infer<typeof carteirinhasSchema>) {
  const { rows } = await db.query(`
    WITH prox AS (SELECT DISTINCT ON (a.patient_id) a.patient_id, a.start_at FROM appointments a
                   WHERE a.status IN ('agendado','confirmado') AND a.start_at > now() AND a.start_at < now() + make_interval(days => $1)
                   ORDER BY a.patient_id, a.start_at)
    SELECT p.id, p.name AS nome, p.medical_record AS prontuario, p.phone_whatsapp AS telefone, p.card_number, p.card_valid_until::text AS validade,
           i.name AS convenio, pl.name AS plano, prox.start_at AS proximo, (prox.start_at AT TIME ZONE $2)::date::text AS proximo_dia,
           (SELECT max(m.sent_at) FROM patient_messages m WHERE m.patient_id = p.id AND m.kind = 'carteirinha') AS avisado_em
      FROM prox JOIN patients p ON p.id = prox.patient_id JOIN insurers i ON i.id = p.insurer_id LEFT JOIN insurance_plans pl ON pl.id = p.plan_id
     WHERE p.card_valid_until IS NULL OR p.card_valid_until < (prox.start_at AT TIME ZONE $2)::date + 30
     ORDER BY prox.start_at LIMIT 300`, [q.dias, ctx.timezone]);
  const recusa = await semConsentimento(db, rows.map((r: any) => r.id), 'whatsapp_nao_essencial');
  const hoje = diaIso(new Date(), ctx.timezone);
  return { dias: q.dias, carteirinhas: rows.map((r: any) => {
    const situacao = !r.validade ? 'sem_validade' : r.validade < hoje ? 'vencida' : r.validade < r.proximo_dia ? 'vence_antes' : 'vence_em_breve';
    const texto = `Olá, ${String(r.nome).split(/\s+/)[0]}! Aqui é do ${ctx.tenantName}. ${situacao === 'vencida' ? 'A validade da sua carteirinha do convênio venceu' : situacao === 'sem_validade' ? 'Precisamos da validade da sua carteirinha do convênio' : 'A sua carteirinha do convênio vence em breve'}`
      + ` e você tem atendimento em ${dataBR(r.proximo_dia)}. Traga a carteirinha atualizada ou envie uma foto dela por aqui, por favor.`;
    return { id: r.id, nome: r.nome, prontuario: r.prontuario, telefone: maskPhone(r.telefone), convenio: r.convenio, plano: r.plano,
      carteirinha: r.card_number ? `…${String(r.card_number).slice(-4)}` : null, validade: r.validade, situacao, proximo: r.proximo,
      avisado_em: r.avisado_em, recusa_mensagens: recusa.has(r.id), mensagem: texto, whatsapp: recusa.has(r.id) ? null : wa(r.telefone, texto) };
  }) };
}

// ------------------------------------------------------------------ aniversariantes (ADR-555)
export const aniversarioSchema = z.object({ periodo: z.enum(['hoje', 'semana']).default('hoje') });
const bissexto = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export async function aniversariantes(db: Db, ctx: Ctx, q: z.infer<typeof aniversarioSchema>) {
  const hoje = diaIso(new Date(), ctx.timezone);
  const dias = Array.from({ length: q.periodo === 'hoje' ? 1 : 7 }, (_, i) => new Date(Date.parse(`${hoje}T12:00:00Z`) + i * 864e5).toISOString().slice(0, 10));
  const mmdd = dias.map((d) => d.slice(5));
  if (mmdd.includes('02-28') && !bissexto(Number(dias[mmdd.indexOf('02-28')].slice(0, 4)))) mmdd.push('02-29');   // 29/02 comemora em 28/02
  const { rows } = await db.query(`
    SELECT p.id, p.name AS nome, p.medical_record AS prontuario, p.phone_whatsapp AS telefone, p.birth_date::text AS nascimento,
           (SELECT max(m.sent_at) FROM patient_messages m WHERE m.patient_id = p.id AND m.kind = 'aniversario') AS enviado_em
      FROM patients p JOIN patients_data pd ON pd.id = p.id
     WHERE pd.merged_into IS NULL AND to_char(p.birth_date, 'MM-DD') = ANY($1::text[])
       AND NOT EXISTS (SELECT 1 FROM patient_deaths d WHERE d.patient_id = p.id)
       AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.start_at > now() - interval '2 years')
     ORDER BY to_char(p.birth_date, 'MM-DD'), p.name LIMIT 500`, [mmdd]);
  const ids = rows.map((r: any) => r.id);
  const [recusaCamp, recusaWa] = await Promise.all([semConsentimento(db, ids, 'campanhas'), semConsentimento(db, ids, 'whatsapp_nao_essencial')]);
  const ano = hoje.slice(0, 4);
  return { periodo: q.periodo, aniversariantes: rows.filter((r: any) => !recusaCamp.has(r.id)).map((r: any) => {
    const texto = `Feliz aniversário, ${String(r.nome).split(/\s+/)[0]}! 🎉 A equipe do ${ctx.tenantName} deseja muita saúde e alegria no seu novo ano.`;
    const recusa = recusaWa.has(r.id);
    return { id: r.id, nome: r.nome, prontuario: r.prontuario, telefone: maskPhone(r.telefone), dia: r.nascimento.slice(5) === '02-29' && !mmdd.includes('02-29') ? '02-28' : r.nascimento.slice(5),
      completa: Number(ano) - Number(r.nascimento.slice(0, 4)), enviado_este_ano: !!r.enviado_em && new Date(r.enviado_em).toISOString().slice(0, 4) === ano,
      recusa_mensagens: recusa, mensagem: texto, whatsapp: recusa ? null : wa(r.telefone, texto) };
  }) };
}

// ------------------------------------------------------------------ preferências de contato (ADR-552)
export const contatoSchema = z.object({
  canal: z.enum(['whatsapp', 'ligacao', 'email']),
  melhor_horario: z.string().trim().max(80).optional().transform((v) => v || null),
  sem_lembretes: z.boolean(),
  observacao: z.string().trim().max(300).optional().transform((v) => v || null),
}).strict();
const CANAL = { whatsapp: 'WhatsApp', ligacao: 'Ligação', email: 'E-mail' } as const;
export async function contato(db: Db, pacId: string) {
  const [{ rows: [c] }, { rows: [p] }, { rows: cons }, { rows: [sup] }] = await Promise.all([
    db.query(`SELECT * FROM patient_contact_prefs WHERE patient_id = $1`, [pacId]),
    db.query(`SELECT medical_record FROM patients WHERE id = $1`, [pacId]),
    db.query(`SELECT DISTINCT ON (purpose) purpose, granted, channel, recorded_at, recorded_by FROM patient_consents WHERE patient_id = $1 ORDER BY purpose, recorded_at DESC`, [pacId]),
    db.query(`SELECT count(*)::int AS n FROM patient_message_suppressions WHERE patient_id = $1 AND created_at > now() - interval '90 days'`, [pacId])]);
  if (!p) throw notFound('Paciente');
  return {
    prontuario: p.medical_record as string | null,
    preferencias: c ? { canal: c.channel, canal_nome: CANAL[c.channel as keyof typeof CANAL], melhor_horario: c.best_time, sem_lembretes: c.no_reminders,
      observacao: c.note, atualizado: { em: c.updated_at, por: c.updated_by } } : { canal: 'whatsapp', canal_nome: 'WhatsApp', melhor_horario: null, sem_lembretes: false, observacao: null, atualizado: null },
    consentimentos: Object.entries(FINALIDADES).map(([k, nome]) => {
      const u = cons.find((x: any) => x.purpose === k);
      return { finalidade: k, nome, concedido: u ? u.granted as boolean : null, em: u?.recorded_at ?? null, por: u?.recorded_by ?? null };
    }),
    lembretes_bloqueados_90d: sup.n as number,
  };
}
export async function gravarContato(db: Db, ctx: Ctx, pacId: string, b: z.infer<typeof contatoSchema>) {
  const { rows: [antes] } = await db.query(`SELECT channel, best_time, no_reminders, note FROM patient_contact_prefs WHERE patient_id = $1`, [pacId]);
  await db.query(
    `INSERT INTO patient_contact_prefs (tenant_id, patient_id, channel, best_time, no_reminders, note, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (tenant_id, patient_id) DO UPDATE SET channel = EXCLUDED.channel, best_time = EXCLUDED.best_time, no_reminders = EXCLUDED.no_reminders,
       note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [ctx.tenantId, pacId, b.canal, b.melhor_horario, b.sem_lembretes, b.observacao, ator(ctx)]);
  await audit(db, ctx, { entity: 'patient', entityId: pacId, action: 'preferencias_contato',
    diff: { canal: b.canal, sem_lembretes: b.sem_lembretes, antes: antes ? { canal: antes.channel, sem_lembretes: antes.no_reminders } : null } });
  return contato(db, pacId);
}

// ------------------------------------------------------------------ comunicações na ficha (ADR-553)
export const EVENTOS: Record<string, string> = {
  'appointment.created': 'Agendamento criado', 'appointment.confirmed': 'Confirmação', 'appointment.cancelled': 'Cancelamento',
  'appointment.rescheduled': 'Remarcação', 'appointment.no_show': 'Falta', 'appointment.completed': 'Atendimento realizado',
  'appointment.reminder': 'Lembrete', 'appointment.same_day_reminder': 'Lembrete do dia', 'appointment.preparo': 'Preparo do exame', 'appointment.survey': 'Pesquisa de satisfação',
  'queue.turn_near': 'Aviso de vez na fila', 'appointment.prep_check': 'Conferência do preparo', 'appointment.companion_reminder': 'Lembrete do acompanhante', 'appointment.delayed': 'Aviso de atraso',
  'appointment.aftercare': 'Orientações pós-atendimento', 'appointment.telehealth': 'Teleconsulta', 'appointment.transferred': 'Transferência',
  'appointment.earlier_slot_offered': 'Oferta de antecipação', 'waitlist.slot_offered': 'Vaga oferecida (fila)', 'waitlist.added': 'Entrada na fila de espera',
  'patient.portal': 'Link do portal', 'patient.reactivation': 'Reativação', 'screening.invitation': 'Convite de rastreamento', 'follow_up.due': 'Retorno pendente',
  'document.signature_requested': 'Pedido de assinatura', 'billing.reminder': 'Lembrete de cobrança', 'quote.sent': 'Orçamento', 'report.ready': 'Laudo pronto',
  'task_force.invitation': 'Convite do mutirão', 'booking.invitation': 'Convite para agendar', 'fit_in_request.declined': 'Encaixe recusado',
};
export async function comunicacoes(db: Db, pacId: string) {
  const ids = await idsUnificados(db, pacId);
  const { rows } = await db.query(`SELECT * FROM (
      SELECT o.created_at AS em, 'automatica' AS tipo, o.event_type AS assunto, o.status::text AS situacao, o.sent_at AS enviado_em,
             o.attempts AS tentativas, left(o.last_error, 160) AS erro, NULL::text AS texto, NULL::text AS por
        FROM webhook_outbox o WHERE o.patient_id = ANY($1::uuid[])
      UNION ALL SELECT s.created_at, 'bloqueada', s.event_type, 'nao_enviada', NULL, 0, NULL, 'O paciente pediu para não receber lembretes', NULL
        FROM patient_message_suppressions s WHERE s.patient_id = ANY($1::uuid[])
      UNION ALL SELECT m.sent_at, 'manual', m.kind, 'enviada', m.sent_at, 1, NULL, m.body, m.sent_by FROM patient_messages m WHERE m.patient_id = ANY($1::uuid[])
      UNION ALL SELECT r.received_at, 'resposta', r.subject, r.status, NULL, 0, NULL, r.message, r.resolved_by FROM whatsapp_replies r WHERE r.patient_id = ANY($1::uuid[])
    ) x ORDER BY em DESC LIMIT 200`, [ids]);
  const MAN: Record<string, string> = { carteirinha: 'Carteirinha a vencer', aniversario: 'Aniversário', atraso: 'Atraso do médico', kit: 'Kit da primeira consulta', nao_chegou: 'Não chegou', modelo: 'Modelo de mensagem', outro: 'Mensagem' };
  return { comunicacoes: rows.map((r: any) => ({ em: r.em, tipo: r.tipo, assunto: r.tipo === 'manual' ? MAN[r.assunto] ?? r.assunto : r.tipo === 'resposta' ? `Resposta (${r.assunto})` : EVENTOS[r.assunto] ?? r.assunto,
    evento: r.tipo === 'automatica' || r.tipo === 'bloqueada' ? r.assunto : null, situacao: r.situacao, enviado_em: r.enviado_em, tentativas: r.tentativas,
    erro: r.erro, texto: r.texto, por: r.por })) };
}

// ------------------------------------------------------------------ termos e consentimentos na ficha (ADR-554)
export async function termos(db: Db, ctx: Ctx, pacId: string) {
  const ids = await idsUnificados(db, pacId);
  const { rows } = await db.query(`SELECT * FROM (
      SELECT c.recorded_at AS em, 'lgpd' AS tipo, c.purpose AS titulo, CASE WHEN c.granted THEN 'concedido' ELSE 'recusado' END AS situacao,
             c.channel AS canal, c.recorded_by AS por, NULL::text AS codigo, NULL::date AS validade
        FROM patient_consents c WHERE c.patient_id = ANY($1::uuid[])
      UNION ALL SELECT s.created_at, 'assinatura', s.title, s.status, 'eletronico', coalesce(s.signer_name, ''), s.code, NULL
        FROM signature_requests s WHERE s.patient_id = ANY($1::uuid[])
      UNION ALL SELECT q.issued_at, 'quimioterapia', 'Consentimento de quimioterapia',
             CASE WHEN q.cancelled_at IS NOT NULL THEN 'cancelado' WHEN q.revoked_at IS NOT NULL THEN 'revogado'
                  WHEN q.paper_signed_at IS NOT NULL OR sr.status = 'assinado' THEN 'assinado' ELSE coalesce(sr.status, 'pendente') END,
             q.channel, q.issued_by, q.code, NULL
        FROM chemo_consents q LEFT JOIN signature_requests sr ON sr.id = q.signature_request_id WHERE q.patient_id = ANY($1::uuid[])
      UNION ALL SELECT k.recorded_at, 'contraste', 'Consentimento de contraste ' || k.contrast, CASE WHEN k.valid_until < $2::date THEN 'vencido' ELSE 'assinado' END,
             k.channel, k.signed_by, NULL, k.valid_until FROM contrast_consents k WHERE k.patient_id = ANY($1::uuid[])
    ) x ORDER BY em DESC LIMIT 200`, [ids, diaIso(new Date(), ctx.timezone)]);
  const TIPO: Record<string, string> = { lgpd: 'LGPD', assinatura: 'Termo assinado eletronicamente', quimioterapia: 'Quimioterapia', contraste: 'Contraste' };
  return { termos: rows.map((r: any) => ({ em: r.em, tipo: r.tipo, tipo_nome: TIPO[r.tipo], titulo: r.tipo === 'lgpd' ? FINALIDADES[r.titulo as keyof typeof FINALIDADES] ?? r.titulo : r.titulo,
    situacao: r.situacao, canal: r.canal, por: r.por || null, codigo: r.codigo, validade: r.validade })) };
}

// ------------------------------------------------------------------ qualidade do cadastro por atendente (ADR-556)
export const qualidadeSchema = z.object({ de: dia, ate: dia }).refine((q) => q.de <= q.ate && Date.parse(q.ate) - Date.parse(q.de) <= 92 * 864e5, 'Período de até 92 dias');
export async function qualidadeCadastro(db: Db, ctx: Ctx, q: z.infer<typeof qualidadeSchema>) {
  const { rows } = await db.query(`
    WITH c AS (SELECT DISTINCT ON (l.entity_id) l.actor_name AS atendente, l.entity_id::uuid AS pid, l.created_at
                 FROM audit_logs l WHERE l.entity = 'patient' AND l.action = 'cadastro' AND l.actor_type <> 'sistema'
                  AND l.created_at >= ($1::date::timestamp AT TIME ZONE $3) AND l.created_at < (($2::date + 1)::timestamp AT TIME ZONE $3)
                ORDER BY l.entity_id, l.created_at)
    SELECT c.atendente, count(*)::int AS cadastros,
      count(*) FILTER (WHERE pd.mother_name IS NOT NULL AND pd.sex IS NOT NULL AND pd.race_color IS NOT NULL AND pd.address_zip IS NOT NULL
                         AND pd.address_number IS NOT NULL AND p.cpf IS NOT NULL AND (p.insurer_id IS NULL OR p.card_number IS NOT NULL))::int AS completos,
      count(*) FILTER (WHERE p.cpf IS NULL)::int AS sem_cpf,
      count(*) FILTER (WHERE pd.merged_into IS NOT NULL)::int AS duplicados,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM audit_logs u WHERE u.entity = 'patient' AND u.entity_id = c.pid::text AND u.action = 'atualizacao_cadastro'
                         AND u.actor_name <> c.atendente AND u.created_at < c.created_at + interval '30 days'))::int AS corrigidos_por_outros
      FROM c JOIN patients p ON p.id = c.pid JOIN patients_data pd ON pd.id = c.pid
     GROUP BY c.atendente ORDER BY count(*) DESC LIMIT 100`, [q.de, q.ate, ctx.timezone]);
  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
  const tot = rows.reduce((t: any, r: any) => ({ cadastros: t.cadastros + r.cadastros, completos: t.completos + r.completos, duplicados: t.duplicados + r.duplicados }), { cadastros: 0, completos: 0, duplicados: 0 });
  return { de: q.de, ate: q.ate,
    atendentes: rows.map((r: any) => ({ ...r, completos_pct: pct(r.completos, r.cadastros), duplicados_pct: pct(r.duplicados, r.cadastros) })),
    totais: { ...tot, completos_pct: pct(tot.completos, tot.cadastros), duplicados_pct: pct(tot.duplicados, tot.cadastros) } };
}
