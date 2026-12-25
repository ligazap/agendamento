/**
 * Totem de autoatendimento da recepção (ADR-546): página pública pelo token do link, sem login e sem script.
 * O paciente digita o CPF (ou lê o QR do cartão, que traz o prontuário) e a data de nascimento e recebe a senha do
 * agendamento de hoje. A tela volta sozinha ao início (meta refresh). Sem dado clínico na tela: primeiro nome, senha,
 * sala e horário.
 */
import express from 'express';
import { pool, withTenantTx } from '../db.js';
import * as rx from '../services/recepcaoExtra.js';
import { esc } from './assinar.js';

export const totemRouter = express.Router();
totemRouter.use(express.urlencoded({ extended: false, limit: '4kb' }));
/** Segundos até a tela de resultado voltar ao início. */
export const VOLTA_S = 20;

const ESTILO = `*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f1f5f9;color:#0f172a;min-height:100vh;display:flex;flex-direction:column}
header{background:#0f4c5c;color:#fff;padding:20px 32px;font-size:1.5rem;display:flex;justify-content:space-between;align-items:baseline}header b{font-size:1.8rem}
main{flex:1;display:flex;align-items:center;justify-content:center;padding:24px}.caixa{background:#fff;border-radius:20px;padding:36px 40px;width:min(680px,100%);box-shadow:0 8px 30px rgba(15,23,42,.12)}
h1{font-size:2rem;margin:0 0 6px}p{font-size:1.25rem;line-height:1.45;margin:8px 0}label{display:block;font-size:1.3rem;font-weight:600;margin:22px 0 8px}
input{width:100%;font-size:2rem;padding:14px 16px;border:2px solid #64748b;border-radius:12px}input:focus{outline:4px solid #0ea5e9;border-color:#0369a1}
button,.bt{display:block;width:100%;margin-top:28px;font-size:1.8rem;font-weight:700;padding:20px;border:0;border-radius:14px;background:#0f766e;color:#fff;text-align:center;text-decoration:none;cursor:pointer}
.senha{font-size:7rem;font-weight:800;letter-spacing:.05em;text-align:center;margin:12px 0;color:#0f766e}.sala{font-size:1.8rem;text-align:center;font-weight:600}
.erro{background:#fef2f2;border:2px solid #b91c1c;color:#7f1d1d;border-radius:12px;padding:14px 18px;font-size:1.3rem}.dica{color:#475569;font-size:1.05rem}
.ok{color:#166534;font-weight:700}`;

function pagina(res: express.Response, status: number, titulo: string, hospital: string, corpo: string, voltar?: string) {
  res.status(status).type('html').setHeader('Cache-Control', 'no-store').setHeader('Referrer-Policy', 'no-referrer');
  res.send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${voltar ? `<meta http-equiv="refresh" content="${VOLTA_S};url=${esc(voltar)}">` : ''}<meta name="robots" content="noindex"><title>${esc(titulo)}</title><style>${ESTILO}</style></head>
<body><header><b>${esc(hospital)}</b><span>Autoatendimento</span></header><main><div class="caixa">${corpo}</div></main></body></html>`);
}

const formulario = (acao: string, erro?: string, doc = '') => `<h1>Chegou para o seu atendimento?</h1>
<p>Pegue aqui a sua senha. Se preferir, procure a recepção.</p>${erro ? `<p class="erro" role="alert">${esc(erro)}</p>` : ''}
<form method="post" action="${esc(acao)}" autocomplete="off">
<label for="documento">CPF ou leia o QR do seu cartão</label><input id="documento" name="documento" inputmode="text" required maxlength="30" value="${esc(doc)}" autofocus>
<label for="nascimento">Data de nascimento</label><input id="nascimento" name="nascimento" type="date" required>
<button type="submit">Pegar minha senha</button></form>
<p class="dica">Seus dados servem só para achar o seu agendamento de hoje.</p>`;

async function totem(token: string) {
  const c = await pool.connect();
  try { return await rx.localizarTotem(c, token); } finally { c.release(); }
}

totemRouter.get('/:token', async (req, res, next) => {
  try {
    const k = await totem(req.params.token);
    if (!k) return pagina(res, 404, 'Totem desativado', 'LigaSystem', '<h1>Totem desativado</h1><p>Procure a recepção.</p>');
    const t = await withTenantTx(k.tenant_id, (db) => rx.infoTotem(db, k.kiosk_id), 'totem');
    pagina(res, 200, `Autoatendimento · ${t.hospital}`, t.hospital, formulario(req.originalUrl.split('?')[0]));
  } catch (e) { next(e); }
});

totemRouter.post('/:token', async (req, res, next) => {
  try {
    const k = await totem(req.params.token);
    if (!k) return pagina(res, 404, 'Totem desativado', 'LigaSystem', '<h1>Totem desativado</h1><p>Procure a recepção.</p>');
    const url = req.originalUrl.split('?')[0];
    const t = await withTenantTx(k.tenant_id, (db) => rx.infoTotem(db, k.kiosk_id), 'totem');
    const b = rx.checkinTotemSchema.safeParse(req.body ?? {});
    if (!b.success) return pagina(res, 422, 'Autoatendimento', t.hospital, formulario(url, 'Digite o CPF (ou leia o cartão) e a data de nascimento.', String(req.body?.documento ?? '')));
    const r = await withTenantTx(k.tenant_id, (db) => rx.checkinTotem(db, k.kiosk_id, b.data), 'totem');
    if (!r.ok) {
      const st = r.codigo === 'TRAVADO' ? 429 : r.codigo === 'CEDO' ? 200 : 404;
      return pagina(res, st, 'Autoatendimento', t.hospital, r.codigo === 'NAO_ENCONTRADO' ? formulario(url, r.mensagem)
        : `<h1>${r.codigo === 'CEDO' ? 'Ainda é cedo' : 'Procure a recepção'}</h1><p class="erro" role="alert">${esc(r.mensagem)}</p><a class="bt" href="${esc(url)}">Voltar</a>`, url);
    }
    pagina(res, 200, `Senha ${r.senha}`, t.hospital, `<h1>${esc(r.nome)}, ${r.ja_tinha ? 'você já tem a senha' : 'esta é a sua senha'}</h1>
<div class="senha" aria-live="polite">${esc(r.senha)}</div><div class="sala">${esc(r.sala)} · horário ${esc(r.hora)}</div>
<p>Anote a senha ou tire uma foto. Aguarde ser chamado pelo painel.${r.prioridade ? ' <span class="ok">Atendimento prioritário.</span>' : ''}</p>
<a class="bt" href="${esc(url)}">Concluir</a>`, url);
  } catch (e) { next(e); }
});
