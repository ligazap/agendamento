/**
 * Link iCal da agenda do profissional (ADR-156): GET /cal/<token>.ics, sem login. O token é localizado por
 * calendar_feed_lookup (SECURITY DEFINER) e o resto roda no contexto do hospital, com RLS.
 */
import express from 'express';
import { conectar, withTenantTx } from '../db.js';
import * as cal from '../services/calendario.js';

export const calRouter = express.Router();

calRouter.get('/:arquivo', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store').setHeader('Referrer-Policy', 'no-referrer').setHeader('X-Robots-Tag', 'noindex');
  try {
    const token = String(req.params.arquivo).replace(/\.ics$/, '');
    const r = await (async () => { const c = await conectar(); try { return await cal.localizar(c, token); } finally { c.release(); } })();
    if (!r) return res.status(404).type('text/plain').send('Link de calendário inválido ou revogado.');
    const corpo = await withTenantTx(r.tenant_id, (db) => cal.ics(db, r.feed_id, r.tenant_id), 'cal.ics');
    if (!corpo) return res.status(404).type('text/plain').send('Link de calendário inválido ou revogado.');
    res.status(200).type('text/calendar; charset=utf-8').setHeader('Content-Disposition', 'inline; filename="agenda.ics"').send(corpo);
  } catch (e) {
    console.error('[cal]', e);
    res.status(500).type('text/plain').send('Não foi possível gerar o calendário.');
  }
});
