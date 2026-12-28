/**
 * Importar pacientes e agenda por planilha (ADR-693). Só o administrador.
 *  - A tela lê o arquivo (CSV ou Excel) e envia as linhas. A conferência aponta, linha a linha, erros, duplicados e avisos;
 *    nada entra no sistema antes da confirmação. Paciente que já existe (CPF ou prontuário) nunca é alterado.
 *  - Paciente parecido com outro (nome e nascimento) fica de fora, a menos que o administrador marque a linha.
 *  - A gravação é feita em partes (a tela chama até acabar): se a conexão cair, continua de onde parou, sem repetir.
 *  - A agenda passa pelas mesmas regras de um agendamento comum e não envia a mensagem de confirmação ao paciente; os lembretes
 *    automáticos seguem as regras do hospital.
 *  - Os dados da planilha ficam cifrados e são apagados ao gravar, cancelar ou em 7 dias sem confirmação.
 */
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError, notFound } from '../lib/errors.js';
import { maskCpf } from '../lib/format.js';
import { audit, auditMany } from './audit.js';
import { createAppointmentResumo, type Memo } from './appointments.js';
import { nomesParecidos, patientCreateSchema } from './patientAdmin.js';

export const MAX_LINHAS = 2000;
const DIAS_VALIDADE = 7, PARTE = 200, PARTE_AGENDA = 20, TEMPO_AGENDA_MS = 4000;
const TIPOS = ['pacientes', 'agenda'] as const;
type Tipo = (typeof TIPOS)[number];
type Situacao = 'ok' | 'aviso' | 'erro' | 'duplicado';

export const conferirSchema = z.object({
  tipo: z.enum(TIPOS),
  arquivo: z.string().trim().min(1).max(160),
  colunas: z.array(z.string().max(120)).min(1).max(80),
  linhas: z.array(z.array(z.string().max(600)).max(80)).min(1, 'a planilha não tem linhas').max(MAX_LINHAS, `no máximo ${MAX_LINHAS} linhas por planilha: divida o arquivo`),
}).strict();
export const confirmarSchema = z.object({ avisos: z.union([z.literal('todos'), z.array(z.number().int().positive()).max(MAX_LINHAS)]).default([]) }).strict();
export const verSchema = z.object({ situacao: z.enum(['ok', 'aviso', 'erro', 'duplicado', 'importado', 'falhou', 'descartado']).optional(), pagina: z.coerce.number().int().min(1).max(100).default(1) });

// ------------------------------------------------------------------ colunas

const chave = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const COLUNAS: Record<Tipo, Record<string, string[]>> = {
  pacientes: {
    nome: ['nome', 'nome completo', 'paciente', 'nome do paciente'], cpf: ['cpf', 'cpf do paciente'],
    data_nascimento: ['nascimento', 'data de nascimento', 'data nascimento', 'dt nascimento', 'data nasc', 'dt nasc'],
    telefone: ['telefone', 'whatsapp', 'celular', 'telefone whatsapp', 'fone', 'telefone celular'], email: ['email', 'e mail'],
    prontuario: ['prontuario', 'numero do prontuario', 'n prontuario'], convenio: ['convenio', 'plano de saude', 'operadora'], plano: ['plano'],
    carteirinha: ['carteirinha', 'carteira', 'numero da carteirinha', 'matricula'], carteirinha_validade: ['validade da carteirinha', 'validade carteirinha', 'validade'],
    cns: ['cns', 'cartao sus', 'cartao nacional de saude'], sexo: ['sexo'], nome_mae: ['nome da mae', 'mae', 'nome mae'], nome_social: ['nome social'],
    cep: ['cep'], logradouro: ['endereco', 'logradouro', 'rua'], numero: ['numero', 'n'], complemento: ['complemento'], bairro: ['bairro'],
    cidade: ['cidade', 'municipio'], uf: ['uf', 'estado'], telefone2: ['telefone 2', 'outro telefone', 'segundo telefone', 'telefone fixo'],
  },
  agenda: {
    cpf: ['cpf', 'cpf do paciente'], prontuario: ['prontuario', 'numero do prontuario', 'n prontuario'], paciente: ['paciente', 'nome', 'nome do paciente'],
    data: ['data', 'dia', 'data do agendamento'], hora: ['hora', 'horario', 'hora inicio', 'inicio'], profissional: ['profissional', 'medico', 'prestador'],
    servico: ['servico', 'procedimento', 'codigo do servico', 'exame'], sala: ['sala', 'consultorio'], tipo: ['tipo', 'tipo de consulta'],
    observacoes: ['observacoes', 'observacao', 'obs'],
  },
};
const OBRIGATORIAS: Record<Tipo, string[]> = { pacientes: ['nome', 'cpf', 'data_nascimento', 'telefone'], agenda: ['data', 'hora', 'servico'] };
const ROTULO: Record<string, string> = { nome: 'Nome', cpf: 'CPF', data_nascimento: 'Nascimento', telefone: 'Telefone', data: 'Data', hora: 'Hora', servico: 'Serviço' };
/** As colunas do modelo que a tela oferece para baixar. */
export const MODELO: Record<Tipo, string[]> = {
  pacientes: ['Nome', 'CPF', 'Nascimento', 'Telefone', 'E-mail', 'Prontuário', 'Convênio', 'Plano', 'Carteirinha', 'Validade da carteirinha', 'CNS', 'Sexo', 'Nome da mãe',
    'CEP', 'Endereço', 'Número', 'Complemento', 'Bairro', 'Cidade', 'UF', 'Telefone 2'],
  agenda: ['CPF', 'Prontuário', 'Data', 'Hora', 'Profissional', 'Serviço', 'Sala', 'Tipo', 'Observações'],
};

function lerColunas(tipo: Tipo, colunas: string[]) {
  const pos: Record<string, number> = {}, ignoradas: string[] = [];
  colunas.forEach((c, i) => {
    const k = chave(c.replace(/\./g, '')), campo = Object.keys(COLUNAS[tipo]).find((f) => COLUNAS[tipo][f].includes(k));
    if (campo && pos[campo] === undefined) pos[campo] = i; else if (k) ignoradas.push(c.trim());
  });
  const falta = OBRIGATORIAS[tipo].filter((f) => pos[f] === undefined).map((f) => ROTULO[f]);
  if (tipo === 'agenda' && pos.cpf === undefined && pos.prontuario === undefined) falta.unshift('CPF ou Prontuário');
  if (falta.length) throw new AppError(422, 'COLUNAS_FALTANDO', `A planilha não tem a coluna: ${falta.join(', ')}. A primeira linha traz os nomes das colunas`);
  return { pos, ignoradas };
}

// ------------------------------------------------------------------ valores como as planilhas escrevem

const p2 = (n: number | string) => String(n).padStart(2, '0');
/** dd/mm/aaaa, aaaa-mm-dd ou o número de série do Excel. Vazio ou inválido devolve null. */
export function lerData(v: string): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:\s.*)?$/), iso: string | null = null;
  if (m) iso = `${m[3]}-${p2(m[2])}-${p2(m[1])}`;
  else if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/))) iso = `${m[1]}-${m[2]}-${m[3]}`;
  else if (/^\d{4,5}([.,]\d+)?$/.test(s)) iso = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s.replace(',', '.'))) * 86_400_000).toISOString().slice(0, 10);
  if (!iso || Number.isNaN(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) return null;
  return iso;
}
/** 8:30, 08h30, 08:30:00 ou a fração do dia do Excel. */
export function lerHora(v: string): string | null {
  const s = v.trim().toLowerCase();
  const m = s.match(/^(\d{1,2})(?::|h)(\d{2})?(?::\d{2})?$/) ?? s.match(/^(\d{1,2})$/);
  let min: number | null = m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : null;
  if (min === null && /^\d*[.,]\d+$/.test(s)) min = Math.round((Number(s.replace(',', '.')) % 1) * 1440);
  if (min === null || min >= 1440 || (m?.[2] && Number(m[2]) > 59)) return null;
  return `${p2(Math.floor(min / 60))}:${p2(min % 60)}`;
}
/** Devolve os zeros à esquerda que a planilha comeu quando a coluna estava como número. */
const comZeros = (v: string, n: number, falta: number) => { const d = v.replace(/\D/g, ''); return d.length < n && d.length >= n - falta ? d.padStart(n, '0') : d; };

type Linha = { linha: number; situacao: Situacao; mensagens: string[]; rotulo: Record<string, string | null>; dados: any };
const erro = (l: Linha, m: string) => { l.situacao = 'erro'; l.mensagens.push(m); };

// ------------------------------------------------------------------ conferir pacientes

const CAMPO: Record<string, string> = { nome: 'Nome', cpf: 'CPF', data_nascimento: 'Nascimento', telefone: 'Telefone', email: 'E-mail', cns: 'CNS', carteirinha_validade: 'Validade da carteirinha',
  sexo: 'Sexo', nome_mae: 'Nome da mãe', nome_social: 'Nome social', cep: 'CEP', uf: 'UF', telefone2: 'Telefone 2' };

async function conferirPacientes(db: Db, ctx: Ctx, linhas: Record<string, string>[]): Promise<Linha[]> {
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  const { rows: convs } = await db.query(`SELECT id, name FROM insurers WHERE active`);
  const { rows: planos } = await db.query(`SELECT id, insurer_id, name FROM insurance_plans`);
  const conv = new Map(convs.map((c: any) => [chave(c.name), c.id as string]));
  const out = linhas.map((v, i): Linha => {
    const l: Linha = { linha: i + 2, situacao: 'ok', mensagens: [], rotulo: { nome: v.nome || null, nascimento: v.data_nascimento || null, cpf: null, telefone: v.telefone || null }, dados: null };
    const sexo = chave(v.sexo ?? ''), b: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (x && k !== 'convenio' && k !== 'plano') b[k] = x;
    b.nome ??= ''; b.telefone ??= '';
    if (v.cpf) b.cpf = comZeros(v.cpf, 11, 2);
    if (v.cep) b.cep = comZeros(v.cep, 8, 1);
    if (sexo) b.sexo = sexo.startsWith('f') ? 'F' : sexo.startsWith('m') ? 'M' : v.sexo;
    if (v.prontuario) b.prontuario = v.prontuario.toUpperCase();
    if (/^PR-\d+$/i.test(v.prontuario ?? '')) erro(l, 'Prontuário: o formato PR-000000 é reservado à numeração do sistema');
    for (const k of ['data_nascimento', 'carteirinha_validade']) if (v[k]) b[k] = lerData(v[k]) ?? v[k];
    if (!v.data_nascimento) { erro(l, 'Nascimento: em branco'); delete b.data_nascimento; }
    else if (!lerData(v.data_nascimento)) erro(l, 'Nascimento: data inválida (use dd/mm/aaaa)');
    else if (String(b.data_nascimento) > hoje || String(b.data_nascimento) < '1900-01-01') erro(l, 'Nascimento: data fora do possível');
    if (!v.telefone) erro(l, 'Telefone: em branco');
    if (!v.cpf) erro(l, 'CPF: em branco');
    if (v.convenio && !/^particular$/.test(chave(v.convenio))) {
      const id = conv.get(chave(v.convenio));
      if (!id) erro(l, `Convênio "${v.convenio.slice(0, 60)}" não cadastrado: cadastre em Convênios ou corrija o nome`);
      else {
        b.convenio_id = id;
        if (v.plano) { const p = planos.find((x: any) => x.insurer_id === id && chave(x.name) === chave(v.plano)); if (p) b.plano_id = p.id; else erro(l, `Plano "${v.plano.slice(0, 60)}" não existe nesse convênio`); }
      }
    }
    const r = patientCreateSchema.safeParse(b);
    if (!r.success) for (const e of r.error.issues) {
      const campo = String(e.path[0] ?? '');
      const rot = CAMPO[campo] ?? campo;
      if (!l.mensagens.some((m) => m.startsWith(`${rot}:`))) erro(l, `${rot}: ${e.message}`);
    } else { l.dados = r.data; l.rotulo = { nome: r.data.nome, nascimento: r.data.data_nascimento, cpf: maskCpf(r.data.cpf), telefone: r.data.telefone }; }
    return l;
  });
  const bons = out.filter((l) => l.situacao === 'ok');
  if (!bons.length) return out;
  // já cadastrados: por CPF e por prontuário; parecidos: mesmo nascimento e nome parecido
  const { rows: ja } = await db.query(
    `SELECT x.line, c.medical_record AS por_cpf, m.name AS por_pront
       FROM jsonb_to_recordset($1::jsonb) AS x(line int, cpf text, mrn text)
       LEFT JOIN patients_data c ON c.cpf_hash = private.pii_hash(x.cpf) LEFT JOIN patients_data m ON m.medical_record = x.mrn
      WHERE c.id IS NOT NULL OR m.id IS NOT NULL`, [JSON.stringify(bons.map((l) => ({ line: l.linha, cpf: l.dados.cpf, mrn: l.dados.prontuario ?? null })))]);
  const existe = new Map(ja.map((r: any) => [r.line, r]));
  const { rows: nasc } = await db.query(`SELECT name, birth_date::text AS d, medical_record FROM patients_data WHERE merged_into IS NULL AND birth_date = ANY($1::date[])`,
    [[...new Set(bons.map((l) => l.dados.data_nascimento))]]);
  const porData = new Map<string, { nome: string; onde: string }[]>();
  const junta = (d: string, x: { nome: string; onde: string }) => { const a = porData.get(d); if (a) a.push(x); else porData.set(d, [x]); };
  for (const n of nasc) junta(n.d, { nome: n.name, onde: `prontuário ${n.medical_record}` });
  const cpfs = new Map<string, number>(), pronts = new Map<string, number>();
  for (const l of bons) {
    const d = l.dados, e: any = existe.get(l.linha);
    if (e?.por_cpf) { l.situacao = 'duplicado'; l.mensagens.push(`CPF já cadastrado (prontuário ${e.por_cpf}): o cadastro atual fica como está`); continue; }
    if (cpfs.has(d.cpf)) { l.situacao = 'duplicado'; l.mensagens.push(`CPF repetido na planilha (linha ${cpfs.get(d.cpf)})`); continue; }
    if (e?.por_pront) { erro(l, `Prontuário ${d.prontuario} já é de outro paciente`); continue; }
    if (d.prontuario && pronts.has(d.prontuario)) { erro(l, `Prontuário repetido na planilha (linha ${pronts.get(d.prontuario)})`); continue; }
    cpfs.set(d.cpf, l.linha); if (d.prontuario) pronts.set(d.prontuario, l.linha);
    const par = porData.get(d.data_nascimento)?.find((x) => nomesParecidos(d.nome, x.nome));
    if (par) { l.situacao = 'aviso'; l.mensagens.push(`Parecido com outro paciente: mesmo nascimento e nome parecido (${par.onde})`); }
    junta(d.data_nascimento, { nome: d.nome, onde: `linha ${l.linha} da planilha` });
  }
  return out;
}

// ------------------------------------------------------------------ conferir agenda

const SUBTIPO: Record<string, string> = { 'primeira consulta': 'primeira_consulta', primeira: 'primeira_consulta', '1a consulta': 'primeira_consulta', retorno: 'retorno', parecer: 'parecer' };
async function conferirAgenda(db: Db, ctx: Ctx, linhas: Record<string, string>[]): Promise<Linha[]> {
  const cpfDe = (v: Record<string, string>) => (v.cpf ? comZeros(v.cpf, 11, 2) : null);
  const { rows: pacs } = await db.query(
    `SELECT x.line, coalesce(c.id, m.id) AS id, coalesce(c.name, m.name) AS nome, c.id IS NOT NULL AND m.id IS NOT NULL AND c.id <> m.id AS diverge
       FROM jsonb_to_recordset($1::jsonb) AS x(line int, cpf text, mrn text)
       LEFT JOIN patients_data c ON c.cpf_hash = private.pii_hash(x.cpf) AND c.merged_into IS NULL
       LEFT JOIN patients_data m ON m.medical_record = upper(x.mrn) AND m.merged_into IS NULL`,
    [JSON.stringify(linhas.map((v, i) => ({ line: i + 2, cpf: cpfDe(v), mrn: v.prontuario || null })))]);
  const pac = new Map(pacs.map((p: any) => [p.line, p]));
  const { rows: profs } = await db.query(`SELECT id, name, council FROM professionals WHERE active`);
  const { rows: procs } = await db.query(`SELECT id, code, name, appointment_type::text AS tipo, room_kind::text AS sala, duration_minutes + turnover_minutes AS min FROM procedures WHERE active`);
  const { rows: salas } = await db.query(`SELECT id, name, kind::text AS tipo FROM rooms WHERE active`);
  const { rows: grade } = await db.query(`SELECT professional_id, room_id FROM schedule_templates WHERE active AND professional_id IS NOT NULL GROUP BY 1, 2`);
  const so = <T,>(a: T[]) => (a.length === 1 ? a[0] : null);
  const semTitulo = (s: string) => chave(s).replace(/^(dr|dra)\s+/, '');
  const out = linhas.map((v, i): Linha => {
    const l: Linha = { linha: i + 2, situacao: 'ok', mensagens: [], dados: null,
      rotulo: { paciente: v.paciente || v.prontuario || maskCpf(cpfDe(v)), data: v.data || null, hora: v.hora || null, profissional: v.profissional || null, servico: v.servico || null } };
    const p: any = pac.get(l.linha), dia = lerData(v.data ?? ''), hora = lerHora(v.hora ?? '');
    if (!v.cpf && !v.prontuario) erro(l, 'Paciente: informe o CPF ou o prontuário');
    else if (!p?.id) erro(l, 'Paciente não cadastrado: importe os pacientes primeiro');
    else if (p.diverge) erro(l, 'O CPF e o prontuário são de pacientes diferentes');
    else l.rotulo.paciente = p.nome;
    if (!dia) erro(l, 'Data: em branco ou inválida (use dd/mm/aaaa)'); else l.rotulo.data = dia;
    if (!hora) erro(l, 'Hora: em branco ou inválida (use 08:30)'); else l.rotulo.hora = hora;
    const pc: any = procs.find((x: any) => chave(x.code) === chave(v.servico ?? '')) ?? so(procs.filter((x: any) => chave(x.name) === chave(v.servico ?? '')));
    if (!v.servico) erro(l, 'Serviço: em branco');
    else if (!pc) erro(l, `Serviço "${v.servico.slice(0, 60)}" não cadastrado: use o código ou o nome igual ao cadastro`);
    else if (!['consulta', 'exame'].includes(pc.tipo)) erro(l, 'Só consulta e exame são importados: quimioterapia e cirurgia têm fluxo próprio');
    else l.rotulo.servico = pc.name;
    let pf: any = null;
    if (v.profissional) {
      pf = so(profs.filter((x: any) => semTitulo(x.name) === semTitulo(v.profissional) || (x.council && chave(x.council) === chave(v.profissional))));
      if (!pf) erro(l, `Profissional "${v.profissional.slice(0, 60)}" não encontrado: use o nome completo ou o registro do conselho`); else l.rotulo.profissional = pf.name;
    } else if (pc?.tipo === 'consulta') erro(l, 'Profissional: em branco');
    let sala: any = null;
    if (v.sala) { sala = so(salas.filter((x: any) => chave(x.name) === chave(v.sala))); if (!sala) erro(l, `Sala "${v.sala.slice(0, 60)}" não encontrada`); }
    else if (pc) {
      const daGrade = pf ? grade.filter((g: any) => g.professional_id === pf.id).map((g: any) => salas.find((s: any) => s.id === g.room_id)).filter((s: any) => s?.tipo === pc.sala) : [];
      sala = so(daGrade) ?? so(salas.filter((s: any) => s.tipo === pc.sala));
      if (!sala) erro(l, 'Sala: em branco, e o profissional atende em mais de uma (ou nenhuma) sala');
    }
    if (sala && pc && sala.tipo !== pc.sala) erro(l, `A sala ${sala.name} não serve para este serviço`);
    const sub = v.tipo ? SUBTIPO[chave(v.tipo)] : undefined;
    if (v.tipo && !sub) erro(l, 'Tipo: use primeira consulta, retorno ou parecer');
    else if (sub && pc && pc.tipo !== 'consulta') erro(l, 'Tipo: só vale para consulta');
    if ((v.observacoes ?? '').length > 480) erro(l, 'Observações: no máximo 480 letras');
    if (l.situacao === 'ok') l.dados = { paciente_id: p.id, procedimento_id: pc.id, profissional_id: pf?.id, sala_id: sala.id, subtipo: sub, observacoes: v.observacoes || undefined, dia, hora, min: pc.min, tipo: pc.tipo };
    return l;
  });
  const bons = out.filter((l) => l.situacao === 'ok');
  if (!bons.length) return out;
  const { rows: sit } = await db.query(
    `WITH x AS (SELECT r.*, (r.dia + r.hora) AT TIME ZONE $2 AS ini, ((r.dia + r.hora) AT TIME ZONE $2) + make_interval(mins => r.min) AS fim
                  FROM jsonb_to_recordset($1::jsonb) AS r(line int, paciente_id uuid, profissional_id uuid, sala_id uuid, dia date, hora time, min int, tipo appointment_type))
     SELECT x.line, x.ini, x.fim, x.ini < now() AS passado,
            EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = x.paciente_id AND a.start_at = x.ini AND a.status NOT IN ('cancelado','reagendado')) AS ja,
            slot_conflicts(x.tipo, x.profissional_id, x.sala_id, NULL, NULL, x.ini, x.fim, x.paciente_id) AS conflitos FROM x`,
    [JSON.stringify(bons.map((l) => ({ line: l.linha, ...l.dados }))), ctx.timezone]);
  const de = new Map(sit.map((r: any) => [r.line, r]));
  const vistos: { linha: number; pac: string; prof?: string; ini: number; fim: number }[] = [];
  for (const l of bons) {
    const s: any = de.get(l.linha), ini = +s.ini, fim = +s.fim;
    l.dados.inicio = new Date(s.ini).toISOString();
    if (s.passado) { erro(l, 'Data: já passou. Só o que está marcado de agora em diante é importado'); continue; }
    if (s.ja) { l.situacao = 'duplicado'; l.mensagens.push('O paciente já tem agendamento neste horário'); continue; }
    if (s.conflitos.length) { erro(l, `Horário ocupado: ${s.conflitos.join(', ')}`); continue; }
    const c = vistos.find((x) => x.ini < fim && ini < x.fim && (x.pac === l.dados.paciente_id || (x.prof && x.prof === l.dados.profissional_id)));
    if (c) {
      if (c.pac === l.dados.paciente_id && c.ini === ini) { l.situacao = 'duplicado'; l.mensagens.push(`Repetido na planilha (linha ${c.linha})`); }
      else erro(l, `Choca com a linha ${c.linha} da planilha`);
      continue;
    }
    vistos.push({ linha: l.linha, pac: l.dados.paciente_id, prof: l.dados.profissional_id, ini, fim });
  }
  return out;
}

// ------------------------------------------------------------------ conferência, confirmação e gravação

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;
/** Conferências sem confirmação há mais de 7 dias: vencem, e os dados da planilha são apagados. */
async function vencer(db: Db) {
  const { rows } = await db.query(`UPDATE import_batches SET status = 'vencido', finished_at = now() WHERE status = 'conferido' AND created_at < now() - interval '${DIAS_VALIDADE} days' RETURNING id`);
  if (rows.length) await db.query(`UPDATE import_rows SET data_enc = NULL WHERE batch_id = ANY($1::uuid[]) AND data_enc IS NOT NULL`, [rows.map((r: any) => r.id)]);
}

export async function conferir(db: Db, ctx: Ctx, b: z.infer<typeof conferirSchema>) {
  await vencer(db);
  const { pos, ignoradas } = lerColunas(b.tipo, b.colunas);
  const campos = b.linhas.map((l) => Object.fromEntries(Object.entries(pos).map(([k, i]) => [k, (l[i] ?? '').trim()])));
  // linhas em branco no meio ou no fim não contam, mas a numeração continua a da planilha
  const cheias = campos.map((v, i) => ({ v, i })).filter(({ v }) => Object.values(v).some(Boolean));
  if (!cheias.length) throw new AppError(422, 'PLANILHA_VAZIA', 'A planilha não tem linhas preenchidas');
  const lidas = await (b.tipo === 'pacientes' ? conferirPacientes : conferirAgenda)(db, ctx, cheias.map((x) => x.v));
  const real = new Map(lidas.map((l, n) => [l.linha, cheias[n].i + 2]));
  const linhas = lidas.map((l) => ({ ...l, linha: real.get(l.linha)!, mensagens: l.mensagens.map((m) => m.replace(/(linha )(\d+)/g, (_t, a, n) => a + (real.get(Number(n)) ?? n))) }));
  const { rows: [lote] } = await db.query(
    `INSERT INTO import_batches (tenant_id, kind, file_name, content_sha256, total, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [ctx.tenantId, b.tipo, b.arquivo, createHash('sha256').update(JSON.stringify([b.colunas, b.linhas])).digest('hex'), linhas.length, ator(ctx)]);
  await db.query(
    `INSERT INTO import_rows (tenant_id, batch_id, line, status, messages, data_enc)
     SELECT $1, $2, x.line, x.status, x.messages, private.pii_enc(x.data) FROM jsonb_to_recordset($3::jsonb) AS x(line int, status text, messages jsonb, data text)`,
    [ctx.tenantId, lote.id, JSON.stringify(linhas.map((l) => ({ line: l.linha, status: l.situacao, messages: l.mensagens,
      data: JSON.stringify({ r: l.rotulo, d: ['ok', 'aviso'].includes(l.situacao) ? l.dados : null }) })))]);
  const r = await ver(db, lote.id, { pagina: 1 });
  await audit(db, ctx, { entity: 'import_batch', entityId: lote.id, action: 'conferencia', newStatus: 'conferido', diff: { tipo: b.tipo, arquivo: b.arquivo, ...r.contagem } });
  return { ...r, colunas_ignoradas: ignoradas };
}

const loteView = (r: any) => ({ id: r.id as string, tipo: r.kind as Tipo, arquivo: r.file_name as string, situacao: r.status as string, total: r.total as number,
  por: r.created_by as string, em: r.created_at as Date, confirmado_por: r.confirmed_by as string | null, terminado_em: r.finished_at as Date | null,
  contagem: Object.fromEntries(['ok', 'aviso', 'erro', 'duplicado', 'importado', 'falhou', 'descartado'].map((s) => [s, r.contagem?.[s] ?? 0])) as Record<string, number> });
const LOTE_SQL = `SELECT b.*, (SELECT json_object_agg(s.status, s.n) FROM (SELECT status, count(*)::int AS n FROM import_rows WHERE batch_id = b.id GROUP BY status) s) AS contagem FROM import_batches b`;

export async function listar(db: Db) {
  await vencer(db);
  return { lotes: (await db.query(`${LOTE_SQL} ORDER BY b.created_at DESC LIMIT 50`)).rows.map(loteView), modelo: MODELO, max_linhas: MAX_LINHAS };
}

const POR_PAGINA = 200;
export async function ver(db: Db, id: string, q: z.infer<typeof verSchema>) {
  const { rows: [r] } = await db.query(`${LOTE_SQL} WHERE b.id = $1`, [id]);
  if (!r) throw notFound('Importação');
  const { rows: linhas } = await db.query(
    `SELECT line, status, messages, private.pii_dec(data_enc)::jsonb->'r' AS rotulo FROM import_rows WHERE batch_id = $1 AND ($2::text IS NULL OR status = $2)
      ORDER BY array_position(ARRAY['falhou','erro','aviso','duplicado','ok','importado','descartado'], status), line LIMIT ${POR_PAGINA} OFFSET $3`, [id, q.situacao ?? null, (q.pagina - 1) * POR_PAGINA]);
  const { rows: freq } = await db.query(
    `SELECT regexp_replace(regexp_replace(m, 'linha \\d+', 'outra linha', 'g'), 'prontuário [^):]+', 'já cadastrado', 'g') AS texto, count(*)::int AS n FROM import_rows, jsonb_array_elements_text(messages) m
      WHERE batch_id = $1 AND status IN ('erro','falhou') GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 8`, [id]);
  return { ...loteView(r), erros_frequentes: freq as { texto: string; n: number }[], por_pagina: POR_PAGINA, pagina: q.pagina,
    linhas: linhas.map((l: any) => ({ linha: l.line as number, situacao: l.status as string, mensagens: l.messages as string[], dados: (l.rotulo ?? null) as Record<string, string | null> | null })) };
}

async function travar(db: Db, id: string) {
  const { rows: [b] } = await db.query(`SELECT * FROM import_batches WHERE id = $1 FOR UPDATE`, [id]);
  if (!b) throw notFound('Importação');
  return b;
}
const jaEncerrada = (s: string) => new AppError(409, 'IMPORTACAO_ENCERRADA', s === 'vencido' ? 'A conferência venceu (7 dias): envie a planilha de novo' : `Esta importação já está ${s === 'cancelado' ? 'cancelada' : s === 'concluido' ? 'concluída' : 'em andamento'}`);

export async function confirmar(db: Db, ctx: Ctx, id: string, b: z.infer<typeof confirmarSchema>) {
  await vencer(db);
  const l = await travar(db, id);
  if (l.status !== 'conferido') throw jaEncerrada(l.status);
  const { rows: [n] } = await db.query(`SELECT count(*)::int AS n FROM import_rows WHERE batch_id = $1 AND (status = 'ok' OR (status = 'aviso' AND ($2 OR line = ANY($3::int[]))))`,
    [id, b.avisos === 'todos', b.avisos === 'todos' ? [] : b.avisos]);
  if (!n.n) throw new AppError(422, 'NADA_A_IMPORTAR', 'Nenhuma linha pode ser importada: corrija a planilha e envie de novo');
  if (b.avisos !== 'todos') await db.query(`UPDATE import_rows SET status = 'descartado', data_enc = NULL WHERE batch_id = $1 AND status = 'aviso' AND line <> ALL($2::int[])`, [id, b.avisos]);
  await db.query(`UPDATE import_rows SET data_enc = NULL WHERE batch_id = $1 AND status IN ('erro','duplicado')`, [id]);
  await db.query(`UPDATE import_batches SET status = 'importando', confirmed_by = $2, confirmed_at = now() WHERE id = $1`, [id, ator(ctx)]);
  await audit(db, ctx, { entity: 'import_batch', entityId: id, action: 'confirmacao', oldStatus: 'conferido', newStatus: 'importando', diff: { a_importar: n.n } });
  return ver(db, id, { pagina: 1 });
}

export async function cancelar(db: Db, ctx: Ctx, id: string) {
  const l = await travar(db, id);
  if (!['conferido', 'importando'].includes(l.status)) throw jaEncerrada(l.status);
  await db.query(`UPDATE import_rows SET status = CASE WHEN status IN ('ok','aviso') THEN 'descartado' ELSE status END, data_enc = NULL WHERE batch_id = $1 AND status <> 'importado'`, [id]);
  await db.query(`UPDATE import_batches SET status = 'cancelado', finished_at = now() WHERE id = $1`, [id]);
  await audit(db, ctx, { entity: 'import_batch', entityId: id, action: 'cancelamento', oldStatus: l.status, newStatus: 'cancelado' });
  return ver(db, id, { pagina: 1 });
}

type Pronta = { id: string; line: number; d: any };
const EXTRAS_COL = { nome_social: 'social_name', sexo: 'sex', nome_mae: 'mother_name', cep: 'address_zip', logradouro: 'address_street', numero: 'address_number', complemento: 'address_complement',
  bairro: 'address_district', cidade: 'address_city', uf: 'address_state', telefone2: 'phone2' } as const;

/** Grava a parte inteira numa ida ao banco. Se alguém cadastrou um deles nesse meio-tempo, só esses falham. */
async function gravarPacientes(db: Db, ctx: Ctx, prontas: Pronta[]) {
  const { rows: ja } = await db.query(
    `SELECT x.line, EXISTS (SELECT 1 FROM patients_data p WHERE p.cpf_hash = private.pii_hash(x.cpf)) AS cpf FROM jsonb_to_recordset($1::jsonb) AS x(line int, cpf text, mrn text)
      WHERE EXISTS (SELECT 1 FROM patients_data p WHERE p.cpf_hash = private.pii_hash(x.cpf) OR p.medical_record = x.mrn)`,
    [JSON.stringify(prontas.map((p) => ({ line: p.line, cpf: p.d.cpf, mrn: p.d.prontuario ?? null })))]);
  const falhas = ja.map((r: any) => ({ line: r.line as number, msg: r.cpf ? 'O CPF foi cadastrado depois da conferência' : 'O prontuário passou a ser de outro paciente depois da conferência' }));
  const boas = prontas.filter((p) => !falhas.some((f) => f.line === p.line)).map((p) => ({ ...p, novo: randomUUID() }));
  if (boas.length) {
    const j = JSON.stringify(boas.map((p) => ({ id: p.novo, ...p.d })));
    await db.query(
      `INSERT INTO patients (id, tenant_id, name, cpf, birth_date, phone_whatsapp, email, medical_record, insurer_id, plan_id, card_number, card_valid_until, cns)
       SELECT x.id, $1, x.nome, x.cpf, x.data_nascimento, x.telefone, x.email, coalesce(x.prontuario, 'PR-' || lpad(nextval('patient_mrn_seq')::text, 6, '0')),
              x.convenio_id, x.plano_id, x.carteirinha, x.carteirinha_validade, x.cns
         FROM jsonb_to_recordset($2::jsonb) AS x(id uuid, nome text, cpf text, data_nascimento date, telefone text, email text, prontuario text, convenio_id uuid, plano_id uuid,
                                                 carteirinha text, carteirinha_validade date, cns text)`, [ctx.tenantId, j]);
    const cols = Object.entries(EXTRAS_COL);
    await db.query(`UPDATE patients_data p SET ${cols.map(([k, c]) => `${c} = x.${k}`).join(', ')} FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, ${cols.map(([k]) => `${k} text`).join(', ')}) WHERE p.id = x.id`, [j]);
    await auditMany(db, ctx, boas.map((p) => ({ entity: 'patient', entityId: p.novo, action: 'cadastro', newStatus: 'ativo', reason: 'Importação por planilha' })));
  }
  return { feitas: boas.map((p) => ({ line: p.line, alvo: p.novo })), falhas };
}

async function gravarAgenda(db: Db, ctx: Ctx, prontas: Pronta[]) {
  const feitas: { line: number; alvo: string }[] = [], falhas: { line: number; msg: string }[] = [], ate = Date.now() + TEMPO_AGENDA_MS;
  for (const { line, d } of prontas) {
    if (feitas.length + falhas.length && Date.now() > ate) break;
    await db.query('SAVEPOINT linha_importada');
    try {
      const memo: Memo = new Map();
      const a = await createAppointmentResumo(db, { ...ctx, isBot: false }, { procedimento_id: d.procedimento_id, profissional_id: d.profissional_id, sala_id: d.sala_id, inicio: d.inicio,
        subtipo: d.subtipo, paciente: { id: d.paciente_id }, aceita_particular: true, observacoes: d.observacoes } as any, { silent: true, memo });
      await db.query('RELEASE SAVEPOINT linha_importada');
      feitas.push({ line, alvo: a.id });
    } catch (e: any) {
      // outra parte está gravando com o mesmo profissional ou paciente: a linha fica para a próxima chamada
      if (e?.code === '55P03') { await db.query('ROLLBACK TO SAVEPOINT linha_importada'); break; }
      // regra da agenda ou restrição do banco: só esta linha fica de fora
      if (!(e instanceof AppError) && !/^23/.test(e?.code ?? '')) throw e;
      await db.query('ROLLBACK TO SAVEPOINT linha_importada');
      falhas.push({ line, msg: e instanceof AppError ? e.message : 'O horário foi ocupado ou o registro não é aceito pela agenda' });
    }
  }
  return { feitas, falhas };
}

/**
 * Grava a próxima parte. A tela chama (na agenda, em paralelo) até `restam` chegar a zero. Cada chamada pega linhas que ninguém
 * está gravando (SKIP LOCKED): dois cliques ou duas abas não repetem nada. Cancelar no meio espera a linha em curso.
 */
export async function continuar(db: Db, ctx: Ctx, id: string) {
  const { rows: [l] } = await db.query(`SELECT kind, status FROM import_batches WHERE id = $1`, [id]);
  if (!l) throw notFound('Importação');
  if (l.status === 'conferido') throw new AppError(409, 'IMPORTACAO_NAO_CONFIRMADA', 'Confirme a importação antes');
  if (!['importando', 'concluido'].includes(l.status)) throw jaEncerrada(l.status);
  const { rows } = await db.query(
    `SELECT id, line, (private.pii_dec(data_enc)::jsonb)->'d' AS d FROM import_rows WHERE batch_id = $1 AND status IN ('ok','aviso') ORDER BY line LIMIT ${l.kind === 'pacientes' ? PARTE : PARTE_AGENDA} FOR UPDATE SKIP LOCKED`, [id]);
  const r = rows.length ? await (l.kind === 'pacientes' ? gravarPacientes : gravarAgenda)(db, ctx, rows as Pronta[]) : { feitas: [], falhas: [] };
  if (r.feitas.length) await db.query(`UPDATE import_rows r SET status = 'importado', target_id = x.alvo, data_enc = NULL FROM jsonb_to_recordset($2::jsonb) AS x(line int, alvo uuid) WHERE r.batch_id = $1 AND r.line = x.line`,
    [id, JSON.stringify(r.feitas)]);
  if (r.falhas.length) await db.query(`UPDATE import_rows r SET status = 'falhou', messages = jsonb_build_array(x.msg), data_enc = NULL FROM jsonb_to_recordset($2::jsonb) AS x(line int, msg text) WHERE r.batch_id = $1 AND r.line = x.line`,
    [id, JSON.stringify(r.falhas)]);
  const { rows: [b] } = await db.query(`${LOTE_SQL} WHERE b.id = $1`, [id]);
  let v = loteView(b);
  const restam = v.contagem.ok + v.contagem.aviso;
  if (!restam && l.status === 'importando') {
    const { rows: [f] } = await db.query(`UPDATE import_batches SET status = 'concluido', finished_at = now() WHERE id = $1 AND status = 'importando' RETURNING finished_at`, [id]);
    if (f) await audit(db, ctx, { entity: 'import_batch', entityId: id, action: 'conclusao', oldStatus: 'importando', newStatus: 'concluido', diff: { importados: v.contagem.importado, falhas: v.contagem.falhou } });
    v = { ...v, situacao: 'concluido', terminado_em: f?.finished_at ?? v.terminado_em };
  }
  return { ...v, restam, gravadas: r.feitas.length + r.falhas.length };
}
