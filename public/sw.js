// Croft — service worker (ADR-360). Só cuida dos arquivos da interface: rede primeiro, cópia local se cair.
// Nunca guarda respostas da API, do portal ou de links públicos: dado de paciente não vai para o cache.
const CACHE = 'croft-interface-v83';
const SHELL = ['/', '/index.html', '/style.css', '/hub.css', '/tema.css', '/agendamento.css', '/visual.css', '/app.js', '/hub.js', '/menu.js',
  '/precos.js', '/estoqueunidades.js', '/comparaunidades.js', '/posoperatorio.js', '/visitadiaria.js', '/trombose.js', '/sepse.js', '/materialcirurgia.js', '/prehabilitacao.js', '/glicemia.js', '/aproveitacc.js', '/reinternacao.js', '/navegacao.js', '/icones.js', '/telas.js', '/tabelas.js', '/pacbusca.js', '/rotulos.js', '/paleta.js', '/preferencias.js', '/recursos.js', '/suporte.js', '/extras.js', '/equipe.js', '/rotina.js', '/servicos.js', '/gestaoadm.js', '/qualidade.js', '/engajamento.js', '/facilidades.js', '/pertences.js', '/voluntariado.js', '/terceiros.js', '/apoiogeral.js', '/rodape.js', '/utilidades.js', '/tabagismo.js', '/acessos.js', '/importar.js', '/duasetapas.js', '/copia.js', '/copiatela.js', '/contingencia.js', '/fichas.js', '/codigo39.js', '/beiraleito.js', '/feridas.js', '/mensagens.js', '/semdesfecho.js', '/recursonegativa.js', '/qualidadevida.js', '/sobrevida.js', '/regulacao.js', '/cuidador.js', '/ligaquimio.js', '/altocusto.js', '/dosequimio.js', '/resultadosler.js', '/frascos.js', '/transferencias.js', '/preparocirurgia.js', '/custopaciente.js', '/servicosocial.js', '/recolhimento.js', '/reabilitacao.js', '/dimensionamento.js', '/unidades.js', '/simulador.js', '/descricao.js', '/producao.js', '/controlados.js', '/encaminhadores.js', '/pep.js', '/manifest.webmanifest',
  '/app-icones/croft-192.png', '/app-icones/croft-512.png'];
const DA_INTERFACE = (url) => url.origin === self.location.origin && (SHELL.includes(url.pathname) || url.pathname.startsWith('/app-icones/'));

self.addEventListener('install', (ev) => { ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (ev) => {
  const url = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || !DA_INTERFACE(url)) return;   // API, portal, /painel, /app…: direto à rede
  ev.respondWith(fetch(ev.request).then((r) => {
    if (r.ok) { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(ev.request, copia)); }
    return r;
  }).catch(() => caches.match(ev.request, { ignoreSearch: true }).then((r) => r ?? caches.match('/'))));
});
// clique na notificação de alerta (ADR-361): volta para a janela do sistema na tela certa
self.addEventListener('notificationclick', (ev) => {
  ev.notification.close();
  const alvo = ev.notification.data?.url ?? '/';
  ev.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const c = cs.find((x) => new URL(x.url).origin === self.location.origin);
    if (c) { c.navigate?.(alvo); return c.focus(); }
    return self.clients.openWindow(alvo);
  }));
});
