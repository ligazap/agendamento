import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api } from './routes/api.js';
import { fhir } from './routes/fhir.js';
import { teleRouter } from './routes/tele.js';
import { calRouter } from './routes/cal.js';
import { portalRouter } from './routes/portal.js';
import { assinarRouter } from './routes/assinar.js';
import { orcamentoRouter } from './routes/orcamento.js';
import { verificarRouter } from './routes/verificar.js';
import { painelRouter, senhaRouter } from './routes/painel.js';
import { totemRouter } from './routes/totem.js';
import { errorHandler } from './middleware/errors.js';
import { pool } from './db.js';
import { login, loginSchema, loginSegundaEtapa, segundaEtapaSchema } from './services/users.js';
import * as sso from './services/sso.js';
import { AppError } from './lib/errors.js';
import { config } from './config.js';

/** Content-Security-Policy do painel. style 'unsafe-inline' só por causa de atributos style= no HTML. */
export const CSP = ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "connect-src 'self'", "font-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');

export function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // anexos digitalizados (ADR-536) e a foto (ADR-535) chegam em base64 (até 2 MB e 300 KB), a planilha a importar (ADR-693, ADR-728) e a foto da ferida (ADR-702); o resto da API segue com 256 KB
  const jsonPadrao = express.json({ limit: '256kb' }), jsonAnexo = express.json({ limit: '3mb' });
  app.use((req, res, next) => (req.method === 'POST' && /^\/api\/v1\/(patients\/[0-9a-f-]{36}\/(anexos|foto)|imports|prices\/import|wounds(\/[0-9a-f-]{36}\/assessments)?)$/.test(req.path) ? jsonAnexo : jsonPadrao)(req, res, next));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    // O painel só carrega scripts próprios (sem inline, sem CDN): um texto malicioso que escape para o HTML não executa.
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // câmera: leitor de código (ADR-365); microfone: ditado por voz (ADR-364/674). Só para o próprio site; o navegador ainda pede a permissão.
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  // Usado pela hospedagem (health check). 503 se o banco não responde, sem derrubar o processo.
  app.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      // versão publicada (ADR-377): a interface compara e avisa quando há uma nova; só o commit curto, nada do hospital
      res.json({ status: 'ok', ts: new Date().toISOString(), versao: (process.env.RENDER_GIT_COMMIT ?? process.env.APP_VERSION ?? 'local').slice(0, 12) });
    } catch {
      res.status(503).json({ status: 'db_indisponivel', ts: new Date().toISOString() });
    }
  });
  // Login por e-mail e senha: única rota da API sem credencial.
  app.post('/api/v1/auth/login', async (req, res, next) => {
    try {
      res.json(await login(loginSchema.parse(req.body), req.ip ?? '', req.header('user-agent') ?? ''));
    } catch (e) { next(e); }
  });
  // Segunda etapa: o desafio que o login devolveu e o código do celular (ADR-695).
  app.post('/api/v1/auth/login/code', async (req, res, next) => {
    try {
      res.json(await loginSegundaEtapa(segundaEtapaSchema.parse(req.body), req.ip ?? '', req.header('user-agent') ?? ''));
    } catch (e) { next(e); }
  });
  // Login pelo provedor do hospital (OIDC): antes da autenticação, como o login por senha.
  const redirectUri = (req: express.Request) => `${process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`}/api/v1/auth/sso/callback`;
  app.post('/api/v1/auth/sso/discover', async (req, res, next) => {
    try { sso.limitarIp(req.ip ?? ''); res.json(await sso.descobrirPorEmail(sso.descobrirSchema.parse(req.body).email)); } catch (e) { next(e); }
  });
  app.get('/api/v1/auth/sso/start', async (req, res) => {
    try { sso.limitarIp(req.ip ?? ''); res.redirect(302, await sso.iniciar(String(req.query.t ?? ''), redirectUri(req), req.query.login_hint ? String(req.query.login_hint) : undefined)); }
    catch (e: any) { res.redirect(302, `/#sso_erro=${encodeURIComponent(e?.message ?? 'Falha no login')}`); }
  });
  app.get('/api/v1/auth/sso/callback', async (req, res) => {
    try {
      const r = await sso.concluir(req.query as any, req.ip ?? '', req.header('user-agent') ?? '');
      // o token vai no fragmento: não aparece em logs de servidor nem no Referer
      res.redirect(302, `/#sso=${r.token}`);
    } catch (e: any) {
      if (!(e instanceof AppError)) console.error('[sso]', e);
      res.redirect(302, `/#sso_erro=${encodeURIComponent(e instanceof AppError ? e.message : 'Falha no login pelo provedor')}`);
    }
  });
  app.use('/api/v1', api);
  app.use('/fhir/R4', fhir);
  app.use('/tele', teleRouter);
  app.use('/cal', calRouter); // link iCal da agenda do profissional (ADR-156)
  app.use('/assinar', assinarRouter); // link de assinatura do paciente (ADR-091)
  app.use('/orcamento', orcamentoRouter); // link do orçamento particular do paciente (ADR-094)
  app.use('/totem', totemRouter); // totem de autoatendimento da recepção (ADR-546): link com token, sem login
  app.use('/senha', senhaRouter); // senha no celular (ADR-588): código do QR, sem login
  app.use('/painel', painelRouter); // TV do painel de chamada (ADR-099): link com token, sem login
  app.use('/verificar', verificarRouter); // conferência pública de atestado e declaração (ADR-096)
  app.use('/portal', portalRouter); // portal do paciente (ADR-090): link pessoal + data de nascimento, sessão por cookie   // link do paciente da teleconsulta (ADR-089): sem login, pelo token
  app.get('/docs/openapi.yaml', (_req, res) => res.sendFile(path.resolve(root, 'docs/openapi.yaml')));
  app.use(express.static(path.resolve(root, 'public')));
  servirAppNovo(app);
  app.use('/api', (_req, res) => res.status(404).json({ erro: { codigo: 'ROTA_INEXISTENTE', mensagem: 'Rota não encontrada' } }));
  app.use(errorHandler);
  return app;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * App React (ADR-224) em /app, ao lado do front atual (que continua em /). O build (`npm run build:web`, rodado no deploy)
 * gera web/dist; sem ele (ambiente local sem build), /app não existe e nada muda. Os arquivos de /app/assets têm hash no
 * nome e ficam em cache por um ano; o index.html nunca fica em cache, então um deploy novo aparece no próximo acesso.
 */
function servirAppNovo(app: express.Express) {
  const dist = path.resolve(root, 'web/dist');
  const indice = path.join(dist, 'index.html');
  if (!fs.existsSync(indice)) return;
  app.use('/app/assets', express.static(path.join(dist, 'assets'), {
    immutable: true, maxAge: '365d',
    setHeaders: (res) => res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'),
  }));
  app.use('/app/assets', (_req, res) => res.status(404).type('text/plain').send('Arquivo não encontrado'));
  // Agendamento embutido na aba "Novo agendamento" do site principal: só esta página pode ficar num iframe, e só do próprio site.
  const embutido = path.join(dist, 'embutido.html');
  if (fs.existsSync(embutido)) {
    app.get('/app/embutido/agendamento', (_req, res) => {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Content-Security-Policy', CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
      res.sendFile(embutido);
    });
  }
  app.use('/app', express.static(dist, { index: false }));
  // Rotas do React Router (/app/agendamento, /app/agenda…): devolve o index.html e o app decide a tela.
  app.get(['/app', '/app/*'], (_req, res) => res.sendFile(indice));
}
