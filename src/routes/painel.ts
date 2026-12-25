/**
 * TV do painel de chamada (ADR-099): página pública pelo token do link, sem login e sem script. Atualiza sozinha
 * (meta refresh) e mostra só a senha, a sala e, se o painel permitir, o primeiro nome e a inicial do sobrenome.
 * Com a chegada pelo portal ligada (ADR-104), mostra também o QR e o código de 6 letras que mudam a cada 5 minutos.
 * Com a voz ligada (ADR-557), troca o meta refresh por /painel-voz.js (script do próprio site, sem inline: CSP), que
 * busca a página a cada 6 s, troca o #tela e fala a senha nova. O atraso do médico informado hoje aparece no rodapé (ADR-564).
 */
import { falaDaSenha } from '../services/recepcaoFila.js';
import express from 'express';
import QRCode from 'qrcode';
import { pool, withTenantTx } from '../db.js';
import * as ch from '../services/chamada.js';
import { esc } from './assinar.js';

export const painelRouter = express.Router();
/** Intervalo de atualização da TV, em segundos. */
export const ATUALIZA_S = 6;

const ESTILO = `body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0b1f2a;color:#f1f5f9;min-height:100vh}
header{display:flex;justify-content:space-between;align-items:baseline;padding:18px 32px;background:#0f2e3d;font-size:1.4rem}
header b{font-size:1.6rem}.atual{margin:28px 32px;padding:28px 36px;border-radius:18px;background:#0f766e;display:flex;justify-content:space-between;align-items:center;gap:24px}
.atual .senha{font-size:8rem;font-weight:800;letter-spacing:.04em;line-height:1}.atual .sala{font-size:3.2rem;font-weight:700;text-align:right}
.atual .nome{font-size:2.2rem;margin-top:8px;font-weight:500}.novo{animation:pisca 1s ease-in-out 6}
@keyframes pisca{0%,100%{background:#0f766e}50%{background:#14b8a6}}
h2{margin:8px 32px;font-size:1.3rem;color:#94a3b8;font-weight:600}table{width:calc(100% - 64px);margin:0 32px;border-collapse:collapse;font-size:2rem}
td{padding:12px 8px;border-bottom:1px solid #1e3a4a}td.s{font-weight:700;width:22%}td.h{color:#94a3b8;text-align:right;width:16%}
.vazio{margin:80px 32px;font-size:2.4rem;color:#94a3b8;text-align:center}
.com-qr .atual,.com-qr h2,.com-qr table,.com-qr .vazio{margin-right:332px}.com-qr table{width:calc(100% - 364px)}
.qr{position:fixed;right:24px;bottom:24px;width:280px;background:#fff;color:#0b1f2a;border-radius:16px;padding:14px;text-align:center}
.qr svg{width:220px;height:220px;display:block;margin:6px auto}.qr .cod{font-size:2.2rem;font-weight:800;letter-spacing:.12em}.qr .t{font-size:1.05rem;font-weight:600}
.qr .p{font-size:.85rem;color:#475569}
.avisos{background:#0a4f7d;color:#fff;font-size:1.5rem;padding:8px 32px}
.espera{margin:14px 32px 0;font-size:1.5rem;color:#cbd5e1}.espera b{color:#f1f5f9}
.atrasos{position:fixed;left:0;right:0;bottom:0;background:#92400e;color:#fff;font-size:1.6rem;padding:10px 32px}.com-qr .atrasos{right:332px}
#ativarVoz{position:fixed;left:24px;bottom:72px;font-size:1.3rem;padding:12px 20px;border-radius:12px;border:0;background:#f1f5f9;color:#0b1f2a;cursor:pointer}`;

function html(res: express.Response, status: number, titulo: string, corpo: string, refresh = true, classe = '', voz = false) {
  res.status(status).type('html').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store');
  res.send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${refresh ? `<meta http-equiv="refresh" content="${ATUALIZA_S}">` : ''}<meta name="robots" content="noindex"><title>${esc(titulo)}</title><style>${ESTILO}</style>${voz ? '<script src="/painel-voz.js" defer></script>' : ''}</head><body${classe ? ` class="${classe}"` : ''}>${corpo}</body></html>`);
}

painelRouter.get('/:token', async (req, res, next) => {
  try {
    const c = await pool.connect();
    let p: Awaited<ReturnType<typeof ch.localizarPainel>>;
    try { p = await ch.localizarPainel(c, req.params.token); } finally { c.release(); }
    if (!p) return html(res, 404, 'Painel não encontrado', '<p class="vazio">Painel não encontrado ou desativado. Peça um novo link ao administrador.</p>', false);
    const t = await withTenantTx(p.tenant_id, (db) => ch.tela(db, p!.panel_id), 'painel');
    const hora = (d: Date) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: t.tz, hour: '2-digit', minute: '2-digit' });
    const agora = new Date().toLocaleTimeString('pt-BR', { timeZone: t.tz, hour: '2-digit', minute: '2-digit' });
    const [atual, ...antes] = t.chamadas;
    const novo = atual && Date.now() - new Date(atual.em).getTime() < 30_000;
    let corpo = `<header><span><b>${esc(t.hospital)}</b> · ${esc(t.painel)}</span><span>${esc(agora)}</span></header>
${atual ? `<div class="atual${novo ? ' novo' : ''}"><div><div class="senha">${esc(atual.senha)}</div>${atual.nome ? `<div class="nome">${esc(atual.nome)}</div>` : ''}</div><div class="sala">${esc(atual.sala)}</div></div>
${antes.length ? `<h2>Chamadas anteriores</h2><table>${antes.map((x) => `<tr><td class="s">${esc(x.senha)}</td><td>${x.nome ? `${esc(x.nome)} · ` : ''}${esc(x.sala)}</td><td class="h">${esc(hora(x.em))}</td></tr>`).join('')}</table>` : ''}`
  : '<p class="vazio">Aguarde: sua senha aparecerá aqui.</p>'}`;
    let qr = '';
    if (t.chegada) {
      const base = process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
      const svg = await QRCode.toString(`${base}/portal/chegada?c=${t.chegada.codigo}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      qr = `<aside class="qr"><div class="t">Chegou? Pegue sua senha pelo celular</div>${svg}<div class="p">ou digite no portal o código</div>
<div class="cod">${esc(t.chegada.codigo)}</div><div class="p">muda a cada ${t.chegada.muda_a_cada_min} minutos</div></aside>`;
    }
    // avisos do hospital (ADR-580): logo abaixo do cabeçalho
    if (t.avisos.length) corpo = corpo.replace('</header>', `</header><div class="avisos" role="note"><span>${t.avisos.map(esc).join(' · ')}</span></div>`);
    // espera estimada por sala (ADR-589), quando o painel mostra
    if (t.espera.length) corpo += `<p class="espera">Espera estimada: ${t.espera.map((e) => `<b>${esc(e.sala)}</b> cerca de ${e.minutos} min`).join(' · ')}</p>`;
    const atrasos = t.atrasos.length ? `<div class="atrasos">Atraso: ${t.atrasos.map((a) => `${esc(a.profissional)} (cerca de ${a.minutos} min)`).join(' · ')}</div>` : '';
    if (!t.voz) return html(res, 200, `Chamada · ${t.painel}`, corpo + qr + atrasos, true, qr ? 'com-qr' : '');
    // voz: o script troca o #tela e fala quando a chave (senha, hora e vezes) muda
    const chave = atual ? `${atual.senha}|${new Date(atual.em).getTime()}|${atual.vezes ?? 1}` : '';
    const fala = atual ? falaDaSenha(atual.senha, atual.sala, atual.nome ?? null) : '';
    html(res, 200, `Chamada · ${t.painel}`, `<div id="tela" class="${qr ? 'com-qr' : ''}" data-chave="${esc(chave)}" data-falar="${esc(fala)}" data-atualiza="${ATUALIZA_S}">${corpo + qr + atrasos}</div>
<button id="ativarVoz" type="button">Ativar a voz</button>`, false, '', true);
  } catch (e) { next(e); }
});

/**
 * Senha no celular (ADR-588): o QR da senha impressa abre esta página, sem login e sem script. Mostra só a senha, a sala,
 * a situação e, aguardando, quantas pessoas há antes e a espera estimada (fila virtual, ADR-195). Sem nome nem procedimento.
 * Vale para a senha de hoje (e de ontem, para quem abre depois da meia-noite); atualiza a cada 20 s.
 */
export const senhaRouter = express.Router();
const ESTILO_SENHA = `body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f1f5f9;color:#0f172a}
main{max-width:420px;margin:0 auto;padding:24px 18px;text-align:center}.h{font-size:1rem;color:#475569}
.senha{font-size:4.2rem;font-weight:800;letter-spacing:.04em;margin:8px 0}.cx{background:#fff;border-radius:14px;padding:16px;margin:14px 0;box-shadow:0 1px 3px #0002}
.chamado{background:#0f766e;color:#fff}.grande{font-size:1.5rem;font-weight:700}.p{color:#475569;font-size:.95rem}`;
senhaRouter.get('/:codigo', async (req, res, next) => {
  try {
    const pag = (st: number, corpo: string, refresh = true) => res.status(st).type('html').setHeader('Referrer-Policy', 'no-referrer').setHeader('Cache-Control', 'no-store')
      .send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${refresh ? '<meta http-equiv="refresh" content="20">' : ''}
<meta name="robots" content="noindex"><title>Sua senha</title><style>${ESTILO_SENHA}</style></head><body><main>${corpo}</main></body></html>`);
    const cod = req.params.codigo;
    if (!/^[A-Za-z0-9]{16}$/.test(cod)) return pag(404, '<p class="cx">Senha não encontrada.</p>', false);
    const c = await pool.connect();
    let r: { ticket_id: string; tenant_id: string } | undefined;
    try { ({ rows: [r] } = await c.query(`SELECT * FROM queue_ticket_lookup($1)`, [cod])); } finally { c.release(); }
    if (!r) return pag(404, '<p class="cx">Senha não encontrada ou de outro dia. Peça ajuda na recepção.</p>', false);
    const t = await withTenantTx(r.tenant_id, (db) => ch.senhaNoCelular(db, r!.ticket_id), 'senha-celular');
    const hora = new Date().toLocaleTimeString('pt-BR', { timeZone: t.tz, hour: '2-digit', minute: '2-digit' });
    const sit = t.situacao === 'chamado' ? `<div class="cx chamado"><div class="grande">Sua senha foi chamada</div><div>Dirija-se a: <b>${esc(t.local)}</b></div></div>`
      : t.situacao === 'aguardando' ? `<div class="cx"><div class="grande">${t.etapa === 'guiche' ? 'Aguarde o guichê' : `Aguarde: ${esc(t.local)}`}</div>${
        t.a_frente != null ? `<p>${t.a_frente === 0 ? 'Você é o próximo' : `${t.a_frente} ${t.a_frente === 1 ? 'pessoa' : 'pessoas'} antes de você`}${t.previsao_min ? ` · cerca de ${t.previsao_min} min` : ''}</p>` : ''}</div>`
      : t.situacao === 'em_atendimento' || t.situacao === 'concluido' ? '<div class="cx"><div class="grande">Em atendimento</div></div>'
      : t.situacao === 'ausente' ? '<div class="cx"><div class="grande">Você foi chamado e não estava</div><p>Procure a recepção para voltar à fila.</p></div>'
      : '<div class="cx"><div class="grande">Senha encerrada</div><p>Procure a recepção, se precisar.</p></div>';
    pag(200, `<p class="h">${esc(t.hospital)}</p><div class="senha">${esc(t.senha)}</div>${sit}<p class="p">Atualizado às ${esc(hora)}. Acompanhe também a TV da recepção.</p>`,
      ['aguardando', 'chamado'].includes(t.situacao));
  } catch (e) { next(e); }
});
