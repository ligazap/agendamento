/**
 * Comprovante de agendamento (ADR-183).
 *  - Um por agendamento (agendado ou confirmado, ainda por vir): texto congelado (hash), código CMP-AAAA-NNNNNN e
 *    código de verificação. Emitir de novo devolve o mesmo. Remarcar gera outro agendamento e outro comprovante.
 *  - Conferência pública em /verificar: hospital, paciente abreviado, data e hora, protocolo e a situação ATUAL do
 *    agendamento (cancelado ou remarcado invalida o comprovante). Sem procedimento nem profissional (sigilo).
 *  - Equipe imprime; o LigaZap recebe o texto e o link de conferência; o paciente abre no portal.
 */
import { createHash } from 'node:crypto';
import QRCode from 'qrcode';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { fmtLocal } from '../lib/format.js';
import { audit } from './audit.js';
import { getPreparo } from './catalog.js';
import { ESTILO_IMPRESSO, abreviar, codigoVerificacao, diaIso, formatarVerificacao } from './atestados.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const SITUACAO = { agendado: 'valido', confirmado: 'valido', em_atendimento: 'realizado', realizado: 'realizado', faltou: 'nao_compareceu',
  cancelado: 'cancelado', reagendado: 'remarcado' } as Record<string, 'valido' | 'realizado' | 'nao_compareceu' | 'cancelado' | 'remarcado'>;

const SQL = `SELECT r.*, a.protocol, a.status AS appt_status, a.start_at, p.name AS paciente, p.medical_record
  FROM appointment_receipts r JOIN appointments a ON a.id = r.appointment_id JOIN patients p ON p.id = r.patient_id`;
const view = (r: any) => ({ id: r.id as string, codigo: r.code as string, agendamento: { id: r.appointment_id as string, protocolo: r.protocol as string,
    inicio: r.start_at as Date, situacao: r.appt_status as string },
  situacao: SITUACAO[r.appt_status] ?? 'valido', paciente: { nome: r.paciente as string, prontuario: r.medical_record as string },
  texto: r.content as string, hash: r.content_sha256 as string, verificacao: formatarVerificacao(r.verification_code),
  emitido: { em: r.issued_at as Date, por: r.issued_by as string } });
export type Comprovante = ReturnType<typeof view>;

export async function ver(db: Db, id: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE r.id = $1`, [id]);
  if (!r) throw notFound('Comprovante');
  return view(r);
}
export async function doAgendamento(db: Db, appointmentId: string) {
  const { rows: [r] } = await db.query(`${SQL} WHERE r.appointment_id = $1`, [appointmentId]);
  return r ? view(r) : null;
}

/** Emite (ou devolve o já emitido) o comprovante do agendamento. */
export async function emitir(db: Db, ctx: Ctx, appointmentId: string, url: (verificacao: string) => string) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.protocol, a.status, a.start_at, a.patient_id, p.name AS paciente, p.medical_record,
            pr.name AS procedimento, pf.name AS profissional, rm.name AS sala, rm.floor AS andar,
            EXISTS (SELECT 1 FROM telehealth_sessions t WHERE t.appointment_id = a.id AND t.status IN ('agendada','em_andamento')) AS teleconsulta
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN procedures pr ON pr.id = a.procedure_id
       LEFT JOIN professionals pf ON pf.id = a.professional_id LEFT JOIN rooms rm ON rm.id = a.room_id
      WHERE a.id = $1 FOR UPDATE OF a`, [appointmentId]);
  if (!a) throw notFound('Agendamento');
  const ja = await doAgendamento(db, a.id);
  if (ja) return { ...ja, ja_emitido: true, url: url(ja.verificacao), mensagem_whatsapp: mensagem(ctx, ja, url(ja.verificacao)) };
  if (!['agendado', 'confirmado'].includes(a.status)) throw new AppError(422, 'AGENDAMENTO_INATIVO', 'O comprovante se emite para agendamento ativo (agendado ou confirmado)');
  if (new Date(a.start_at).getTime() < Date.now() - 60 * 60_000) throw new AppError(422, 'AGENDAMENTO_PASSADO', 'O agendamento já passou: para comprovar presença, use a declaração de comparecimento');
  const quando = fmtLocal(a.start_at, ctx.timezone).replace(' ', ' às ').replace(',', '');
  const local = a.teleconsulta ? 'por teleconsulta' : a.sala ? `em ${a.sala}${a.andar ? ` (${a.andar})` : ''}` : '';
  const texto = `${a.paciente} (prontuário ${a.medical_record}) tem ${a.procedimento} marcado(a) para ${quando}`
    + `${a.profissional ? `, com ${a.profissional}` : ''}${local ? `, ${local}` : ''}. Protocolo ${a.protocol}.`
    + `\n\n${a.teleconsulta ? 'Entre na sala de vídeo pelo link enviado pelo WhatsApp alguns minutos antes.' : 'Chegue com 15 minutos de antecedência, com documento com foto e a carteirinha do convênio, se houver.'}`;
  const ano = diaIso(new Date(), ctx.timezone).slice(0, 4);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('comprovante:codigo:' || $1))`, [ctx.tenantId]);
  const { rows: [n] } = await db.query(`SELECT count(*)::int + 1 AS n FROM appointment_receipts WHERE code LIKE $1`, [`CMP-${ano}-%`]);
  const code = `CMP-${ano}-${String(n.n).padStart(6, '0')}`;
  const hash = sha(JSON.stringify({ code, hospital: ctx.tenantName, paciente: a.patient_id, agendamento: a.id, texto }));
  const { rows: [r] } = await db.query(
    `INSERT INTO appointment_receipts (tenant_id, code, appointment_id, patient_id, content, content_sha256, verification_code, issued_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, code, a.id, a.patient_id, texto, hash, codigoVerificacao(), ator(ctx)]);
  await audit(db, ctx, { entity: 'appointment_receipt', entityId: r.id, action: 'emissao', diff: { codigo: code, protocolo: a.protocol } });
  const c = await ver(db, r.id);
  return { ...c, ja_emitido: false, url: url(c.verificacao), mensagem_whatsapp: mensagem(ctx, c, url(c.verificacao)) };
}
const mensagem = (ctx: Ctx, c: Comprovante, link: string) => [`🧾 *Comprovante de agendamento · ${ctx.tenantName}*`, c.texto,
  `Comprovante ${c.codigo} · confira em ${link}`].join('\n\n');

/** Do paciente (portal): o comprovante do próprio agendamento ativo. */
export async function doPaciente(db: Db, ctx: Ctx, patientId: string, appointmentId: string, url: (v: string) => string) {
  const { rows: [a] } = await db.query(`SELECT id FROM appointments WHERE id = $1 AND patient_id = $2`, [appointmentId, patientId]);
  if (!a) return null;
  return emitir(db, ctx, a.id, url);
}

// ---------------------------------------------------------------- impressão

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const diaBR = (d: Date | string, tz: string) => new Date(d).toLocaleDateString('pt-BR', { timeZone: tz });

/**
 * Blocos fora do texto congelado (não entram no hash): o QR da verificação, "Local e como chegar" e
 * "Preparo e orientações" do procedimento. São informativos e podem mudar sem invalidar o comprovante (ADR-633).
 */
export async function extrasImpressos(db: Db, ctx: Ctx, appointmentId: string, url: string) {
  const { rows: [a] } = await db.query(
    `SELECT a.start_at, pr.preparo_id, rm.name AS sala, rm.floor AS andar,
            EXISTS (SELECT 1 FROM telehealth_sessions t WHERE t.appointment_id = a.id AND t.status IN ('agendada','em_andamento')) AS teleconsulta
       FROM appointments a JOIN procedures pr ON pr.id = a.procedure_id LEFT JOIN rooms rm ON rm.id = a.room_id WHERE a.id = $1`, [appointmentId]);
  const { rows: [t] } = await db.query(`SELECT name, settings FROM tenants WHERE id = $1`, [ctx.tenantId]);
  const cfg = (t?.settings ?? {}) as Record<string, unknown>;
  const endereco = typeof cfg.endereco === 'string' ? cfg.endereco : '';
  const telefone = typeof cfg.telefone === 'string' ? cfg.telefone : '';
  const andar = a?.andar ? (/\d/.test(a.andar) ? `${a.andar} andar` : a.andar) : '';
  const qr = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).catch(() => '');
  const linhasLocal = a?.teleconsulta
    ? ['Atendimento por <b>teleconsulta</b>: entre na sala de vídeo pelo link enviado no WhatsApp, alguns minutos antes.']
    : [a?.sala ? `Sala: <b>${esc(a.sala)}</b>${andar ? ` · ${esc(andar)}` : ''}` : '', endereco ? `Endereço: ${esc(endereco)}` : '', telefone ? `Telefone: ${esc(telefone)}` : ''].filter(Boolean);
  const localHtml = linhasLocal.length
    ? `<section class="bloco"><h2>Local e como chegar</h2><p class="muted">${esc(t?.name ?? ctx.tenantName)}</p><ul>${linhasLocal.map((l) => `<li>${l}</li>`).join('')}</ul></section>`
    : '';

  const prep = await getPreparo(db, a?.preparo_id ?? null);
  const orient: string[] = a?.teleconsulta
    ? ['Teste a câmera e o microfone antes do horário.']
    : ['Chegue com <b>15 minutos de antecedência</b>.', 'Leve documento com foto e a carteirinha do convênio, se houver.'];
  if (prep) {
    if (prep.jejum_horas) orient.push(`Jejum de <b>${prep.jejum_horas} horas</b> antes do exame.`);
    if (prep.suspender_medicamentos) orient.push('Pode ser necessário suspender alguns medicamentos: siga a orientação médica.');
    if (prep.exige_acompanhante) orient.push('Venha com <b>acompanhante</b>.');
    if (prep.usa_contraste) orient.push('O exame pode usar contraste: informe alergias e a função dos rins.');
    if (prep.instrucoes) orient.push(esc(prep.instrucoes));
  }
  const preparoHtml = `<section class="bloco"><h2>Preparo e orientações${prep?.titulo ? ` · ${esc(prep.titulo)}` : ''}</h2><ul>${orient.map((l) => `<li>${l}</li>`).join('')}</ul>${
    prep?.texto_whatsapp ? `<p class="texto">${esc(prep.texto_whatsapp).replace(/\n/g, '<br>')}</p>` : ''}</section>`;

  const qrHtml = qr ? `<div class="qr" aria-hidden="true">${qr}</div>` : '';
  return { qrHtml, localHtml, preparoHtml };
}

/** `rodape`: bloco fora do texto congelado (o kit da primeira consulta, ADR-565). `extras`: QR, local e preparo (ADR-633). */
export function paginaImpressa(c: Comprovante, hospital: string, tz: string, url: string, topo = '', rodape = '',
  extras: { qrHtml?: string; localHtml?: string; preparoHtml?: string } = {}) {
  const aviso = c.situacao === 'valido' ? '' : `<div class="card">Atenção: este agendamento está ${esc(c.situacao.replace('_', ' '))}. O comprovante não vale mais.</div>`;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Comprovante ${esc(c.codigo)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:720px;margin:0 auto;padding:20px 16px 48px;color:#1f2933;background:#f7f9fa;line-height:1.5}
.muted{color:#5f6b76}.card{border:1px solid #f3b2b2;background:#fdecec;border-radius:12px;padding:10px 14px;margin:10px 0}
.verif{display:flex;gap:14px;align-items:center;flex-wrap:wrap;border:1px solid #d6e0e6;border-radius:12px;padding:10px 14px;margin:14px 0;background:#fff}
.verif .qr{width:104px;height:104px;flex:0 0 auto}.verif .qr svg{width:100%;height:100%}
.bloco{border:1px solid #d6e0e6;border-radius:12px;padding:10px 16px;margin:12px 0;background:#fff}
.bloco h2{font-size:15px;margin:.2rem 0 .4rem}.bloco ul{margin:.2rem 0;padding-left:1.1rem}.bloco li{margin:2px 0}${ESTILO_IMPRESSO}</style></head>
<body>${topo}<div class="doc">${aviso}<p class="muted">${esc(hospital)}</p><h1>Comprovante de agendamento</h1>
<p class="texto">${esc(c.texto).replace(/\n/g, '<br>')}</p><p>Emitido em ${esc(diaBR(c.emitido.em, tz))}.</p>
<div class="verif">${extras.qrHtml ?? ''}<div><p class="muted small" style="margin:0">Comprovante ${esc(c.codigo)}</p>
<p style="margin:2px 0"><b>Verificação ${esc(c.verificacao)}</b></p><p class="muted small" style="margin:0">Confira em ${esc(url)}</p></div></div>
${extras.localHtml ?? ''}${extras.preparoHtml ?? ''}</div>${rodape}
<p class="muted small naoimprime">Imprima pelo navegador (Ctrl+P). Hash do conteúdo: ${esc(c.hash)}</p></body></html>`;
}

// ---------------------------------------------------------------- conferência pública

export async function localizar(db: Db, codigo: string) {
  const c = codigo.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-HJ-NP-Z2-9]{10}$/.test(c)) return null;
  const { rows: [r] } = await db.query(`SELECT * FROM appointment_receipt_lookup($1)`, [c]);
  return (r ?? null) as { receipt_id: string; tenant_id: string } | null;
}
/** A empresa ou a escola confere que o agendamento existe e segue de pé; sem procedimento nem profissional. */
export async function conferencia(db: Db, id: string, tenantId: string) {
  const { rows: [t] } = await db.query(`SELECT name, timezone FROM tenants WHERE id = $1`, [tenantId]);
  const c = await ver(db, id);
  return { hospital: t.name as string, tz: t.timezone as string, codigo: c.codigo, situacao: c.situacao, paciente: abreviar(c.paciente.nome),
    inicio: c.agendamento.inicio, protocolo: c.agendamento.protocolo, emitido_em: c.emitido.em, hash: c.hash };
}
