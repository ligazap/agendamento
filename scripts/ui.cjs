// Teste de tela (Playwright) do Novo agendamento, da busca de paciente por CPF ou nome e da acessibilidade (ADR-518).
// Roda num banco recém-criado com os dados de demonstração (npm run ui recria o banco), sobe o servidor numa porta própria
// e para no fim. Saída no mesmo formato do e2e: ✔/✘ por verificação e o total na última linha; sai com 1 se algo falhou.
// No CI: depois do e2e (o Chromium é instalado pelo `npx playwright install --with-deps chromium`).
const { spawn } = require('node:child_process');
const { chromium, devices } = require('playwright');
const AXE = require.resolve('axe-core/axe.min.js');

const PORTA = Number(process.env.UI_PORT ?? 3099), URL = `http://localhost:${PORTA}`;
const CHAVE = 'ls_admesp01_demoAdmin2026';
const ANA = '30000000-0000-4000-8000-000000000001', MARIA = { cpf: '52998224725', nome: 'Maria Aparecida da Silva', pr: 'PR-000101' };
let ok = 0, falhas = 0, paginaAtual = null;
const check = (nome, cond, info) => {
  if (cond) { ok++; console.log(`  ✔ ${nome}`); } else { falhas++; console.log(`  ✘ ${nome}`); if (info !== undefined) console.log(`     ${JSON.stringify(info, null, 1)}`); }
};
const secao = (t) => console.log(`\n▶ ${t}`);
// UI_SO=5,6 roda só essas seções (a 1, que prepara a tela, roda sempre)
/** O valor que a tela usa: o campo de paciente mostra o nome e guarda o prontuário (ADR-708). */
const valorDe = (l) => l.evaluate((e) => e.value);
const roda = (n) => !process.env.UI_SO || process.env.UI_SO.split(',').includes(String(n));

async function subirServidor() {
  const srv = spawn('npx', ['tsx', '--env-file-if-exists=.env', 'src/server.ts'], {
    env: { ...process.env, PORT: String(PORTA), RATE_LIMIT_PER_MIN: '100000', FALTA_AUTOMATICA: 'desligada' }, stdio: ['ignore', 'ignore', 'pipe'], detached: true,
  });
  let erro = ''; srv.stderr.on('data', (d) => { erro += d; });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${URL}/health`)).ok) return srv; } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`o servidor não subiu na porta ${PORTA}: ${erro.slice(-500)}`);
}

async function entrar(b, opcoes, inicio) {
  const ctx = await b.newContext({ ...opcoes, bypassCSP: true });   // o axe é injetado na página
  if (inicio) await ctx.addInitScript(inicio);
  const p = await ctx.newPage();
  const erros = [];
  p.on('pageerror', (e) => erros.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_ABORTED/.test(m.text())) erros.push(m.text()); });
  await p.goto(URL);
  await p.evaluate(() => localStorage.setItem('lsTourVisto', '1'));
  await p.reload();
  await p.click('#loginMode').catch(() => {});
  await p.fill('#apiKey', CHAVE);
  await p.click('#loginBtn');
  await p.waitForSelector('#app:not([hidden])', { timeout: 15000 });
  await p.waitForTimeout(800);
  return { p, erros };
}
const abrirAba = async (p, tab) => {
  await p.evaluate((t) => { if (typeof window.irPara === 'function') window.irPara({ tab: t }); else document.querySelector(`#tabs button[data-tab="${t}"]`)?.click(); }, tab);
  await p.waitForTimeout(700);
};

/** Novo agendamento até a grade da Dra. Ana Souza no primeiro dia com vaga. */
async function abrirGrade(p) {
  await abrirAba(p, 'novo');
  if (await p.locator('#nvPacTroca').isVisible().catch(() => false)) { await p.click('#nvPacTroca'); await p.waitForTimeout(300); }
  await p.fill('#nvPacBusca', MARIA.cpf);
  await p.waitForFunction(() => /Maria/.test(document.querySelector('#nvPacNome')?.value ?? document.querySelector('#nvPacNome')?.textContent ?? ''), null, { timeout: 8000 }).catch(() => {});
  await p.selectOption('#nvEsp', { label: 'Oncologia Clínica' });
  await p.waitForTimeout(1500);
  await p.fill('#nvProfTxt', 'ana souza');
  await p.press('#nvProfTxt', 'Enter');
  await p.waitForTimeout(2500);
  // com mais de uma agenda da médica (primeira consulta, retorno, parecer), a recepção abre pelo card dela
  if (!(await p.locator('.aa-grade-dia').count())) { await p.locator('#nvCards [data-aa-v]').first().click().catch(() => {}); await p.waitForTimeout(2000); }
  // no fim do mês não sobra vaga: a recepção passa para o seguinte
  if (!(await p.locator('.aa-grade-dia').count()) && !(await p.locator('#nvCal button.aa-dia.is-vaga').count())) {
    await p.click('#nvMesProx'); await p.waitForTimeout(2500);
    if (!(await p.locator('.aa-grade-dia').count())) { await p.locator('#nvCards [data-aa-v]').first().click().catch(() => {}); await p.waitForTimeout(2000); }
  }
  // e vai para o primeiro dia com horário livre
  if (!(await p.locator('.aa-grade-dia [data-aa-h]').count())) {
    const dia = p.locator('#nvCal button.aa-dia.is-vaga:not(.is-sel)').first();
    if (await dia.count()) { await dia.click(); await p.waitForTimeout(2000); }
  }
  await p.waitForSelector('.aa-grade-dia', { timeout: 10000 }).catch(() => {});
}

async function axe(p, seletor) {
  await p.addScriptTag({ path: AXE });
  return p.evaluate(async (sel) => {
    const r = await window.axe.run(sel, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return r.violations.map((v) => {
      // contraste: agrupa por par de cores (texto/fundo) para mostrar o que corrigir
      const pares = [...new Map(v.nodes.map((x) => { const d = x.any[0]?.data ?? {}; return [`${d.fgColor}/${d.bgColor}`, `${d.fgColor} em ${d.bgColor} (${d.contrastRatio}:1, precisa ${d.expectedContrastRatio}) ex.: ${x.target.join(' ')}`]; })).values()];
      return { id: v.id, impacto: v.impact, n: v.nodes.length, alvo: v.id === 'color-contrast' ? pares : v.nodes.slice(0, 3).map((x) => x.target.join(' ')), ajuda: v.help };
    });
  }, seletor);
}

(async () => {
  const srv = await subirServidor();
  const b = await chromium.launch();
  try {
    // ------------------------------------------------------------------ computador
    secao('1. Novo agendamento (ADR-516/517)');
    const { p, erros } = await entrar(b, { viewport: { width: 1440, height: 1000 } });
    paginaAtual = p;
    await abrirAba(p, 'novo');
    await p.fill('#nvPacBusca', MARIA.cpf);
    await p.waitForTimeout(1800);
    const nomePac = await p.locator('#nvPacNome').evaluate((e) => e.value ?? e.textContent);
    check('CPF completo escolhe o paciente sem Enter', nomePac === MARIA.nome, nomePac);
    await p.click('#nvPacTroca').catch(() => {});
    await p.fill('#nvPacBusca', 'Maria Apa');
    await p.waitForTimeout(1300);
    check('o nome mostra a lista sem escolher sozinho', (await p.locator('#nvPacRes .pick').count()) >= 1);
    await p.fill('#nvPacBusca', MARIA.pr);
    await p.press('#nvPacBusca', 'Enter');
    await p.waitForTimeout(1300);
    check('o prontuário também acha o paciente (terceira opção, ADR-708)', (await p.locator('#nvPacNome').evaluate((e) => e.value ?? e.textContent)) === MARIA.nome);
    await p.click('#nvPacTroca').catch(() => {});
    check('consulta sem o filtro "Tipo de consulta"', await p.locator('#nvProcWrap').isHidden());
    await p.selectOption('#nvTipo', 'exame'); await p.waitForTimeout(400);
    check('exame mostra o campo Exame', await p.locator('#nvProcWrap').isVisible());
    await p.selectOption('#nvTipo', 'consulta'); await p.waitForTimeout(400);
    check('o médico é um campo de texto (a lista fica escondida)', (await p.locator('#nvProfTxt').isVisible()) && (await p.locator('#nvProf').isHidden()));
    check('Encaixe, Chegou sem agendamento e Jornada são botões com ícone', (await p.locator('.aa-extra .aa-icobtn svg').count()) === 3);
    await abrirGrade(p);
    check('o nome digitado (sem acento e minúsculo) escolhe a Dra. Ana Souza', (await p.inputValue('#nvProf')) === ANA, await p.inputValue('#nvProf'));
    check('sem a tabela das agendas', (await p.locator('#searchResult .aa-tabela').count()) === 0);
    check('a grade do médico aparece', (await p.locator('.aa-grade-dia .aa-gd-t').count()) === 1);
    const cards = await p.locator('#nvCards').innerText().catch(() => '');
    check('"Médicos que atendem no dia" lista a Dra. Ana Souza (a lista não se perde ao redesenhar a tela)', /Ana Souza/.test(cards), cards.slice(0, 120));
    const rol = await p.$eval('.aa-gd-tab', (e) => e.scrollWidth - e.clientWidth).catch(() => -1);
    check('a grade cabe em 1440 px sem rolagem lateral', rol === 0, rol);
    check('a grade tem horários para agendar', (await p.locator('.aa-grade-dia [data-aa-h]').count()) > 0);
    await p.locator('.aa-grade-dia [data-aa-h]').first().click();
    await p.waitForTimeout(800);
    check('"Agendar" abre a confirmação', (await p.locator('dialog[open]').count()) === 1);
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    await p.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));

    if (roda(2)) {
    secao('2. Acessibilidade do Novo agendamento (axe, WCAG 2.1 AA)');
    for (const tema of ['claro', 'escuro']) {
      await p.evaluate((t) => { document.documentElement.dataset.tema = t; }, tema);
      await p.waitForTimeout(300);
      const v = await axe(p, '#tab-novo');
      check(`tema ${tema}: sem problema de acessibilidade grave ou crítico`, !v.some((x) => ['serious', 'critical'].includes(x.impacto)), v);
      check(`tema ${tema}: sem nenhum problema de acessibilidade`, v.length === 0, v);
    }
    await p.evaluate(() => { document.documentElement.dataset.tema = 'claro'; });

    const dup = await p.evaluate(() => { const c = {}; document.querySelectorAll('[id]').forEach((e) => { c[e.id] = (c[e.id] ?? 0) + 1; }); return Object.keys(c).filter((k) => c[k] > 1); });
    check('nenhum id repetido na página (cada tela lê o próprio campo)', dup.length === 0, dup);

    }
    if (roda(3)) {
    secao('3. Paciente por CPF ou nome em todas as telas (ADR-516)');
    const restos = await p.$$eval('input[placeholder]', (x) => x.filter((i) => /prontu/i.test(i.placeholder) && !/comiss/i.test(i.placeholder)).map((i) => `${i.id || i.name}: ${i.placeholder}`));
    check('nenhum texto de ajuda pede o prontuário', restos.length === 0, restos);
    const campos = await p.$$eval('input[data-pb="busca"]', (x) => x.map((i) => ({ id: i.id, tab: i.closest('section.tab')?.id?.replace(/^tab-/, '') ?? null })));
    const semAba = [], semLista = [], semValor = [];
    for (const c of campos) {
      if (!c.id || !c.tab) { semAba.push(c.id || '(sem id)'); continue; }
      await abrirAba(p, c.tab);
      const el = p.locator(`#${c.id}`);
      if (!(await el.isVisible().catch(() => false))) {
        // campo num bloco recolhido (details) ou numa sub-aba: abre o caminho até ele
        await p.evaluate((id) => {
          let n = document.getElementById(id);
          while (n) { if (n.tagName === 'DETAILS') n.open = true; if (n.hidden && !n.matches('section.tab')) n.hidden = false; n = n.parentElement; }
        }, c.id);
        await p.waitForTimeout(200);
      }
      if (!(await el.isVisible().catch(() => false))) { semAba.push(`${c.tab}#${c.id}`); continue; }
      await el.fill('Maria Apa');
      await p.waitForTimeout(900);
      if (!(await p.locator('#pbLista [data-pb]').count())) { semLista.push(`${c.tab}#${c.id}`); continue; }
      await el.press('ArrowDown'); await el.press('Enter');
      await p.waitForTimeout(500);
      const valor = await valorDe(el);
      if (valor !== MARIA.pr) semValor.push(`${c.tab}#${c.id}=${valor}`);
      await p.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
      await el.fill('').catch(() => {});
    }
    console.log(`     ${campos.length} campos de busca nas telas`);
    check('todos os campos de busca estão numa tela que abre', semAba.length === 0, semAba);
    check('em todos, o nome mostra a lista de pacientes', semLista.length === 0, semLista);
    check('em todos, escolher preenche o prontuário', semValor.length === 0, semValor);
    // diálogos (ask) que pedem o paciente: os botões que os abrem
    const dialogos = ['lgCons'];
    for (const id of dialogos) {
      await abrirAba(p, await p.evaluate((i) => document.getElementById(i)?.closest('section.tab')?.id?.replace(/^tab-/, ''), id));
      await p.click(`#${id}`);
      await p.waitForTimeout(600);
      const c = p.locator('dialog[open] input[name="prontuario"]');
      await c.fill('Maria Apa'); await p.waitForTimeout(1000);
      await c.press('ArrowDown'); await c.press('Enter'); await p.waitForTimeout(400);
      check(`diálogo de #${id}: a lista aparece por cima e preenche o prontuário sem fechar`, (await valorDe(c)) === MARIA.pr && (await p.locator('dialog[open]').count()) === 1, await valorDe(c));
      await p.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
    }
    await abrirAba(p, 'pacientes');
    await p.click('#pacNovo'); await p.waitForTimeout(600);
    check('o Prontuário do cadastro do paciente não vira busca', (await p.getAttribute('#modalBody input[name="prontuario"]', 'data-pb')) === 'nao');
    await p.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
    check('nenhum erro no console (computador)', erros.length === 0, erros);

    }
    if (roda(5)) {
    secao('5. Recepção pela grade do médico: agendar, confirmar, check-in, realizado, falta e cancelar');
    const modalOk = async () => {
      // preenche o que for obrigatório no diálogo (justificativas, motivo) e confirma
      await p.evaluate(() => document.querySelectorAll('#modalBody [required]').forEach((e) => {
        if (e.tagName === 'SELECT') { if (!e.value) e.selectedIndex = Math.min(1, e.options.length - 1); } else if (!e.value) e.value = 'Teste de tela';
      }));
      const sel = p.locator('#modalBody select[name="motivo_id"]');
      if (await sel.count()) await sel.selectOption({ index: 1 }).catch(() => {});
      await p.click('#modalOk'); await p.waitForTimeout(1200);
    };
    const fecharDialogos = async () => { await p.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close())); await p.waitForTimeout(300); };
    // cada agendamento é achado pelo protocolo (um atendimento "Atendido" libera o horário, que pode ganhar outra linha)
    const linha = (proto) => p.locator('.aa-gd-t tbody tr').filter({ hasText: proto }).first();
    const situacao = async (hora) => (await linha(hora).locator('.aa-pill').first().innerText().catch(() => '')).trim();
    let detalhe = null;   // o detalhe que abre depois de agendar (ADR-679)
    const agendar = async () => {
      await p.waitForSelector('.aa-grade-dia [data-aa-h]', { timeout: 8000 }).catch(async () => {
        if (process.env.UI_SHOT) await p.screenshot({ path: `${process.env.UI_SHOT}/sem-horario.png`, fullPage: true });
        throw new Error('nenhum horário livre na grade para agendar');
      });
      const b = p.locator('.aa-grade-dia [data-aa-h]').first();
      const hora = (await b.getAttribute('aria-label')).replace('Agendar às ', '');
      await b.click(); await p.waitForTimeout(800);
      await modalOk();
      for (let i = 0; i < 2 && await p.locator('#modal[open] #modalOk:visible').count(); i++) await modalOk();   // "Marcar mesmo assim?"
      detalhe = await p.evaluate(() => ({ link: document.querySelector('#saPortalLink')?.value ?? '', msg: document.querySelector('#modalBody pre.wa')?.textContent ?? '',
        vaza: (document.querySelector('#modalBody pre.wa')?.scrollWidth ?? 0) > (document.querySelector('#modalBody pre.wa')?.clientWidth ?? 0) }));
      if (process.env.UI_SHOT) await p.screenshot({ path: `${process.env.UI_SHOT}/detalhe-agendamento.png` });
      await fecharDialogos();
      await p.waitForTimeout(1500);
      const nova = p.locator('.aa-gd-t tbody tr').filter({ has: p.locator(`td:first-child b:text-is("${hora}")`) }).filter({ has: p.locator('.aa-pill', { hasText: /^Agendado$/ }) }).last();
      return (await nova.locator('td:nth-child(3) small').first().innerText().catch(() => hora)).trim();
    };
    const acao = async (hora, rotulo) => {
      await linha(hora).locator('.aa-menu summary').click(); await p.waitForTimeout(300);
      await linha(hora).locator('.aa-menu-lista button', { hasText: rotulo }).click(); await p.waitForTimeout(900);
      if (await p.locator('#modal[open] #modalOk:visible').count()) await modalOk();
      await fecharDialogos();
      await p.waitForTimeout(1500);
    };
    await abrirGrade(p);
    const h1 = await agendar();
    check('o detalhe do agendamento mostra o link do portal, e a mensagem leva o mesmo link', /\/portal\/l\/[\w-]+$/.test(detalhe.link) && detalhe.msg.includes(detalhe.link) && !detalhe.vaza, detalhe);
    check(`agendar (${h1}): a linha vira "Agendado" com o paciente`, (await situacao(h1)) === 'Agendado' && /Maria/.test(await linha(h1).innerText()), await situacao(h1));
    await acao(h1, 'Confirmar');
    check('Confirmar: "Confirmado"', (await situacao(h1)) === 'Confirmado', await situacao(h1));
    await acao(h1, 'Check-in');
    check('Check-in: "Em atendimento"', (await situacao(h1)) === 'Em atendimento', await situacao(h1));
    // "Realizado" só a partir do dia do atendimento (ADR-520): a grade pode abrir num dia futuro, se o de hoje não tiver vaga
    const hoje = await p.locator('#nvCal button.aa-dia.is-sel.is-hoje').count() > 0;
    await acao(h1, 'Realizado');
    if (hoje) check('Realizado: "Atendido"', (await situacao(h1)) === 'Atendido', await situacao(h1));
    else check('Realizado num dia futuro: recusado com aviso e o agendamento segue "Em atendimento"', (await situacao(h1)) === 'Em atendimento'
      && /dia do atendimento/.test(await p.locator('#toast').innerText()), [await situacao(h1), await p.locator('#toast').innerText()]);
    const h2 = await agendar();
    await acao(h2, 'Falta');
    check(`Falta (${h2}): "Faltou"`, (await situacao(h2)) === 'Faltou', await situacao(h2));
    const h3 = await agendar();
    check(`segundo agendamento (${h3})`, (await situacao(h3)) === 'Agendado', await situacao(h3));
    await acao(h3, 'Cancelar');
    check('Cancelar: o agendamento sai da grade (o horário fica livre)', (await linha(h3).count()) === 0, await situacao(h3));
    check('nenhum erro no console na recepção', erros.filter((e) => !/422/.test(e)).length === 0, erros);

    }
    if (roda(6)) {
    secao('6. Todas as telas: acessibilidade (claro: WCAG 2.1 AA; escuro: contraste) e ids repetidos criados pelo JS');
    const [parte, de] = (process.env.UI_PARTE ?? '0/1').split('/').map(Number);   // UI_PARTE=0/4: um quarto das telas, para rodar em paralelo
    const telas = (await p.$$eval('#tabs button[data-tab]', (x) => [...new Set(x.map((b) => b.dataset.tab))])).filter((_, n) => n % de === parte);
    await p.addScriptTag({ path: AXE });
    const probl = { claro: {}, escuro: {} }, dupTela = {};
    for (const tema of ['claro', 'escuro'].filter((x) => !process.env.UI_TEMA || x === process.env.UI_TEMA)) {
      await p.evaluate((t) => { document.documentElement.dataset.tema = t; }, tema);
      for (const t of telas) {
        if (process.env.UI_DEBUG) console.log(`     … ${tema} ${t}`);
        await p.evaluate((x) => document.querySelector(`#tabs button[data-tab="${x}"]`).click(), t);
        await p.waitForTimeout(250);
        const r = await p.evaluate(async ({ x, tema }) => {
          const sec = document.querySelector(`#tab-${x}`);
          if (!sec || sec.hidden) return null;
          const c = {}; document.querySelectorAll('[id]').forEach((e) => { c[e.id] = (c[e.id] ?? 0) + 1; });
          const o = tema === 'claro' ? { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } } : { runOnly: { type: 'rule', values: ['color-contrast'] } };
          const v = await window.axe.run(sec, { ...o, resultTypes: ['violations'] });
          return { dup: Object.keys(c).filter((k) => c[k] > 1), v: v.violations.map((y) => `${y.id}: ${y.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`) };
        }, { x: t, tema });
        if (!r) continue;
        if (r.v.length) probl[tema][t] = r.v;
        if (r.dup.length) dupTela[t] = r.dup;
      }
    }
    await p.evaluate(() => { document.documentElement.dataset.tema = 'claro'; });
    console.log(`     ${telas.length} telas`);
    const so = process.env.UI_TEMA;   // no CI, um job por tema (ADR-522)
    if (so !== 'escuro') check('tema claro: nenhuma tela com problema de acessibilidade (WCAG 2.1 AA)', !Object.keys(probl.claro).length, probl.claro);
    if (so !== 'claro') check('tema escuro: nenhuma tela com problema de contraste', !Object.keys(probl.escuro).length, probl.escuro);
    check('nenhum id repetido depois de abrir cada tela', !Object.keys(dupTela).length, dupTela);

    }
    if (roda(7)) {
    secao('7. Celular (iPhone 13)');
    const cel = await entrar(b, { ...devices['iPhone 13'] });
    await abrirGrade(cel.p);
    const larg = await cel.p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    check('a página cabe na largura da tela', larg[0] <= larg[1], larg);
    check('a grade vira blocos', (await cel.p.$eval('.aa-gd-t tbody tr', (t) => getComputedStyle(t).display).catch(() => '')) === 'grid');
    const lg = await cel.p.evaluate(() => [Math.round(document.querySelector('.aa-gd-t').getBoundingClientRect().width), innerWidth]);
    check('a grade ocupa a largura da tela (uma coluna só)', lg[0] >= lg[1] * 0.75, lg);
    const menu = cel.p.locator('.aa-menu summary').first();
    if (await menu.count()) { await menu.click(); await cel.p.waitForTimeout(300); check('o menu Ações abre', (await cel.p.locator('.aa-menu[open]').count()) === 1); }
    check('nenhum erro no console (celular)', cel.erros.length === 0, cel.erros);
    }
    if (roda(11)) {
    secao('11. Ditado por voz e documentos do prontuário com o paciente (ADR-674)');
    const ctx = await b.newContext({ bypassCSP: true, viewport: { width: 1280, height: 900 } });
    // o reconhecedor de mentira imita o Chrome: recusa a transcrição local sem o pacote de português e encerra sozinho no silêncio
    await ctx.addInitScript(() => {
      localStorage.setItem('lsTourVisto', '1'); localStorage.setItem('lsDitado', 'sim');
      window.__recs = [];
      class Falso {
        static async available() { throw new Error('não chamar: derruba a página em alguns navegadores'); }
        constructor() { this.processLocally = false; window.__recs.push(this); }
        start() { setTimeout(() => { if (this.processLocally) { this.onerror?.({ error: 'language-not-supported' }); this.onend?.(); } else this.onstart?.(); }, 10); }
        stop() { setTimeout(() => this.onend?.(), 10); }
        dizer(t, final) { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: final })] }); }
      }
      window.SpeechRecognition = Falso; window.webkitSpeechRecognition = Falso;
    });
    const p = await ctx.newPage(); paginaAtual = p;
    const erros = []; p.on('pageerror', (e) => erros.push(String(e)));
    const resp = await p.goto(URL);
    check('a página pode usar o microfone (Permissions-Policy)', /microphone=\(self\)/.test(resp.headers()['permissions-policy'] ?? '')
      && await p.evaluate(() => document.featurePolicy?.allowsFeature('microphone') ?? true), resp.headers()['permissions-policy']);
    await p.click('#loginMode'); await p.fill('#apiKey', CHAVE); await p.click('#loginBtn');
    await p.waitForSelector('#app:not([hidden])', { timeout: 15000 }); await p.waitForTimeout(800);
    await abrirAba(p, 'prontuario');
    await p.fill('#ppProntuario', 'PR-000104'); await p.click('#ppBuscar');
    await p.waitForSelector('#ppCab [data-pp-doc]', { timeout: 8000 });
    check('atendimentos anteriores mostra o realizado', /realizado/i.test(await p.textContent('#ppLinha')), await p.textContent('#ppLinha'));

    await p.click('#ppEvoluir'); await p.waitForSelector('dialog[open] [name="modelo"]'); await p.click('#modalOk');
    await p.waitForSelector('dialog[open] [name="objetivo"]'); await p.waitForTimeout(300);
    const mic = (n) => p.locator(`dialog[open] textarea[name="${n}"] + .dit-btn`), campo = (n) => p.locator(`dialog[open] textarea[name="${n}"]`);
    const fala = (t, f) => p.evaluate(([x, y]) => window.__recs.at(-1).dizer(x, y), [t, f]);
    await campo('objetivo').fill('Exame:');
    await mic('objetivo').click(); await p.waitForTimeout(150);
    await fala('bom estado', false);
    check('ditado: o texto aparece enquanto a pessoa fala', (await campo('objetivo').inputValue()) === 'Exame: bom estado', await campo('objetivo').inputValue());
    await fala('bom estado geral', true);
    await p.evaluate(() => window.__recs.at(-1).onend()); await p.waitForTimeout(100);   // silêncio: o navegador encerra
    await fala('sem dor', true);
    check('ditado: continua depois do silêncio sem perder o que foi dito', (await campo('objetivo').inputValue()) === 'Exame: bom estado geral sem dor', await campo('objetivo').inputValue());
    await campo('objetivo').press('End'); await campo('objetivo').pressSequentially('.');
    await fala('afebril', true);
    check('ditado: o que se digita no meio não é apagado', (await campo('objetivo').inputValue()) === 'Exame: bom estado geral sem dor. afebril', await campo('objetivo').inputValue());
    await mic('plano').click(); await p.waitForTimeout(150);
    await fala('retorno em trinta dias', true);
    check('ditado: outro campo recebe a fala com um clique', /retorno em trinta dias$/.test(await campo('plano').inputValue()) && !/trinta/.test(await campo('objetivo').inputValue())
      && (await p.locator('dialog[open] .dit-btn.gravando').count()) === 1);
    await p.evaluate(() => { const r = window.__recs.at(-1); r.onerror({ error: 'not-allowed' }); r.onend(); });
    check('ditado: microfone bloqueado mostra o motivo', /bloqueado/.test(await p.textContent('dialog[open] textarea[name="plano"] ~ .dit-aviso')) && (await p.locator('.dit-btn.gravando').count()) === 0);
    await mic('plano').click(); await p.waitForTimeout(100);
    await p.evaluate(() => document.querySelector('#modal').close()); await p.waitForTimeout(150);
    check('ditado: fechar a janela desliga o microfone', (await p.locator('.dit-btn.gravando').count()) === 0);

    const DOCS = [['atestados', 'mdAtestado', 'mdBusca'], ['receitas', 'rxNova', 'rxBusca'], ['pedidosexame', 'pxNovo', 'pxBusca'], ['encaminhamentos', 'ecNovo', 'ecBusca'],
      ['relmedicos', 'rmNovo', 'rmBusca'], ['sumarios', 'sumNovo', 'sumBusca']];
    const ruins = [];
    // ADR-680: cada documento abre em outra guia; a do prontuário fica como estava
    const emGuia = async (de, sel) => { const [g] = await Promise.all([de.waitForEvent('popup', { timeout: 8000 }), de.click(sel)]); g.on('pageerror', (e) => erros.push(String(e))); return g; };
    for (const [tab, novo, busca] of DOCS) {
      const g = await emGuia(p, `#ppCab [data-pp-doc="${tab}"]`); await g.waitForSelector(`#tab-${tab} .doc-pac`, { timeout: 15000 }); await g.waitForTimeout(400);
      const faixa = await g.textContent(`#tab-${tab} .doc-pac`), q = await valorDe(g.locator(`#${busca}`));
      await g.click(`#${novo}`); await g.waitForSelector('dialog[open] [name="protocolo"]');
      const prot = await g.locator('dialog[open] select[name="protocolo"]').inputValue().catch(() => '');
      const quem = await g.textContent('#modalBody');
      if (!/Pedro Henrique/.test(faixa) || q !== 'PR-000104' || !prot || !/Pedro Henrique/.test(quem)) ruins.push({ tab, faixa, q, prot });
      if (process.env.UI_SHOT && tab === 'receitas') await g.screenshot({ path: `${process.env.UI_SHOT}/doc-receita.png` });
      await g.evaluate(() => document.querySelector('#modal').close());
      if (process.env.UI_SHOT && tab === 'receitas') await g.screenshot({ path: `${process.env.UI_SHOT}/doc-faixa.png` });
      if (await p.locator('#tab-prontuario').isHidden() || !/Pedro Henrique/.test(await p.textContent('#ppCab'))) ruins.push({ tab, origem: 'saiu do prontuário' });
      if (tab === 'receitas') {
        await g.reload(); await g.waitForSelector(`#tab-${tab} .doc-pac`, { timeout: 15000 });
        const antes = ctx.pages().length; await p.click(`#ppCab [data-pp-doc="${tab}"]`); await p.waitForTimeout(500);
        check('F5 mantém o paciente na guia; clicar de novo usa a guia já aberta', ctx.pages().length === antes && /Pedro Henrique/.test(await g.textContent(`#tab-${tab} .doc-pac`)), [antes, ctx.pages().length]);
      }
      await Promise.all([g.waitForEvent('close', { timeout: 5000 }), g.click(`#tab-${tab} [data-doc-voltar]`).catch(() => {})]).catch(() => ruins.push({ tab, voltar: 'a guia não fechou' }));
      await p.waitForSelector('#ppCab [data-pp-doc]'); await p.waitForTimeout(300);
      if (!/Pedro Henrique/.test(await p.textContent('#ppCab'))) ruins.push({ tab, voltar: 'perdeu o paciente' });
    }
    check('os 6 documentos abrem em nova guia com o paciente e o atendimento, e voltam ao prontuário dele', !ruins.length, ruins);

    // pelo menu, o consultório e o prontuário abrem na mesma guia (ADR-708)
    await abrirAba(p, 'novo'); const guias = ctx.pages().length;
    for (const aba of ['consultorio', 'prontuario']) {
      await p.evaluate((a) => document.querySelectorAll('#tabs details.nav-group').forEach((d) => { d.open = !!d.querySelector(`[data-aba="${a}"]`); }), aba);
      await p.click(`#tabs .nav-item[data-aba="${aba}"]`); await p.waitForSelector(`#tab-${aba}:not([hidden])`, { timeout: 8000 }); await p.waitForTimeout(300);
    }
    check('menu: consultório e prontuário abrem na mesma guia', ctx.pages().length === guias, [guias, ctx.pages().length]);

    // navegador bloqueou a guia: abre aqui mesmo, como antes
    await abrirAba(p, 'prontuario'); await p.waitForSelector('#ppCab [data-pp-doc]');
    await p.evaluate(() => { window.open = () => null; });
    await p.click('#ppCab [data-pp-doc="receitas"]'); await p.waitForSelector('#tab-receitas .doc-pac');
    check('guia bloqueada pelo navegador: o documento abre na mesma tela', /Pedro Henrique/.test(await p.textContent('#tab-receitas .doc-pac')));
    await abrirAba(p, 'prontuario'); await abrirAba(p, 'receitas');
    check('aberta pelo menu, a tela começa sem paciente', (await p.locator('#tab-receitas .doc-pac').count()) === 0 && (await p.inputValue('#rxBusca')) === '');
    check('nenhum erro na página (ditado e documentos)', !erros.length, erros);
    await ctx.close();
    }

    if (roda(12)) {
    secao('12. Alergias e interações, quimioterapia oral e anestesia (ADR-675 a 677)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1280, height: 900 } }); paginaAtual = q;
    const H = { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' };
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: H, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const preencher = async (campos) => {
      await q.waitForSelector('dialog[open] #modalOk:visible');
      for (const [n, v] of Object.entries(campos)) {
        const c = q.locator(`dialog[open] [name="${n}"]`);
        if (Array.isArray(v)) for (const o of v) await q.check(`dialog[open] [data-checks="${n}"] input[value="${o}"]`);
        else if (await c.evaluate((e) => e.tagName) === 'SELECT') await c.selectOption(v); else await c.fill(v);
      }
    };
    const ok1 = async (campos = {}) => { await preencher(campos); await q.click('#modalOk'); await q.waitForTimeout(700); };
    const foto = async (n) => { if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/${n}.png` }); };
    const eh = (d) => new Date(Date.now() - d * 3600000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

    // regras da farmácia
    await abrirAba(q, 'segprescricao');
    await q.click('#sgpSug'); await ok1();
    const linha = (t) => q.locator('#sgpList tr', { hasText: t });
    await linha('Opioides').filter({ hasText: 'Benzodiazepínicos' }).locator('[data-sgp-val]').click(); await q.waitForTimeout(500);
    await q.selectOption('#sgpVer', 'grupos'); await q.waitForTimeout(500);
    for (const g of ['Opioides', 'Benzodiazepínicos', 'Penicilinas']) { await linha(g).first().locator('[data-sgp-val]').click(); await q.waitForTimeout(500); }
    check('farmácia carrega as sugestões em revisão e valida uma a uma', /validada/.test(await linha('Penicilinas').first().textContent()) && /em revisão/.test(await linha('Sulfas').first().textContent()));
    await foto('seg-grupos');

    // receita com alergia cruzada: alerta, desistência e justificativa
    await http('POST', '/records/allergies', { prontuario: 'PR-000104', substancia: 'Penicilina', categoria: 'medicamento', reacao: 'Urticária', gravidade: 'grave' });
    await abrirAba(q, 'prontuario'); await q.fill('#ppProntuario', 'PR-000104'); await q.click('#ppBuscar');
    await q.waitForSelector('#ppCab [data-pp-doc="receitas"]'); await q.evaluate(() => { window.open = () => null; }); await q.click('#ppCab [data-pp-doc="receitas"]'); await q.waitForSelector('#tab-receitas .doc-pac'); await q.waitForTimeout(400);
    // o atendimento da demonstração é antigo: a receita só sai no dia, então a API é simulada até o alerta
    let corpo = null;
    await q.route('**/api/v1/prescriptions', async (r) => {
      if (r.request().method() !== 'POST') return r.continue();
      corpo = r.request().postDataJSON();
      if (!corpo.justificativa_alerta) return r.fulfill({ status: 409, json: { erro: { codigo: 'ALERTA_DE_PRESCRICAO', mensagem: 'ALERGIA', detalhes: { alertas: [{ tipo: 'alergia', exige: true, texto: 'ALERGIA a Penicilina <b>x</b>' }] } } } });
      return r.fulfill({ status: 201, json: { id: '00000000-0000-4000-8000-000000000000', codigo: 'REC-UI', alertas: [] } });
    });
    await q.route('**/prescriptions/*/print', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' }));
    const receitar = async () => { await q.click('#rxNova'); await ok1({ itens: 'Amoxicilina 500 mg; 21 cápsulas; 1 cápsula de 8 em 8 horas; oral; 7' }); };
    await receitar();
    const alerta = await q.locator('dialog[open]').innerHTML().catch(() => '');
    await foto('receita-alerta');
    await q.evaluate(() => document.querySelector('#modal').close()); await q.waitForTimeout(300);
    check('receita com alergia mostra o alerta (escapado) e, ao fechar, não emite', /ALERGIA a Penicilina &lt;b&gt;/.test(alerta) && corpo && !corpo.justificativa_alerta);
    await receitar(); await ok1({ j: 'Teste de alergia negativo em 2025' });
    check('com justificativa, a receita segue', corpo?.justificativa_alerta === 'Teste de alergia negativo em 2025', corpo);
    await q.unroute('**/api/v1/prescriptions'); await q.unroute('**/prescriptions/*/print');

    // prescrição de horário: o servidor de verdade
    const ordem = async (m) => { await abrirAba(q, 'aprazamento'); await q.click('#vzNova'); await ok1({ pront: 'PR-000104' }); await ok1({ m, d: '500 mg', ini: eh(0), pr: 'Dr. Tela' }); };
    await ordem('Amoxicilina');
    const cruz = await q.locator('dialog[open]').textContent().catch(() => '');
    await ok1({ j: 'Teste de alergia negativo em 2025' });
    check('prescrição de horário: alergia cruzada pede justificativa, que aparece na lista', /mesmo grupo \(Penicilinas\)/.test(cruz) && /Justificativa: Teste de alergia negativo/.test(await q.textContent('#vzList')), cruz);
    await foto('aprazamento-justificado');

    // quimioterapia oral
    await abrirAba(q, 'quimiooral'); await q.click('#qorNovo');
    await ok1({ pr: 'PR-000104', med: 'Capecitabina', mg: '500', un: '3', dd: '2', on: '14', cy: '21', n: '6' });
    await q.click('#qorList [data-qor-ent]');
    await ok1({ l: 'CAP-UI', v: new Date(Date.now() + 200 * 864e5).toISOString().slice(0, 10), ok: ['sim'] });
    check('quimioterapia oral: tratamento aberto e ciclo 1 entregue, com 84 comprimidos', /1\/6: 84/.test(await q.textContent('#qorList')) && /Contar a sobra/.test(await q.textContent('#qorList')), await q.textContent('#qorList'));
    await q.click('#qorList [data-qor-ver]'); await q.waitForSelector('dialog[open]');
    check('histórico com a entrega e as duas ligações', /lote CAP-UI/.test(await q.textContent('#modalBody')) && (await q.locator('#modalBody table').nth(1).locator('tbody tr').count()) === 2);
    await foto('quimio-oral'); await q.evaluate(() => document.querySelector('#modal').close());

    // anestesia: a cirurgia da demonstração, da avaliação à alta
    const dia = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    let cir = null, dc = null;
    for (let n = -5; n < 20 && !cir; n++) { dc = dia(n); cir = (await http('GET', `/anesthesia?data=${dc}`)).itens?.find((c) => c.status_mapa !== 'suspenso' && c.etapa === 'sem_avaliacao'); }
    if (!cir) {   // a demonstração não traz cirurgia: agenda uma
      const v = (await http('GET', `/availability?tipo=cirurgia&procedimento_codigo=30602238-MAST&cpf=${MARIA.cpf}&data_inicio=${dia(1)}&data_fim=${dia(15)}&limite=1`)).resultados?.[0]?.slots?.[0];
      await http('POST', '/appointments', { slot_token: v?.slot_token, paciente: { cpf: MARIA.cpf }, guia: { numero: 'G-UI12', senha: 'S-UI12' }, cirurgia: { anestesia: 'geral', lateralidade: 'esquerda', equipe: [{ profissional_id: '30000000-0000-4000-8000-000000000005', papel: 'anestesista' }] } });
      dc = new Date(v?.inicio ?? Date.now()).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }); cir = (await http('GET', `/anesthesia?data=${dc}`)).itens?.[0];
    }
    const anm = (a) => q.locator(`#anmList [data-anm="${a}"][data-anm-id="${cir?.id}"]`);
    const recarregar = async () => { await q.click('#anmRefresh'); await q.waitForTimeout(600); };
    await abrirAba(q, 'anestesia'); await q.fill('#anmData', dc); await q.dispatchEvent('#anmData', 'change'); await q.waitForTimeout(700);
    await anm('avaliar').click(); await ok1({ asa: '2', pe: '70', al: '165', ma: '2', ok: ['al', 'co'] });
    check('anestesia: avaliação registrada (ASA 2)', /ASA 2/.test(await q.textContent('#anmList')), await q.textContent('#anmList'));
    await http('PATCH', `/appointments/${(await http('GET', `/surgeries/map?data=${dc}`)).salas.flatMap((s) => s.cirurgias).find((c) => c.id === cir.id).agendamento_id}/status`, { status: 'em_atendimento' });
    await http('POST', `/surgeries/${cir.id}/safe-surgery`, { fase: 'sign_in', itens: (await http('GET', '/safe-surgery')).fases.sign_in.itens.map((i) => i.id) });
    await recarregar(); await anm('iniciar').click(); await ok1({ v: 'tubo_orotraqueal', s: eh(10), l: eh(3) });
    await anm('sinais').click(); await ok1({ pas: '120', pad: '70', fc: '72', spo2: '99' });
    await anm('droga').click(); await ok1({ nome: 'Propofol', dose: '140 mg' });
    await anm('ver').click(); await q.waitForSelector('dialog[open]');
    check('ficha com sinais e droga', /PA 120\/70/.test(await q.textContent('#modalBody')) && /Propofol 140 mg IV/.test(await q.textContent('#modalBody')), await q.textContent('#modalBody'));
    await foto('anestesia-ficha'); await q.evaluate(() => document.querySelector('#modal').close());
    await anm('encerrar').click(); await ok1();
    await http('PATCH', `/surgeries/${cir.id}/rpa`); await recarregar();
    await anm('aldrete').click(); await foto('aldrete'); await ok1();
    await anm('alta').click(); await ok1();
    check('Aldrete 10 e alta da recuperação', /Aldrete 10/.test(await q.textContent('#anmList')) && /alta da recuperação/.test(await q.textContent('#anmList')), await q.textContent('#anmList'));
    await foto('anestesia');
    const graves = [];
    for (const t of ['segprescricao', 'quimiooral', 'anestesia']) { await abrirAba(q, t); await q.addScriptTag({ path: AXE }); graves.push(...await q.evaluate(async (x) => (await window.axe.run(document.querySelector(`#tab-${x}`), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })).violations.map((v) => `${x}: ${v.id} ${v.nodes[0].target}`), t)); }
    check('as 3 telas sem problema de acessibilidade (axe)', !graves.length, graves);
    // o 409 do alerta aparece no console do navegador como recurso que falhou: é o esperado
    const ruins = erros.filter((e) => !/409/.test(e));
    check('nenhum erro na página (3 módulos)', !ruins.length, ruins);
    await q.context().close(); paginaAtual = p;
    }

    if (roda(13)) {
    secao('13. Agenda da semana, legendas, caixa por período e consultório (ADR-682 a 685)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q;
    const H = { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' };
    const http = async (m, c, corpo, h = {}) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { ...H, ...h }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n) => { if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, fullPage: true }); };
    const consulta = (await http('GET', '/catalog')).procedimentos.find((x) => x.tipo === 'consulta' && x.subtipo === 'primeira_consulta' && x.especialidade === 'ONC_CLIN');
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), fim = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    const av = await http('GET', `/availability?tipo=consulta&procedimento_id=${consulta.id}&profissional_id=${ANA}&data_inicio=${hoje}&data_fim=${fim}&limite=40&max_por_dia=3`);
    let ag = null;
    for (const v of (av.resultados?.[0]?.slots ?? []).slice(3, 12)) { ag = await http('POST', '/appointments', { slot_token: v.slot_token, paciente: { telefone: '+5511999990001' } }, { 'idempotency-key': `ui13-${v.inicio}` }); if (ag.id) break; }
    const dia = ag?.id ? new Date(ag.inicio).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) : hoje;
    check('preparo: um agendamento da Dra. Ana', !!ag?.id, [av.erro, ag]);

    await abrirAba(q, 'legendas'); await q.click('#lgNova');
    await q.fill('dialog[open] [name="nome"]', 'Trazer exames'); await q.selectOption('dialog[open] [name="cor"]', 'laranja'); await q.click('#modalOk'); await q.waitForTimeout(600);
    check('legenda criada aparece na lista', /Trazer exames/.test(await q.locator('#lgLista').textContent()));

    const semana = async () => { await abrirAba(q, 'agendasemana'); await q.fill('#asDia', dia); await q.dispatchEvent('#asDia', 'change'); await q.selectOption('#asProf', ANA); await q.waitForTimeout(900); };
    await semana();
    const card = q.locator(`#asLista [data-as-ver="${ag?.id}"]`);
    check('semana com 7 dias e o paciente com o nome curto', await q.locator('#asLista .as-dia').count() === 7 && /Maria S\./.test(await card.textContent().catch(() => '')), await q.locator('#asLista').textContent().catch(() => ''));
    await foto('semana');
    await q.uncheck('#asOcup'); check('sem "Agendados", só os livres', await card.count() === 0 && await q.locator('#asLista [data-as-livre]').count() > 0); await q.check('#asOcup');
    await card.click(); await q.waitForSelector('dialog[open]'); check('clique no paciente abre os detalhes', (await q.locator('dialog[open]').textContent()).includes(ag.protocolo)); await q.evaluate(() => document.querySelector('dialog[open]').close());
    const v1 = await axe(q, '#tab-agendasemana'); check('acessibilidade: agenda da semana', !v1.length, v1);

    await q.locator(`#asLista [data-as-livre][data-as-dia="${dia}"]:not([disabled])`).first().click(); await q.waitForSelector('.aa-grade-dia', { timeout: 10000 }).catch(() => {}); await q.waitForTimeout(1500);
    check('horário livre abre a agenda do profissional naquele dia', await q.locator('#tab-novo').isVisible() && /Ana/.test(await q.locator('#nvGradeTit').textContent().catch(() => '')) && (await q.locator('.aa-gd-cab .sub').textContent().catch(() => '')).includes(dia.split('-').reverse().join('/')), await q.locator('#nvHorarios').textContent().catch(() => ''));
    const linhaMaria = q.locator('.aa-gd-t tbody tr', { hasText: ag.protocolo }).first();   // a consulta de 40 min ocupa 2 linhas de 20
    await linhaMaria.locator('.aa-menu summary').click(); await linhaMaria.locator('[data-act="label"]').click(); await q.waitForSelector('dialog[open] [name="legenda"]'); await q.click('#modalOk'); await q.waitForTimeout(2000);
    check('legenda posta pelo menu Ações', /Trazer exames/.test(await linhaMaria.textContent()));
    await q.fill('#gfNome', 'maria'); await q.waitForTimeout(200);
    const visiveis = () => q.locator('.aa-gd-t tbody tr:visible').count(), total = await q.locator('.aa-gd-t tbody tr').count();
    const nNome = await visiveis(); await q.fill('#gfNome', ''); await q.selectOption('#gfSit', 'livre'); const nLivre = await visiveis(); await q.selectOption('#gfSit', '');
    await q.selectOption('#gfLeg', { label: 'Trazer exames' }); const nLeg = await visiveis(), aviso = await q.locator('#gfTotal').textContent(); await foto('grade-filtros'); await q.selectOption('#gfLeg', '');
    check('filtros por paciente, situação e legenda, com a contagem', nNome >= 1 && nNome < total && nLivre >= 1 && nLivre < total && nLeg >= 1 && nLeg < total && aviso === `${nLeg} de ${total} horários` && await visiveis() === total, { nNome, nLivre, nLeg, total, aviso });
    const v2 = await axe(q, '.aa-grade-dia'); check('acessibilidade: agenda com filtros e legenda', !v2.length, v2);

    const cx = await http('POST', '/cash/registers', { nome: 'Caixa UI 13' }), cxId = cx.caixas?.find((c) => c.nome === 'Caixa UI 13')?.id ?? cx.id, tu = await http('POST', '/cash/sessions', { caixa_id: cxId, troco: 100 });
    await http('POST', `/cash/sessions/${tu.id}/withdrawal`, { valor: 30, destino: 'Cofre da tesouraria' });
    await abrirAba(q, 'caixaperiodo'); await q.waitForFunction((c) => document.querySelector('#cxpTurnos')?.textContent.includes(c), tu.codigo).catch(() => {});
    check('caixa por período: turno e sangria', /30,00/.test(await q.locator('#cxpResumo').textContent()) && /Cofre da tesouraria/.test(await q.locator('#cxpGaveta').textContent()) && (await q.locator('#cxpTurnos').textContent()).includes(tu.codigo), await q.locator('#cxpResumo').textContent());
    await foto('caixa-periodo');
    const v3 = await axe(q, '#tab-caixaperiodo'); check('acessibilidade: caixa por período', !v3.length, v3);

    // consultório: a senha é simulada (a demonstração não tem fila), para conferir a chamada e o cronômetro
    const senha = (s, x = {}) => ({ id: '00000000-0000-4000-8000-00000000000a', senha: 'N013', situacao: s, paciente: { nome: MARIA.nome, prontuario: MARIA.pr }, agendamento: { id: ag.id, protocolo: ag.protocolo, inicio: ag.inicio, procedimento: 'Consulta' }, sala: { id: 'sala-1', nome: 'Consultório 1' }, espera_min: 12, guiche: null, chamada: null, inicio_atendimento_em: null, ...x });
    let estado = senha('aguardando');
    await q.route('**/api/v1/queue', (r) => r.fulfill({ status: 200, json: { senhas: [estado] } }));
    await q.route('**/api/v1/queue/tickets/*/call', (r) => { estado = senha('chamado', { chamada: { sala: 'Consultório 1' } }); return r.fulfill({ status: 200, json: estado }); });
    await q.route('**/api/v1/queue/tickets/*/open', (r) => { estado = senha('em_atendimento', { inicio_atendimento_em: new Date(Date.now() - 65e3).toISOString() }); return r.fulfill({ status: 200, json: estado }); });
    await abrirAba(q, 'consultorio'); await q.click('#cmFila [data-cm-chamar]'); await q.waitForTimeout(500);
    check('consultório: chama quem espera pela própria tela', /Chamar de novo/.test(await q.locator('#cmFila').textContent()));
    await q.click('#cmFila [data-cm-abrir]'); await q.waitForSelector('#cmTempo'); const t1 = await q.locator('#cmTempo').textContent(); await q.waitForTimeout(1300); const t2 = await q.locator('#cmTempo').textContent();
    check('tempo de atendimento conta do início e avança', /^00:01:\d\d$/.test(t1) && t2 > t1, [t1, t2]);
    check('ao abrir a ficha, a fila passa a "em atendimento"', /1em atendimento/.test(await q.locator('#cmGeral').textContent()), await q.locator('#cmGeral').textContent());
    await foto('consultorio');
    const v4 = await axe(q, '#tab-consultorio'); check('acessibilidade: consultório', !v4.length, v4);
    check('sem erro no console', !erros.length, erros);
    }
    if (roda(14)) {
    secao('14. Ações em lote, repetir em outros dias, transferência entre caixas e central de ajuda (ADR-686 a 689)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q;
    const H = { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' };
    const http = async (m, c, corpo, h = {}) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { ...H, ...h }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n) => { if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/${n}.png` }); };
    const consulta = (await http('GET', '/catalog')).procedimentos.find((x) => x.tipo === 'consulta' && x.subtipo === 'primeira_consulta' && x.especialidade === 'ONC_CLIN');
    const dd = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const slots = (await http('GET', `/availability?tipo=consulta&procedimento_id=${consulta.id}&profissional_id=${ANA}&data_inicio=${dd(1)}&data_fim=${dd(30)}&limite=60&max_por_dia=6`)).resultados?.[0]?.slots ?? [];
    const diaDe = (v) => new Date(v.inicio).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), ags = [];
    // pacientes próprios e um dia sem ninguém: as outras seções rodam no mesmo banco e já marcaram horários
    let dia = null;
    for (const d of [...new Set(slots.map(diaDe))]) if (slots.filter((v) => diaDe(v) === d).length >= 4 && !(await http('GET', `/schedule-day?dia=${d}&profissional_id=${ANA}`)).prestadores?.[0]?.totais.ocupadas) { dia = d; break; }
    const doDia = slots.filter((v) => diaDe(v) === dia);
    for (const [i, pac] of [{ cpf: '11144477735', telefone: '+5511988814001', nome: 'Lote Tela Um', data_nascimento: '1970-01-01' }, { cpf: '12345678909', telefone: '+5511988814002', nome: 'Lote Tela Dois', data_nascimento: '1972-02-02' }].entries()) ags.push(await http('POST', '/appointments', { slot_token: doDia[i * 2]?.slot_token, paciente: pac, aceita_particular: true }, { 'idempotency-key': `ui14-${i}` }));
    check('preparo: dois agendamentos no mesmo dia', ags.every((a) => a.id), ags.map((a) => a.erro ?? a.protocolo));

    const abrirDia = async () => {
      await abrirAba(q, 'agendasemana'); await q.fill('#asDia', dia); await q.dispatchEvent('#asDia', 'change'); await q.selectOption('#asProf', ANA); await q.waitForTimeout(900);
      await q.locator(`#asLista [data-as-livre][data-as-dia="${dia}"]:not([disabled])`).first().click(); await q.waitForSelector('.aa-grade-dia', { timeout: 10000 }).catch(() => {}); await q.waitForTimeout(1500);
    };
    await abrirDia(); await q.waitForFunction((ps) => ps.every((p) => document.querySelector('.aa-gd-t')?.textContent.includes(p)), ags.map((a) => a.protocolo)).catch(() => {});
    const linha = (i) => q.locator('.aa-gd-t tbody tr', { hasText: ags[i].protocolo }).first();
    check('caixa de seleção só em quem dá para agir', await q.locator('.aa-marca').count() === 2 && await q.locator('#gfLote').isHidden());
    await q.check('#gfTodos'); check('"Selecionar todos" mostra as ações e a quantidade', await q.locator('#gfLote').isVisible() && /2 selecionado/.test(await q.locator('#gfQtd').textContent()) && await q.locator('[data-lote="falta"]').count() === 0);
    await foto('lote');
    const v1 = await axe(q, '.aa-grade-dia'); check('acessibilidade: grade com seleção', !v1.length, v1);
    await q.fill('#gfNome', ags[0].protocolo); await q.waitForTimeout(200);
    check('o que o filtro esconde sai da seleção', /1 selecionado/.test(await q.locator('#gfQtd').textContent())); await q.fill('#gfNome', '');
    await q.check('#gfTodos'); await q.click('[data-lote="confirmar"]'); await q.waitForSelector('dialog[open] #modalOk:visible'); await q.click('#modalOk'); await q.waitForTimeout(2500);
    check('confirma os dois de uma vez', /Confirmado/.test(await linha(0).textContent()) && /Confirmado/.test(await linha(1).textContent()));

    await linha(0).locator('.aa-menu summary').click(); await linha(0).locator('[data-act="replicate"]').click(); await q.waitForSelector('dialog[open] [name="modo"]');
    await q.selectOption('[name="modo"]', 'semanal'); await q.selectOption('[name="vezes"]', '2'); await q.click('#modalOk'); await q.waitForSelector('dialog[open] [data-checks="dias"]', { timeout: 15000 });
    check('mostra os horários livres antes de marcar', await q.locator('[data-checks="dias"] input').count() >= 1 && /às \d\d:\d\d/.test(await q.locator('[data-checks="dias"]').textContent()));
    await foto('repetir');
    const v2 = await axe(q, '#modal'); check('acessibilidade: repetir em outros dias', !v2.length, v2);
    const marcados = await q.locator('[data-checks="dias"] input:checked').count(); await q.selectOption('[name="avisar"]', 'nao'); await q.click('#modalOk');
    await q.waitForFunction(() => /Agendamentos criados/.test(document.querySelector('#modal')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
    check('cria os agendamentos e lista os protocolos', marcados >= 1 && ((await q.locator('#modalBody').textContent()).match(/ONC-\d{4}-\d+/g) ?? []).length === marcados, await q.locator('#modalBody').textContent());
    await q.click('#modalOk'); await q.waitForTimeout(1200);

    // cancelar em lote, com motivo
    await linha(1).locator('.aa-marca').check(); await q.click('[data-lote="cancelar"]'); await q.waitForSelector('dialog[open] [name="motivo"]');
    await q.fill('dialog[open] [name="motivo"]', 'Pedido do paciente'); await q.click('#modalOk'); await q.waitForTimeout(2500);
    check('cancela o selecionado e mantém o outro', (await http('GET', `/appointments/${ags[1].id}`)).status === 'cancelado' && (await http('GET', `/appointments/${ags[0].id}`)).status === 'confirmado');
    if (await q.locator('#modal[open]').count()) await q.click('#modalOk');

    // transferência: o outro operador é simulado (a demonstração entra com uma chave só)
    const cx = await http('POST', '/cash/registers', { nome: 'Caixa UI 14' }); await http('POST', '/cash/sessions', { caixa_id: cx.caixas.find((c) => c.nome === 'Caixa UI 14').id, troco: 100 });
    const tf = (x = {}) => ({ id: '00000000-0000-4000-8000-0000000000aa', valor: 50, observacao: 'Reforço de troco', situacao: 'pendente', de: { turno: 'CX-1', caixa: 'Guichê 2', operador: 'Outra pessoa' }, para: { turno: 'CX-2', caixa: 'Caixa UI 14', operador: 'Admin' }, enviada: { em: new Date().toISOString(), por: 'Outra pessoa' }, resolucao: null, posso_receber: true, posso_cancelar: false, ...x });
    let pend = [tf()], enviado = null, recebido = false;
    await q.route('**/api/v1/cash/transfers', (r) => r.fulfill({ status: 200, json: { pendentes: pend, destinos: [{ turno_id: '00000000-0000-4000-8000-0000000000bb', codigo: 'CX-1', caixa: 'Guichê 2', operador: 'Outra pessoa' }] } }));
    await q.route('**/api/v1/cash/transfers/*/receive', (r) => { recebido = true; pend = []; return r.fulfill({ status: 200, json: tf({ situacao: 'recebida' }) }); });
    await q.route('**/api/v1/cash/sessions/*/transfer', (r) => { enviado = r.request().postDataJSON(); return r.fulfill({ status: 201, json: tf() }); });
    await abrirAba(q, 'tesouraria'); await q.waitForSelector('#cxTransf [data-cxt="receive"]');
    await foto('transferencia'); const v3 = await axe(q, '#tab-tesouraria'); check('acessibilidade: caixa com transferência pendente', !v3.length, v3);
    await q.click('#cxTransf [data-cxt="receive"]'); await q.waitForSelector('dialog[open] #modalOk:visible'); await q.click('#modalOk'); await q.waitForTimeout(900);
    check('confirmar o recebimento tira a pendência da tela', recebido && !(await q.locator('#cxTransf').textContent()).trim());
    await q.click('#cxTransferir'); await q.fill('dialog[open] [name="valor"]', '12.50'); await q.fill('dialog[open] [name="observacao"]', 'Troco para o guichê'); await q.click('#modalOk'); await q.waitForTimeout(700);
    check('envia para o caixa escolhido', enviado?.valor === 12.5 && /bb$/.test(enviado.destino_turno_id), enviado);

    await q.click('.user-linha'); await q.click('#ajudaBtn'); await q.waitForSelector('#spCentral[open]');
    const cen = await q.locator('#spCentral').textContent();
    check('central de ajuda reúne ajuda, novidades, relatos, chamado e status', ['Ajuda desta tela', 'Novidades', 'Relatar um problema', 'Meus relatos', 'Abrir chamado interno', 'Status do sistema'].every((t) => cen.includes(t)), cen);
    await foto('central'); const v4 = await axe(q, '#spCentral'); check('acessibilidade: central de ajuda', !v4.length, v4);
    await q.click('[data-central="meusrelatos"]'); await q.waitForSelector('#spMeusRelatos[open]'); await q.waitForTimeout(500);
    check('abre os meus relatos', /ainda não relatou/.test(await q.locator('#spMeusRelatos').textContent()));
    check('sem erro no console', !erros.length, erros);
    }
    if (roda(15)) {
    secao('15. Reabrir turno de caixa e baixa retroativa (ADR-690 e 691)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q;
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n) => { if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/${n}.png` }); };
    const meu = (await http('GET', '/cash/mine')).turno;
    if (meu) await http('POST', `/cash/sessions/${meu.id}/close`, { dinheiro: 0, pix: 0, cartao: 0, justificativa: 'Fechado para o teste de tela' });
    const cx = (await http('POST', '/cash/registers', { nome: 'Caixa UI 15' })).caixas.find((c) => c.nome === 'Caixa UI 15');
    const t = await http('POST', '/cash/sessions', { caixa_id: cx.id, troco: 100 }); await http('POST', `/cash/sessions/${t.id}/close`, { dinheiro: 90, pix: 0, cartao: 0, justificativa: 'Faltaram dez reais na gaveta' });
    await abrirAba(q, 'tesouraria'); await q.waitForSelector(`[data-cx-reabrir="${t.id}"]`);
    await q.click(`[data-cx-reabrir="${t.id}"]`); await q.fill('dialog[open] [name="motivo"]', 'Contagem feita errada'); await foto('reabrir'); await q.click('#modalOk'); await q.waitForSelector('#cxMeu .notice');
    check('turno reaberto volta ao operador, com o motivo na tela', /Contagem feita errada/.test(await q.locator('#cxMeu .notice').textContent()) && !/Contagem anterior/.test(await q.locator('#cxMeu .notice').textContent()));
    await foto('reaberto'); const v1 = await axe(q, '#tab-tesouraria'); check('acessibilidade: caixa com turno reaberto', !v1.length, v1);
    await http('POST', `/cash/sessions/${t.id}/close`, { dinheiro: 100, pix: 0, cartao: 0 }); await q.click('#cxRefresh'); await q.waitForSelector(`[data-cx-reabrir="${t.id}"]`); await q.click(`[data-cx-ver="${t.id}"]`); await q.waitForSelector('dialog[open] .notice');
    check('depois de fechar, a contagem anterior aparece no turno', /Contagem anterior: Dinheiro R\$\s90,00/.test(await q.locator('#modalBody').textContent())); await q.click('#modalOk');

    await abrirAba(q, 'financeiro'); await q.selectOption('#finStatus', 'particular_pendente'); await q.click('#finRefresh'); await q.waitForSelector('#finList [data-baixa]');
    const id = await q.locator('#finList [data-baixa]').first().getAttribute('data-baixa');
    await q.click(`[data-baixa="${id}"]`); await q.fill('dialog[open] [name="motivo"]', 'PIX recebido e não lançado'); await foto('baixa'); const v2 = await axe(q, '#modal'); check('acessibilidade: baixa retroativa', !v2.length, v2);
    await q.click('#modalOk'); await q.waitForSelector(`[data-baixa="${id}"]`, { state: 'detached' });
    await q.selectOption('#finStatus', 'particular_pago'); await q.click('#finRefresh'); await q.waitForSelector(`[data-baixa-undo="${id}"]`);
    const lin = await q.locator('#finList tbody tr', { has: q.locator(`[data-baixa-undo="${id}"]`) }).textContent();
    check('o pagamento mostra a data, quem registrou e o motivo', /baixa retroativa de \d\d\/\d\d\/\d{4}, por .*PIX recebido e não lançado/.test(lin), lin); await foto('baixada');
    await q.click(`[data-baixa-undo="${id}"]`); await q.fill('dialog[open] [name="motivo"]', 'Paciente errado, desfazer'); await q.click('#modalOk'); await q.waitForSelector(`[data-baixa-undo="${id}"]`, { state: 'detached' });
    check('desfazer devolve a conta para pendente', (await http('GET', '/financial?status=particular_pendente')).registros.some((f) => f.id === id));
    check('sem erro no console', !erros.length, erros);
    }
    if (roda(16)) {
    secao('16. Acessos ao prontuário, importação por planilha e encaminhadores (ADR-692 a 694)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(10_000);
    const http = async (m, c, corpo, tk = CHAVE) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { ...(tk ? { authorization: `Bearer ${tk}` } : {}), 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n) => { if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/${n}.png` }); };
    const cpf = (n) => { const x = String(n).padStart(9, '0'), dv = (s) => { const r = ([...s].reduce((a, c, i) => a + Number(c) * (s.length + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r; }, d = dv(x); return x + d + dv(x + d); };
    // uma planilha do Excel de verdade: zip comprimido, textos compartilhados e data em número
    const xlsx = (linhas) => {
      const zlib = require('zlib'), txt = [], ref = (i) => String.fromCharCode(65 + i), x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const folha = linhas.map((l, r) => `<row r="${r + 1}">${l.map((v, c) => (v === '' ? '' : typeof v === 'number' ? `<c r="${ref(c)}${r + 1}"><v>${v}</v></c>` : `<c r="${ref(c)}${r + 1}" t="s"><v>${txt.push(v) - 1}</v></c>`)).join('')}</row>`).join('');
      const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', arq = {
        'xl/workbook.xml': `<workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="P" sheetId="1" r:id="rId7"/></sheets></workbook>`,
        'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Target="worksheets/folha.xml"/></Relationships>',
        'xl/worksheets/folha.xml': `<worksheet ${ns}><sheetData>${folha}</sheetData></worksheet>`, 'xl/sharedStrings.xml': `<sst ${ns}>${txt.map((t) => `<si><t>${x(t)}</t></si>`).join('')}</sst>` };
      const loc = [], cen = []; let em = 0;
      for (const [n, c] of Object.entries(arq)) {
        const d = zlib.deflateRawSync(Buffer.from(c)), nome = Buffer.from(n), h = Buffer.alloc(30), k = Buffer.alloc(46);
        h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(d.length, 18); h.writeUInt16LE(nome.length, 26);
        k.writeUInt32LE(0x02014b50, 0); k.writeUInt16LE(8, 10); k.writeUInt32LE(d.length, 20); k.writeUInt16LE(nome.length, 28); k.writeUInt32LE(em, 42);
        loc.push(h, nome, d); cen.push(k, nome); em += 30 + nome.length + d.length;
      }
      const cd = Buffer.concat(cen), f = Buffer.alloc(22); f.writeUInt32LE(0x06054b50, 0); f.writeUInt16LE(4, 8); f.writeUInt16LE(4, 10); f.writeUInt32LE(cd.length, 12); f.writeUInt32LE(em, 16);
      return Buffer.concat([...loc, cd, f]);
    };

    await abrirAba(q, 'importar');
    const cab = ['Nome', 'CPF', 'Nascimento', 'Telefone', 'Prontuário'], v0 = await axe(q, '#tab-importar'); check('acessibilidade: importar por planilha', !v0.length, v0);
    await q.setInputFiles('#iplArq', { name: 'pacientes.xlsx', mimeType: 'application/octet-stream', buffer: xlsx([cab, ['Planilha Um & Cia', cpf(16000001), 25601, 11986450016, 'UI16A'], ['', '', '', '', ''], ['Data Ruim', cpf(16000002), '40/01/1970', '11986450016', '']]) });
    await q.click('#iplEnviar'); await q.waitForSelector('#iplConfirmar');
    const tx = await q.locator('#iplLinhas').textContent();
    check('planilha do Excel lida e conferida, com o erro na linha certa', /Planilha Um & Cia/.test(tx) && /02\/02\/1970/.test(tx) && /data inválida/.test(tx) && /1 linha/.test(await q.locator('#iplConfirmar').textContent()), tx);
    await foto('importar'); const v1 = await axe(q, '#tab-importar'); check('acessibilidade: conferência da planilha', !v1.length, v1);
    q.once('dialog', (d) => d.accept()); await q.click('#iplConfirmar'); await q.waitForFunction(() => /concluída/.test(document.querySelector('#iplLote h3')?.textContent ?? ''));
    const novo = (await http('GET', '/patients?busca=Planilha%20Um')).pacientes.find((x) => x.prontuario === 'UI16A');
    check('depois do OK, o paciente está cadastrado', novo?.cpf === cpf(16000001) && novo.data_nascimento === '1970-02-02', novo);
    await q.setInputFiles('#iplArq', { name: 'antigo.csv', mimeType: 'text/csv', buffer: Buffer.from(`Nome;CPF;Nascimento;Telefone\r\n"João; da Conceição";${cpf(16000003)};01/05/1960;11986450016\r\nPlanilha Um & Cia;${cpf(16000004)};02/02/1970;11986450016\r\n`, 'latin1') });
    await q.click('#iplEnviar'); await q.waitForSelector('[data-ipl-av]');
    check('CSV antigo com acento e aspas; a parecida só entra se for marcada', /João; da Conceição/.test(await q.locator('#iplLinhas').textContent()) && /1 linha/.test(await q.locator('#iplConfirmar').textContent())
      && (await q.check('[data-ipl-av]'), /2 linha/.test(await q.locator('#iplConfirmar').textContent()))); await foto('importar-parecida');
    q.once('dialog', (d) => d.accept()); await q.click('#iplCancelar'); await q.waitForFunction(() => /cancelada/.test(document.querySelector('#iplLote h3')?.textContent ?? ''));

    await abrirAba(q, 'encaminhadores'); await q.click('#mzNovo');
    for (const [k, v] of [['nome', 'Dra. Encaminha UI'], ['numero', '160016'], ['uf', 'SP'], ['especialidade', 'Ginecologia']]) await q.fill(`#modal [name="${k}"]`, v);
    await foto('encaminhador-novo'); await q.click('#modalOk'); await q.waitForFunction(() => /Encaminha UI/.test(document.querySelector('#mzLista').textContent));
    await q.evaluate((id) => { sessionStorage.setItem('lsFichaPac', id); document.querySelector('#tabs button[data-tab="fichapac"]').click(); }, novo.id);
    await q.click('.fp-mais summary'); await q.click('#fpEncam'); await q.fill('#modal [name="motivo"]', 'Avaliação de nódulo'); await foto('encaminhado'); await q.click('#modalOk');
    await q.waitForFunction(() => /Encaminhado por/.test(document.querySelector('#fpRoot').textContent)); check('a ficha mostra quem encaminhou', /Dra\. Encaminha UI, em/.test(await q.locator('#fpRoot').textContent()));
    await abrirAba(q, 'encaminhadores'); await q.click('[data-mz-pac]'); await q.waitForSelector('[data-mz-ce]');
    check('relatório por encaminhador com os pacientes', /Planilha Um & Cia/.test(await q.locator('#mzEnc').textContent())); await foto('encaminhadores'); const v2 = await axe(q, '#tab-encaminhadores'); check('acessibilidade: encaminhadores', !v2.length, v2);

    const u = await http('POST', '/users', { nome: 'Pessoa Ui Dezesseis', email: 'ui16@hospital.test', papel: 'admin' }), senha = 'TelaNova2026x';
    const t0 = (await http('POST', '/auth/login', { email: 'ui16@hospital.test', senha: u.senha_provisoria }, '')).token; await http('POST', '/auth/password', { senha_atual: u.senha_provisoria, nova_senha: senha }, t0);
    await q.evaluate((k) => sessionStorage.setItem('ligasystemKey', k), t0); erros.length = 0; await q.reload(); await q.waitForSelector('#app:not([hidden])'); await q.waitForTimeout(800);
    check('recarregar a página numa destas telas não dá erro', !(await q.locator('.toast.err, .toast.erro').count()) && !/Cannot read/.test(await q.locator('body').innerText()) && /Encaminha UI/.test(await q.locator('#mzLista').textContent()));
    await abrirAba(q, 'prontuario'); await q.fill('#ppProntuario', 'UI16A'); await q.keyboard.press('Enter'); await q.waitForSelector('#modal[open] [name="descricao"]', { timeout: 8000 });
    await foto('justificar'); const v3 = await axe(q, '#modal'); check('acessibilidade: pedido do motivo', !v3.length, v3);
    await q.fill('#modal [name="descricao"]', 'Conferir a importação da planilha'); await q.click('#modalOk'); await q.waitForFunction(() => /Planilha Um/.test(document.querySelector('#ppCab').textContent));
    check('sem vínculo, o prontuário pede o motivo uma vez e abre', !(await q.locator('#modal').evaluate((d) => d.open)));
    await abrirAba(q, 'acessospep'); await q.waitForFunction(() => /Conferir a importação da planilha/.test(document.querySelector('#axLista').textContent));
    check('o acesso aparece na consulta, com o motivo', /Pessoa Ui Dezesseis/.test(await q.locator('#axLista').textContent())); await foto('acessos');
    const v4 = await axe(q, '#tab-acessospep'); check('acessibilidade: acessos ao prontuário', !v4.length, v4);
    check('sem erro no console (fora o 428 do motivo)', !erros.filter((e) => !/428/.test(e)).length, erros);
    }
    if (roda(17)) {
    secao('17. Login em duas etapas, cópia de segurança e plano para queda de internet (ADR-695 a 697)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 }, acceptDownloads: true }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const crypto = require('crypto'), fs = require('fs'), hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const http = async (m, c, corpo, tk = CHAVE) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { ...(tk ? { authorization: `Bearer ${tk}` } : {}), 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n) => { if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/${n}.png` }); };
    const totp = (seg, d = 0) => { const bits = [...seg].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join(''), n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + d));
      const h = crypto.createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2)))).update(n).digest(); return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0'); };
    const senha = 'TelaDuas2026x', email = 'ui17@hospital.test', FRASE = 'frase da cópia ui17';
    const u = await http('POST', '/users', { nome: 'Admin Ui Dezessete', email, papel: 'admin' }), t0 = (await http('POST', '/auth/login', { email, senha: u.senha_provisoria }, '')).token;
    await http('POST', '/auth/password', { senha_atual: u.senha_provisoria, nova_senha: senha }, t0);
    const login = async () => { await q.evaluate(() => sessionStorage.clear()); await q.reload(); await q.waitForSelector('#login:not([hidden])'); await q.fill('#loginEmail', email); await q.fill('#loginPass', senha); await q.click('#loginBtn'); };
    const cadastrar = async (d) => {
      await q.fill('#mfSenha', senha); await q.click('#mfForm button'); await q.waitForSelector('.mf-qr img');
      const seg = (await q.locator('#mfChave').textContent()).replace(/\s/g, ''); await foto('mfa-qr'); const v = await axe(q, '#mfScreen'); check('acessibilidade: cadastro das duas etapas', !v.length, v);
      check('o QR aparece de verdade', await q.locator('.mf-qr img').evaluate((i) => i.complete && i.naturalWidth > 0));
      await q.fill('#mfCod', totp(seg, d)); await q.click('#mfForm button'); await q.waitForSelector('#mfCodigos'); return seg; };
    await login(); await q.waitForSelector('#app:not([hidden])'); check('sem duas etapas, o login segue igual', true);
    await q.click('[aria-controls="userMenu"]'); await q.click('#contaBtn summary'); await q.click('#contaBtn [data-a="duasetapas"]'); await q.waitForSelector('#mfSenha'); await foto('mfa-inicio');
    await q.fill('#mfSenha', 'errada'); await q.click('#mfForm button'); await q.waitForFunction(() => /incorreta/.test(document.querySelector('#mfErro').textContent)); check('senha errada avisa e continua na tela', true);
    const seg = await cadastrar(-1), codigos = (await q.locator('#mfCodigos').textContent()).trim().split('\n'); await foto('mfa-codigos');
    check('os códigos de recuperação aparecem e só conclui depois de guardar', codigos.length === 8 && await q.locator('#mfFim').isDisabled());
    await q.check('#mfGuardei'); await q.click('#mfFim'); await q.waitForSelector('#app:not([hidden])');
    await login(); await q.waitForSelector('#codForm:not([hidden])'); await foto('mfa-login'); const vl = await axe(q, '#login'); check('acessibilidade: código no login', !vl.length, vl);
    await q.fill('#codNum', '12'); await q.click('#codBtn'); await q.waitForFunction(() => /6 números/.test(document.querySelector('#codErro').textContent));
    await q.fill('#codNum', totp(seg)); await q.click('#codBtn'); await q.waitForSelector('#app:not([hidden])'); check('login com o código do celular', true);

    await abrirAba(q, 'usuarios'); await q.waitForSelector('#mfPolForm'); await foto('mfa-exigencia'); const vu = await axe(q, '#mfPolitica'); check('acessibilidade: exigência', !vu.length, vu);
    check('a lista de usuários mostra quem usa', /duas etapas ativas/.test(await q.locator('#userList').textContent()));
    await q.selectOption('#mfExigir', 'todos'); q.once('dialog', (d) => d.accept()); await q.click('#mfPolForm button'); await q.waitForFunction(() => /Alterado por/.test(document.querySelector('#mfPolitica').textContent));
    const u2 = await http('POST', '/users', { nome: 'Recepção Ui Dezessete', email: 'ui17b@hospital.test', papel: 'recepcao' }), t2 = (await http('POST', '/auth/login', { email: 'ui17b@hospital.test', senha: u2.senha_provisoria }, '')).token;
    await http('POST', '/auth/password', { senha_atual: u2.senha_provisoria, nova_senha: senha }, t2);
    const tk = await q.evaluate(() => sessionStorage.getItem('ligasystemKey'));
    await q.evaluate((k) => { sessionStorage.clear(); sessionStorage.setItem('ligasystemKey', k); }, t2); await q.reload(); await q.waitForSelector('#mfScreen:not([hidden])');
    check('exigida: a tela do cadastro abre no lugar do sistema', await q.locator('#app').isHidden() && /exige/.test(await q.locator('#mfCorpo').textContent())); await foto('mfa-obrigatoria');
    await cadastrar(0); await q.check('#mfGuardei'); await q.click('#mfFim'); await q.waitForSelector('#app:not([hidden])'); check('cadastrou: entra no sistema', true);
    await http('PUT', '/auth/mfa/policy', { exigir: 'ninguem' }, tk);

    // contingência (recepção): pacote e lançamento
    const pac = (await http('POST', '/patients', { nome: 'Papel Ui Dezessete', cpf: '52998224725', data_nascimento: '1970-02-02', telefone: '+5511986450017' }));
    await abrirAba(q, 'contingencia'); await q.waitForSelector('#cgDia'); await q.fill('#cgFichas', '2');
    const [dl] = await Promise.all([q.waitForEvent('download'), q.click('#cgPacForm button[value="baixar"]')]), html = fs.readFileSync(await dl.path(), 'utf8');
    check('o pacote baixa e abre sem o sistema', dl.suggestedFilename() === `contingencia-${hoje}.html` && /Pacote de contingência/.test(html) && (html.match(/Ficha de atendimento/g) ?? []).length === 2);
    if (process.env.UI_SHOT) { const w = await q.context().newPage(); await w.setContent(html); await w.pdf({ path: `${process.env.UI_SHOT}/pacote.pdf`, preferCSSPageSize: true, printBackground: true }).catch(() => {}); await w.screenshot({ path: `${process.env.UI_SHOT}/pacote.png`, fullPage: true }); await w.close(); }
    await q.waitForFunction(() => document.querySelector('#cgPacotes table')); await q.fill('#cgNome', 'Visitante Ui'); await q.fill('#cgFeito', 'curativo no papel'); await q.click('#cgSemForm button');
    await q.waitForSelector('[data-cg-ok]'); await foto('contingencia'); const vc = await axe(q, '#tab-contingencia'); check('acessibilidade: contingência', !vc.length, vc);
    const n = await q.locator('[data-cg-res]').count();
    if (n) { await q.locator('[data-cg-res]').first().selectOption('faltou'); check('o botão conta o que vai lançar', /Lançar 1/.test(await q.locator('#cgLancar').textContent())); await q.click('#cgLancar'); await q.waitForFunction((k) => document.querySelectorAll('[data-cg-res]').length < k, n); check('lançou e saiu da lista', true); }
    await q.click('[data-cg-ok]'); await q.fill('#modal [name="como"]', 'Prontuário novo'); await q.click('#modalOk'); await q.waitForFunction(() => /Resolvido|Nenhum atendimento sem/.test(document.querySelector('#cgSem').textContent)); check('atendimento sem agendamento resolvido', true);

    // cópia de segurança (admin com duas etapas)
    await q.evaluate((k) => { sessionStorage.clear(); sessionStorage.setItem('ligasystemKey', k); }, tk); await q.reload(); await q.waitForSelector('#app:not([hidden])'); await abrirAba(q, 'copiaseg'); await q.waitForFunction(() => document.querySelector('#bsSituacao').textContent);
    await foto('copia'); const vb = await axe(q, '#tab-copiaseg'); check('acessibilidade: cópia de segurança', !vb.length, vb);
    await q.fill('#bsSenha', FRASE); await q.fill('#bsSenha2', 'outra frase aqui'); await q.fill('#bsConta', senha); await q.fill('#bsCod', '000000'); await q.click('#bsForm button'); await q.waitForFunction(() => /não são iguais/.test(document.body.innerText)); check('senhas da cópia diferentes: não começa', true);
    await q.fill('#bsSenha2', FRASE); await q.fill('#bsCod', totp(seg, 1));
    const [cp] = await Promise.all([q.waitForEvent('download', { timeout: 60_000 }), q.click('#bsForm button')]), arq = `${await cp.path()}`, buf = fs.readFileSync(arq);
    check('a cópia baixa cifrada', cp.suggestedFilename() === `croft-copia-${hoje}.croft` && buf.subarray(0, 16).toString() === '{"croft":"copia"' && !buf.includes('Papel Ui')); await foto('copia-pronta');
    await q.setInputFiles('#bsArq', arq); await q.fill('#bsTesteSenha', 'senha errada'); await q.click('#bsTeste button'); await q.waitForFunction(() => /não abre esta cópia/.test(document.body.innerText)); check('senha errada no teste: avisa', true);
    await q.fill('#bsTesteSenha', FRASE); await q.click('#bsTeste button'); await q.waitForFunction(() => /está inteiro/.test(document.querySelector('#bsFim').textContent)); check('o arquivo testado fica marcado na lista', /Admin Ui/.test(await q.locator('#bsHist td').nth(5).textContent())); await foto('copia-testada');
    const cli = require('child_process').spawnSync('node', ['scripts/copia.mjs', 'testar', arq], { env: { ...process.env, CROFT_COPIA_SENHA: FRASE }, encoding: 'utf8' }); check('o arquivo do navegador abre no script de restauração', cli.status === 0 && /íntegra/.test(cli.stdout), cli.stdout + cli.stderr);
    check('sem erro no console (fora os esperados)', !erros.filter((e) => !/status of (400|401|403|409|422)/.test(e)).length, erros);
    }
    if (roda(18)) {
    secao('18. Fichas por especialidade, livro de controlados e previsão de compra (ADR-698 a 700)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 }, acceptDownloads: true }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo, tk = CHAVE) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { ...(tk ? { authorization: `Bearer ${tk}` } : {}), 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel) => { if (process.env.UI_SHOT) await (sel ? q.locator(sel) : q).screenshot({ path: `${process.env.UI_SHOT}/${n}.png` }); };
    const nada = async (sel, n) => { const v = await axe(q, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    const criado = await http('POST', '/patients', { nome: 'Ficha Ui Dezoito', cpf: '69870012353', data_nascimento: '1970-02-02', telefone: '+5511986450018' });
    const pr = (await http('GET', '/patients?busca=Ficha%20Ui')).pacientes?.[0]?.prontuario; if (!pr) throw new Error(`paciente do teste: ${JSON.stringify(criado)}`);

    // administrador monta a ficha a partir de um exemplo
    await abrirAba(q, 'fichasesp'); await q.waitForSelector('#fiNovas:not([hidden])'); await q.selectOption('#fiExemplo', 'Cardiologia'); await q.click('#fiNova'); await q.waitForSelector('#fiForm');
    await q.fill('#fiNome', 'Cardiologia Ui'); await q.click('#fiMais'); const novo = '#fiCampos > :last-child';
    await q.fill(`${novo} [data-c="rotulo"]`, 'Risco'); await q.selectOption(`${novo} [data-c="tipo"]`, 'escolha'); await q.fill(`${novo} [data-c="opcoes"]`, 'Baixo'); await q.click('#fiForm .primary');
    await q.waitForFunction(() => /duas opções/.test(document.querySelector('#fiErro').textContent)); check('o erro da ficha aparece no formulário, sem perder o que foi escrito', await q.inputValue(`${novo} [data-c="rotulo"]`) === 'Risco');
    await q.fill(`${novo} [data-c="opcoes"]`, 'Baixo; Médio; Alto'); await q.click(`${novo} [data-a="sobe"]`); check('mover o campo mantém o foco no botão dele', await q.evaluate(() => document.activeElement?.dataset.a === 'sobe'));
    await q.click('#fiVer'); await q.waitForSelector('.fi-previa'); await foto('ficha-editor'); await nada('#tab-fichasesp', 'montar ficha');
    await q.click('#fiForm .primary'); await q.waitForFunction(() => /Cardiologia Ui/.test(document.querySelector('#fiLista').textContent)); check('ficha salva aparece na lista', !(await q.locator('#fiForm').count()));

    // médico preenche no consultório
    await abrirAba(q, 'consultorio'); await q.fill('#cmProntuario', pr); await q.click('#cmBuscar'); await q.waitForSelector('#cmFichas [data-r="nova"]'); await q.selectOption('#cmFichas [data-r="qual"]', { label: 'Cardiologia Ui' });
    const F = '#cmFichas form', campo = (n) => q.locator(`${F} [data-f]`, { hasText: n }).first();
    const preencher = async (pas, pad) => { await q.click('#cmFichas [data-r="nova"]'); await q.waitForSelector(F); await q.locator(`${F} [data-r="prof"]`).selectOption({ index: 1 }); await campo('Pressão sistólica').locator('input').fill(pas); await campo('Pressão diastólica').locator('input').fill(pad); };
    await preencher('900', ''); await q.click(`${F} .primary`); await q.waitForFunction((s) => /máximo é 300/.test(document.querySelector(s).textContent), F);
    check('cada campo errado diz o motivo e o foco vai para o primeiro', /Preencha Pressão diastólica/.test(await q.locator(F).textContent()) && await q.evaluate(() => /sistólica/.test(document.activeElement?.closest('[data-f]')?.textContent ?? '')));
    await campo('Pressão sistólica').locator('input').fill('150'); await q.click('#cmBuscar'); await q.waitForTimeout(600); await q.waitForSelector(F);
    check('redesenhar a tela não perde o que estava sendo preenchido', await campo('Pressão sistólica').locator('input').inputValue() === '150');
    await campo('Pressão diastólica').locator('input').fill('95'); await campo('Peso').locator('input').fill('80,5'); await campo('Sintomas').getByLabel('Palpitação').check(); await campo('NYHA').getByLabel('II', { exact: true }).check(); await foto('ficha-preencher', '#cmFichas'); await nada('#cmFichas', 'preencher ficha');
    await q.click(`${F} .primary`); await q.waitForSelector('#cmFichas .fi-feita'); const feita = await q.locator('#cmFichas .fi-feita').first().textContent();
    check('ficha assinada mostra as respostas com unidade', /150 mmHg/.test(feita) && /80,5 kg/.test(feita) && /Palpitação/.test(feita), feita);
    await q.selectOption('#cmFichas [data-r="qual"]', { label: 'Cardiologia Ui' }); await preencher('130', '85'); await q.click(`${F} .primary`); await q.waitForSelector('#cmFichas .fi-graf'); check('com duas fichas, os números viram gráfico', await q.locator('#cmFichas .fi-graf').count() === 2);
    await q.locator('#cmFichas [data-corr]').first().click(); await q.locator(`${F} [data-r="motivo"]`).fill('medida repetida'); await campo('Pressão sistólica').locator('input').fill('135'); await q.click(`${F} .primary`);
    await q.waitForSelector('#cmFichas .fi-velha'); check('a correção fica ao lado da original riscada', /corrigida pela FIC-/.test(await q.locator('#cmFichas .fi-velha').textContent()) && /medida repetida/.test(await q.locator('#cmFichas .fi-feita').first().textContent()));
    await q.locator('#cmFichas').scrollIntoViewIfNeeded(); await foto('ficha-graficos', '#cmFichas'); await nada('#cmFichas', 'fichas e gráficos');
    await q.locator('#cmFichas [data-usar]').first().click(); await q.waitForSelector('#modal[open] [name="modelo"]'); await q.click('#modalOk'); await q.waitForSelector('#modal[open] [name="objetivo"]');
    check('a ficha vai para o objetivo da evolução', /Pressão sistólica: 135 mmHg/.test(await q.inputValue('#modal [name="objetivo"]'))); await q.keyboard.press('Escape'); await q.waitForSelector('#modal:not([open])', { state: 'attached' });

    // livro de controlados: admin abre e lança; outra pessoa confere
    const inv = (await http('GET', '/inventory')).itens, it = inv.find((x) => x.codigo === 'QT-OXALI100'), it2 = inv.find((x) => x.codigo === 'INS-SF100');
    await abrirAba(q, 'controlados'); await q.waitForSelector('#ctNovoItem option:nth-child(2)', { state: 'attached' }); await q.selectOption('#ctNovoItem', it.id); await q.selectOption('#ctNovaLista', 'A1'); await q.click('#ctAbrir button'); await q.waitForSelector(`[data-ct-ver="${it.id}"]`);
    await q.click(`[data-ct-ver="${it.id}"]`); await q.waitForSelector('#ctLivro [data-ct-per]'); await q.locator('#ctLivro [data-ct-per]').first().click(); await q.waitForSelector('#modal[open]');
    await q.selectOption('#modal [name="causa"]', 'roubo'); await q.fill('#modal [name="quantidade"]', '1'); await q.fill('#modal [name="descricao"]', 'armário arrombado'); await q.click('#modalOk');
    await q.waitForFunction(() => /boletim de ocorrência/.test(document.querySelector('#toast').textContent)); check('roubo sem boletim: a mensagem diz o que falta', true);
    await q.locator('#ctLivro [data-ct-per]').first().click(); await q.selectOption('#modal [name="causa"]', 'quebra'); await q.fill('#modal [name="quantidade"]', '1'); await q.fill('#modal [name="descricao"]', 'frasco caiu'); await q.click('#modalOk');
    await q.waitForFunction(() => /frasco caiu/.test(document.querySelector('#ctLivro').textContent)); check('a perda entra no livro na hora', true);
    const senha = 'TelaLivro2026x', u = await http('POST', '/users', { nome: 'Farmácia Ui Dezoito', email: 'ui18@hospital.test', papel: 'farmacia' }), t0 = (await http('POST', '/auth/login', { email: 'ui18@hospital.test', senha: u.senha_provisoria }, '')).token;
    await http('POST', '/auth/password', { senha_atual: u.senha_provisoria, nova_senha: senha }, t0); await q.evaluate((k) => { sessionStorage.clear(); sessionStorage.setItem('ligasystemKey', k); }, t0); await q.reload(); await q.waitForSelector('#app:not([hidden])');
    await abrirAba(q, 'controlados'); await q.waitForSelector('#ctTodas'); await foto('controlados'); await nada('#tab-controlados', 'livro de controlados'); await q.check('#ctTodas'); await q.click('#ctConf'); await q.waitForSelector('#modal[open]'); await q.click('#modalOk');
    await q.waitForFunction(() => /Todas as linhas foram conferidas/.test(document.querySelector('#ctPend').textContent)); check('outra pessoa confere tudo de uma vez', true);
    await q.click(`[data-ct-ver="${it.id}"]`); await q.waitForSelector('#ctLivro table'); await foto('livro', '#ctLivro');
    await q.fill('#ctResp', 'Ana RT CRF 1'); const [w] = await Promise.all([q.context().waitForEvent('page'), q.click('#ctPeriodo button[value="imprimir"]')]); await w.waitForLoadState(); const tx = await w.locator('body').textContent();
    check('o livro abre pronto para imprimir', /Livro de registro/.test(tx) && /todas conferidas/.test(tx) && /Ana RT CRF 1/.test(tx)); if (process.env.UI_SHOT) await w.pdf({ path: `${process.env.UI_SHOT}/livro.pdf`, preferCSSPageSize: true, printBackground: true }).catch(() => {}); await w.close();

    // previsão de compra
    await abrirAba(q, 'compras'); await q.waitForSelector(`[data-pv-q="${it2.id}"]`); await foto('compras'); await nada('#tab-compras', 'compras');
    await q.locator(`[data-pv-aj="${it2.id}"]`).click(); await q.fill('#modal [name="prazo"]', '12'); await q.click('#modalOk'); await q.waitForFunction((id) => /12 dia/.test(document.querySelector(`[data-pv-aj="${id}"]`)?.closest('tr').textContent ?? ''), it2.id);
    while (await q.locator('[data-pv-l]:checked').count()) await q.locator('[data-pv-l]:checked').first().uncheck(); check('sem nada marcado, não pede', await q.locator('#pcPedirSug').isDisabled());
    await q.check(`[data-pv-l="${it2.id}"]`); await q.fill(`[data-pv-q="${it2.id}"]`, '40'); await q.click('#pcPedirSug'); await q.waitForSelector('#modal[open]'); await q.click('#modalOk'); await q.waitForFunction(() => /PC-\d{4}-/.test(document.querySelector('#pcList').textContent));
    check('pede a quantidade que a farmácia ajustou', /: 40 /.test(await q.locator('#pcList').textContent())); await q.check('#pcTodos'); await q.waitForFunction(() => /coberto/.test(document.querySelector('#pcSug').textContent)); check('mostra os cobertos quando pedido', true);
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); for (const t of ['compras', 'controlados', 'fichasesp']) { await abrirAba(q, t); await q.waitForTimeout(500); check(`celular: ${t} não rola de lado`, await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); await foto(`cel-${t}`); }
    check('sem erro no console (fora os esperados)', !erros.filter((e) => !/status of (400|401|403|409|422)/.test(e)).length, erros);
    await q.context().close();
    }
    if (roda(19)) {
    secao('19. Checagem pela pulseira, feridas e estomias e produção por profissional (ADR-701 a 703)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 }, acceptDownloads: true }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel) => { if (process.env.UI_SHOT) await (sel ? q.locator(sel) : q).screenshot({ path: `${process.env.UI_SHOT}/${n}.png` }); };
    const nada = async (sel, n) => { const v = await axe(q, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    const pac = async (nome, cpf, fone) => { const c = await http('POST', '/patients', { nome, cpf, data_nascimento: '1970-02-02', telefone: fone }); const p = (await http('GET', `/patients?busca=${encodeURIComponent(nome)}`)).pacientes?.[0]; if (!p) throw new Error(`paciente do teste: ${JSON.stringify(c)}`); return { id: p.id, pr: p.prontuario }; };
    const p1 = await pac('Pulseira Ui Dezenove', '70170012301', '+5511986450019'), p2 = await pac('Outra Ui Pulseira', '70270012338', '+5511986450020');
    const orde = async (m, alta) => { const r = await http('POST', '/med-orders', { paciente_id: p1.id, medicamento: m, dose: '1 g', via: 'oral', intervalo_h: 6, primeiro_horario: new Date(Date.now() - 60_000).toISOString(), dias: 2, alta_vigilancia: alta, prescrito_por: 'Dra. Ui' }); if (!r.id) throw new Error(`prescrição do teste: ${JSON.stringify(r)}`); return r.id; };
    const o1 = await orde('Dipirona Ui', false), o2 = await orde('Morfina Ui', true), itens = (await http('GET', '/med-schedule')).itens, cod = (id) => itens.find((x) => x.id === id)?.codigo;

    // leitor USB: digita e aperta Enter
    await abrirAba(q, 'beiraleito'); await q.waitForSelector('#bdlResumo div'); const ler = async (a, e) => { await q.fill('#bdlPulseira', a); await q.press('#bdlPulseira', 'Enter'); check('depois da pulseira, o foco vai para a etiqueta', await q.evaluate(() => document.activeElement?.id === 'bdlEtiqueta')); await q.keyboard.type(e); await q.keyboard.press('Enter'); };
    await ler(p2.pr, `${cod(o1)}-1`); await q.waitForSelector('.bdl-nao'); check('pulseira de outro paciente: não administre, com o motivo', /Esta medicação é de Pulseira Ui Dezenove/.test(await q.locator('.bdl-nao').textContent()) && !(await q.locator('#bdlForm').count())); await foto('leito-barrado'); await nada('#tab-beiraleito', 'leitura barrada');
    const pronta = await q.evaluate(() => ({ foco: document.activeElement?.id, pulseira: document.querySelector('#bdlPulseira').value, etiqueta: document.querySelector('#bdlEtiqueta').value }));
    check('barrada: os campos já ficam prontos para a próxima leitura', pronta.foco === 'bdlPulseira' && !pronta.pulseira && !pronta.etiqueta, pronta);
    await q.click('#bdlDeNovo'); check('Ler de novo fecha o aviso', !(await q.locator('.bdl-nao').count())); check('a leitura não vira rascunho', !/bdlPulseira|bdlEtiqueta/.test(await q.evaluate(() => sessionStorage.getItem('lsCampos') ?? '')));
    await q.reload(); await q.waitForSelector('#app:not([hidden])'); await q.evaluate(() => { const c = document.querySelector('#fdPront'); c.value = 'PR-ANTIGO'; c.dispatchEvent(new Event('input', { bubbles: true })); c.value = ''; }); await q.waitForTimeout(3500);
    check('campo já usado e limpo pela tela não volta sozinho', await q.inputValue('#fdPront') === ''); await abrirAba(q, 'beiraleito'); await q.waitForSelector('#bdlResumo div'); check('recarregar a página não traz a leitura anterior', !(await q.inputValue('#bdlPulseira')) && !(await q.inputValue('#bdlEtiqueta')));
    await q.locator('#bdlPulseira').pressSequentially('Pulseira Ui'); await q.waitForTimeout(700); check('a pulseira não se escolhe por nome, só pela leitura', !(await q.locator('.pac-lista:visible, [role="listbox"]:visible').count())); await q.fill('#bdlPulseira', ''); await ler(p1.pr, `${cod(o1)}-1`); await q.waitForSelector('.bdl-sim'); check('confere: mostra paciente, medicação e hora', /Pulseira Ui Dezenove/.test(await q.locator('.bdl-sim').textContent()) && /Dipirona Ui 1 g/.test(await q.locator('.bdl-sim').textContent())); await foto('leito-ok');
    await q.click('#bdlForm .primary'); await q.waitForFunction(() => !document.querySelector('.bdl-sim') && /100%/.test(document.querySelector('#bdlResumo').textContent)); check('administrada: o relatório já conta', /Paciente errado: 1/.test(await q.locator('#bdlBarradas').textContent()));

    // câmera sem leitor próprio no navegador: a etiqueta impressa pelo Croft é lida pelo Croft
    await abrirAba(q, 'aprazamento'); await q.waitForSelector('#vzList table'); const [et] = await Promise.all([q.context().waitForEvent('page'), q.click('#vzEtiquetas')]); await et.waitForSelector('.et svg'); if (process.env.UI_SHOT) await et.screenshot({ path: `${process.env.UI_SHOT}/etiquetas.png` });
    const et2 = et.locator('.et', { hasText: `${cod(o2)}-1` }).first(); check('etiquetas: só as doses que faltam', await et2.count() === 1 && !(await et.locator('body').textContent()).includes(`${cod(o1)}-1`));
    await et.evaluate(() => { document.body.style.zoom = 3; }); const img = (await et2.locator('svg').screenshot()).toString('base64'); await et.close();
    await q.evaluate(async (src) => { delete window.BarcodeDetector; const i = new Image(); i.src = `data:image/png;base64,${src}`; await i.decode(); const c = Object.assign(document.createElement('canvas'), { width: 1600, height: 900 }), g = c.getContext('2d');
      const des = () => { g.fillStyle = '#c9cdd2'; g.fillRect(0, 0, 1600, 900); g.save(); g.translate(800, 450); g.rotate(0.05); g.fillStyle = '#fff'; g.fillRect(-720, -160, 1440, 320); g.drawImage(i, -650, -100, 1300, 200); g.restore(); }; des(); setInterval(des, 100);
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => c.captureStream(10) } }); }, img);
    await abrirAba(q, 'beiraleito'); await q.fill('#bdlPulseira', p1.pr); await q.click('[data-bdl-cam="bdlEtiqueta"]'); await q.waitForSelector('.bdl-sim'); check('a câmera lê a etiqueta impressa, sem leitor próprio do navegador (iPhone), e confere sozinha', await q.inputValue('#bdlEtiqueta') === `${cod(o2)}-1` && /segunda checagem/.test(await q.locator('#bdlForm').textContent()));
    await q.fill('#bdlForm [name="segunda"]', 'Enf. Segunda'); await nada('#tab-beiraleito', 'leitura que confere'); await q.click('#bdlForm .primary'); await q.waitForSelector('.bdl-sim', { state: 'detached' });

    // exigência: fora da leitura, o motivo é pedido
    const o3 = await orde('Omeprazol Ui', false); await q.click('#bdlExigir'); await q.waitForSelector('#modal[open]'); await q.click('#modalOk'); await q.waitForFunction(() => /O hospital exige/.test(document.querySelector('#bdlPolitica').textContent));
    await abrirAba(q, 'aprazamento'); await q.waitForSelector(`[data-vz-chk="${o3}"]`); await q.locator(`[data-vz-chk="${o3}"]`).first().click(); await q.waitForSelector('#modal[open] [name="a"]'); await q.click('#modalOk'); await q.waitForSelector('#modal[open] [name="motivo"]'); check('o segundo diálogo pede o motivo', /exige a leitura/.test(await q.locator('#modalBody').textContent()));
    await q.fill('#modal [name="motivo"]', 'etiqueta rasgada'); await q.click('#modalOk'); await q.waitForFunction(() => /Checagem registrada|Checado com/.test(document.querySelector('#toast').textContent));
    await abrirAba(q, 'beiraleito'); await q.waitForFunction(() => /etiqueta rasgada/.test(document.querySelector('#bdlSem').textContent)); check('a administração sem leitura aparece com o motivo', true); await http('PUT', '/bedside/policy', { exigir: false });

    // feridas
    await abrirAba(q, 'feridas'); await q.click('#fdNova'); await q.waitForSelector('#fdForm form'); const F = '#fdForm form', c = (n) => `${F} [name="${n}"]`;
    check('antes do tipo, os campos da estomia ficam escondidos', !(await q.locator(c('diametro_mm')).isVisible())); await q.fill(c('prontuario'), p1.pr); await q.selectOption(c('tipo'), 'colostomia'); check('estomia pede cor e pele, não medidas', await q.locator(c('cor')).isVisible() && !(await q.locator(c('comprimento')).isVisible()));
    await q.selectOption(c('tipo'), 'pressao'); await q.fill(c('local'), 'Região sacral'); await q.selectOption(c('origem'), 'hospital'); check('avisa que abre o evento de segurança', await q.locator('[data-fd-evento]').isVisible());
    const avalia = async (comp, larg) => { await q.selectOption(c('profissional_id'), { index: 1 }); await q.fill(c('comprimento'), comp); await q.fill(c('largura'), larg); await q.selectOption(c('estagio'), '2'); await q.selectOption(c('tecido'), 'granulacao'); await q.selectOption(c('exsudato'), 'pouco'); await q.fill(c('curativo'), 'Hidrocoloide'); };
    await avalia('4', '3'); const png = await q.screenshot(); await q.setInputFiles(c('foto'), { name: 'f.png', mimeType: 'image/png', buffer: png });
    await q.click('[data-fd-mais]'); await q.locator(`${F} [data-m]`).selectOption({ index: 1 }); await foto('ferida-form', '#fdForm'); await nada('#tab-feridas', 'formulário da ferida'); await q.click(`${F} .primary`);
    await q.waitForSelector('#fdPaciente .fd-l'); check('registrada, com evento, área e material', /EV-\d{4}/.test(await q.locator('#fdPaciente').textContent()) && /12 cm²/.test(await q.locator('#fdPaciente').textContent()) && /1 .* de /.test(await q.locator('.fd-avs').textContent()));
    await q.click('[data-fd-foto]'); await q.waitForSelector('.fd-foto'); check('a foto abre', await q.locator('.fd-foto').evaluate(async (i) => { await i.decode(); return i.naturalWidth > 100; }));
    await q.click('[data-fd-av]'); await avalia('5', '3'); await q.click(`${F} .primary`); await q.waitForSelector('#fdPaciente .fi-graf'); check('a segunda medida vira gráfico e avisa a piora', await q.locator('#fdPaciente .fi-graf').count() === 2 && /cresceu 25%/.test(await q.locator('#fdLista').textContent())); await foto('feridas'); await foto('ferida-paciente', '#fdPaciente'); await nada('#tab-feridas', 'feridas do paciente');
    await q.click('[data-fd-tr]'); check('só a troca: sem medidas', !(await q.locator(c('comprimento')).count())); await q.selectOption(c('profissional_id'), { index: 1 }); await q.click(`${F} .primary`); await q.waitForFunction(() => document.querySelectorAll('.fd-avs li').length === 3);
    await q.locator('[data-fd-anula]').nth(1).click(); await q.fill('#modal [name="motivo"]', 'mediu errado'); await q.click('#modalOk'); await q.waitForSelector('.fd-anulada'); check('anulada continua à vista e o aviso sai', /mediu errado/.test(await q.locator('.fd-anulada').textContent()) && !/cresceu/.test(await q.locator('#fdLista').textContent()));
    await q.click('[data-fd-fim]'); await q.selectOption('#modal [name="motivo"]', 'cicatrizada'); await q.click('#modalOk'); await q.waitForFunction(() => /Encerrada em/.test(document.querySelector('#fdPaciente').textContent)); await q.selectOption('#fdSituacao', 'encerradas'); await q.waitForFunction(() => /Cicatrizada/.test(document.querySelector('#fdLista').textContent)); check('encerrada sai da lista de acompanhamento', true);

    // produção (números conferidos no e2e; aqui, a tela com uma resposta conhecida)
    const L = (r, f, receita, minutos) => ({ agendados: r + f, realizados: r, faltas: f, cancelados: 1, em_aberto: 0, pacientes: r, minutos, com_tempo: r, faltas_pct: Math.round((f / (r + f)) * 1000) / 10, receita, recebido: receita / 2, ticket: receita / r });
    const per = { mes: '2026-11', parcial: false, de: '2026-11-01', ate: '2026-11-30', mes_anterior: '2026-10', de_anterior: '2026-10-01', ate_anterior: '2026-10-31' }, prof = { id: '30000000-0000-4000-8000-000000000001', nome: 'Dra. Ana Souza', conselho: 'CRM 1', tipo: 'medico', especialidade: 'Oncologia' };
    await q.route('**/api/v1/professional-output?*', (r) => r.fulfill({ json: { periodo: per, total: { atual: L(40, 10, 12000, 22), anterior: L(50, 5, 10000, 20), repasse: { apurado: 3000, a_apurar: 1500, anterior: 4000 } }, sem_regra_repasse: 2, profissionais: [{ ...prof, atual: L(40, 10, 12000, 22), anterior: L(50, 5, 10000, 20), repasse: { apurado: 3000, a_apurar: 1500, anterior: 4000 } }] } }));
    await q.route('**/api/v1/professional-output/*', (r) => r.fulfill({ json: { periodo: per, profissional: prof, procedimentos: [{ nome: 'Consulta', ...L(40, 10, 12000, 22) }], convenios: [{ nome: 'Particular', ...L(40, 10, 12000, 22) }], meses: ['06', '07', '08', '09', '10', '11'].map((m, i) => ({ mes: `2026-${m}`, ...L(20 + i * 4, 3, 6000 + i * 900, 20) })) } }));
    await abrirAba(q, 'prodprof'); await q.waitForSelector('[data-pdp]'); const lin = await q.locator('#pdpLista').textContent();
    check('produção: diz o período e, por escrito, o que subiu e o que caiu', /comparado com 01\/10\/2026/.test(await q.locator('#pdpPeriodo').textContent()) && /caiu 20% \(era 50\)/.test(lin) && /subiu 10,9 p\.p\. \(era 9,1%\)/.test(lin) && /subiu 20%/.test(lin) && /4\.500,00/.test(lin), lin);
    await nada('#tab-prodprof', 'produção por profissional'); await q.click('[data-pdp]'); await q.waitForSelector('#pdpDetalhe h4'); check('detalhe com gráficos e seis meses', await q.locator('#pdpDetalhe .fi-graf').count() === 2 && /jun/.test(await q.locator('#pdpDetalhe').textContent())); await nada('#pdpDetalhe', 'detalhe da produção');
    await foto('producao'); await foto('producao-detalhe', '#pdpDetalhe');
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); for (const t of ['beiraleito', 'feridas', 'prodprof']) { await abrirAba(q, t); await q.waitForTimeout(500); check(`celular: ${t} não rola de lado`, await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); if (t === 'feridas') { await q.click('#fdNova'); await q.waitForSelector('#fdForm form'); check('celular: o formulário da ferida cabe', await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); } await foto(`celular-${t}`); }
    check('sem erro no console (fora os esperados)', !erros.filter((e) => !/status of (400|401|403|409|422)/.test(e)).length, erros);
    await q.context().close();
    }
    if (roda(20)) {
    secao('20. Mensagens pelo portal, simulador de agenda e descrição cirúrgica com implantes (ADR-704 a 706)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 }, acceptDownloads: true }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel, pg = q) => { if (process.env.UI_SHOT) await (sel ? pg.locator(sel) : pg).screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, ...(sel ? {} : { fullPage: true }) }); };
    const nada = async (sel, n, pg = q) => { const v = await axe(pg, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    const cad = await http('POST', '/patients', { nome: 'Portal Ui Vinte', cpf: '70470012390', data_nascimento: '1970-02-02', telefone: '+5511986450041' }), pac = (await http('GET', '/patients?busca=Portal%20Ui%20Vinte')).pacientes?.[0]; if (!pac) throw new Error(`paciente do teste: ${JSON.stringify(cad)}`);
    const link = (await http('POST', '/portal/links', { prontuario: pac.prontuario })).link.replace(/^https?:\/\/[^/]+/, URL);

    // o paciente escreve pelo celular
    const cel = await (await b.newContext({ ...devices['iPhone 13'], bypassCSP: true })).newPage(); await cel.goto(link); await cel.fill('[name="nascimento"]', '1970-02-02'); await cel.click('button[type="submit"]'); await cel.click('a:has-text("Escrever para a equipe")'); await cel.waitForSelector('h1:has-text("Mensagens com a equipe")');
    await nada('body', 'mensagens no portal', cel); await foto('portal-mensagens', null, cel); check('portal no celular: não rola de lado', await cel.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await cel.selectOption('#assunto', 'preparo'); await cel.fill('#texto', 'Preciso ficar em jejum? Acordei com febre.'); await cel.click('button:has-text("Enviar mensagem")'); check('sem marcar que não é urgência, o navegador não envia', /\/portal\/mensagens$/.test(cel.url()));
    await cel.check('[name="ciente"]'); await cel.click('button:has-text("Enviar mensagem")'); await cel.waitForSelector('.falas'); check('sinal de alarme: o portal orienta na hora', /sinal de alarme/.test(await cel.locator('[role="alert"]').textContent())); await nada('body', 'conversa no portal', cel); await foto('portal-conversa', null, cel);

    // a equipe responde
    await abrirAba(q, 'mensagensportal'); await q.waitForSelector('[data-mpo]'); await q.click('#mpoProntas'); await q.click('#mpoNovoModelo'); await q.waitForSelector('#modal [name="titulo"]'); await q.fill('#modal [name="titulo"]', 'Jejum'); await q.fill('#modal [name="texto"]', 'Faça jejum de 8 horas. Água pode.'); await q.click('#modalOk');
    await q.waitForSelector('#mpoModelos [data-mpo-ed]'); await nada('#modal', 'respostas prontas'); await q.click('#modalOk'); await q.waitForSelector('#modal', { state: 'hidden' });
    await q.locator('[data-mpo]', { hasText: 'Portal Ui Vinte' }).click(); await q.waitForSelector('#mpoForm'); check('a conversa mostra o alarme e o prazo', /sinal de alarme/.test(await q.locator('#mpoConversa').textContent()) && /responder até/.test(await q.locator('#mpoConversa').textContent()));
    await q.selectOption('#mpoPronta', { label: 'Jejum' }); check('a resposta pronta preenche o texto', await q.inputValue('#mpoTexto') === 'Faça jejum de 8 horas. Água pode.'); await q.click('#mpoAtualizar'); await q.waitForTimeout(600); check('atualizar a lista não apaga a resposta em andamento', await q.inputValue('#mpoTexto') !== '');
    await nada('#tab-mensagensportal', 'mensagens do portal'); await foto('mensagens'); await q.click('#mpoForm .primary'); await q.waitForFunction(() => /ainda não abriu a resposta/.test(document.querySelector('#mpoConversa').textContent)); check('respondida: some da fila de espera', await q.waitForFunction(() => !document.querySelector('#mpoLista').textContent.includes('Portal Ui Vinte'), null, { timeout: 8000 }).then(() => true, () => false));
    await cel.goto(`${URL}/portal/`); check('o paciente vê que há resposta', /A equipe respondeu/.test(await cel.locator('body').textContent())); await cel.context().close();
    await q.click('#mpoConfig'); await q.waitForSelector('#modal [name="dias"]'); await q.fill('#modal [name="dias"]', '2'); await q.click('#modalOk'); await q.waitForFunction(() => /2 dias úteis/.test(document.querySelector('#mpoRegra').textContent)); check('o administrador muda o prazo', true);

    // simulador
    const ana = '30000000-0000-4000-8000-000000000001', dia = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10); await abrirAba(q, 'simagenda'); await q.waitForFunction(() => document.querySelector('#smaProf').options.length > 1);
    check('férias: só os campos das férias', await q.locator('#smaDe').isVisible() && !(await q.locator('#smaSala').isVisible())); await q.selectOption('#smaProf', ana); await q.fill('#smaDe', dia(60)); await q.fill('#smaAte', dia(73)); await q.click('#smaForm .primary'); await q.waitForSelector('#smaAplicar');
    check('mostra as vagas perdidas e diz que nada mudou', /nada mudou na agenda/.test(await q.locator('#smaResultado').textContent()) && /-1\d\d|-\d\d/.test(await q.locator('.sma-resumo').textContent())); await nada('#tab-simagenda', 'simulador'); await foto('simulador-ferias');
    await q.fill('#smaAte', dia(66)); check('mudar um campo descarta a simulação antiga', !(await q.locator('#smaAplicar').count())); await q.selectOption('#smaCenario', 'duracao'); await q.fill('#smaDuracao', '40'); await q.click('#smaForm .primary'); await q.waitForSelector('#smaAplicar'); check('duração: lista os turnos que mudam', /de 20 para 40 min/.test(await q.locator('#smaResultado').textContent())); await foto('simulador-duracao');
    await q.selectOption('#smaCenario', 'turno'); await q.selectOption('#smaSala', { index: 1 }); await q.fill('#smaIni', '19:00'); await q.fill('#smaFim', '21:00'); await q.fill('#smaDuracao', '30'); await q.check('#smaDias input[value="6"]'); await q.click('#smaForm .primary'); await q.waitForSelector('#smaAplicar'); await nada('#tab-simagenda', 'simulador de turno');
    await q.click('#smaAplicar'); await q.waitForSelector('#modal[open]'); await q.click('#modalOk'); await q.waitForSelector('#smaIr'); check('aplicado só depois de confirmar', /Aplicado: Novo turno de Dra\. Ana Souza/.test(await q.locator('#smaResultado').textContent())); await q.click('#smaIr'); await q.waitForSelector('#tab-gradeagenda:not([hidden])');

    // descrição cirúrgica: a cirurgia em andamento entra direto no banco do teste
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const { rows: [sl] } = await db.query(`INSERT INTO rooms (tenant_id, name, kind) VALUES ($1, 'Centro Ui 20', 'sala_cirurgica') RETURNING id`, [T]), { rows: [cg] } = await db.query(`INSERT INTO professionals (tenant_id, name, kind, council) VALUES ($1, 'Dra. Cirurgiã Ui', 'medico', 'CRM-SP 706') RETURNING id`, [T]);
    const { rows: [ag] } = await db.query(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, start_at, end_at, source, created_by) SELECT $1, 'AG-UI-20', 'cirurgia', 'cirurgia', 'em_atendimento', $2, $3, p.id, $4, now() - interval '3 hours', now() - interval '1 hour', 'recepcao', 'ui' FROM procedures p WHERE p.code = '30602238-MAST' RETURNING id`, [T, pac.id, cg.id, sl.id]);
    const { rows: [ci] } = await db.query(`INSERT INTO surgeries (tenant_id, appointment_id, anesthesia_type, laterality, estimated_room_minutes, opme_required, map_status) VALUES ($1, $2, 'geral', 'direita', 120, true, 'finalizado') RETURNING id`, [T, ag.id]); await db.query(`INSERT INTO surgery_team (tenant_id, surgery_id, professional_id, role) VALUES ($1, $2, $3, 'cirurgiao')`, [T, ci.id, cg.id]); await db.end();
    await q.reload(); await q.waitForTimeout(1500); await abrirAba(q, 'desccirurgica'); await q.waitForSelector(`[data-dcr="${ci.id}"]`); await q.click('#dcrModelos'); await q.click('#dcrNovo'); await q.waitForSelector('#modal [name="tecnica"]'); check('o modelo oferece os procedimentos cirúrgicos', await q.locator('#modal [name="procedimento_id"] option').count() > 1);
    await q.fill('#modal [name="nome"]', 'Mastectomia padrão'); await q.fill('#modal [name="tecnica"]', 'Incisão elíptica, dissecção por planos e fechamento.'); await q.click('#modalOk'); await q.waitForSelector('[data-dcr-ed]'); await nada('#tab-desccirurgica', 'modelos de descrição');
    await q.click(`[data-dcr="${ci.id}"]`); await q.waitForSelector('#dcrForm'); const c = (n) => `#dcrForm [name="${n}"]`; check('abre preenchido: cirurgião, início e procedimento', await q.inputValue(c('cirurgiao_id')) === cg.id && !!(await q.inputValue(c('inicio'))) && !!(await q.inputValue(c('realizado'))));
    await q.selectOption('#dcrModelo', { label: 'Mastectomia padrão' }); check('o modelo preenche a técnica', /Incisão elíptica/.test(await q.inputValue(c('tecnica')))); await q.fill(c('diagnostico_pre'), 'Neoplasia de mama direita'); await q.fill(c('diagnostico_pos'), 'O mesmo'); await q.check(c('sem_intercorrencias')); check('sem intercorrências esconde o campo', !(await q.locator(c('intercorrencias')).isVisible()));
    const ini = await q.inputValue(c('inicio')), fim = new Date(Date.parse(`${ini}:00Z`) + 3600_000).toISOString().slice(0, 16); await q.fill(c('fim'), fim); await q.click('#dcrMais'); const im = (n) => `.dcr-imp [data-i="${n}"]`;
    await q.selectOption(im('item_id'), { index: 1 }); check('o item do estoque preenche o nome e libera a baixa', !!(await q.inputValue(im('nome'))) && await q.locator(im('baixar_estoque')).isVisible()); await q.fill(im('lote'), 'LOTE-UI-20'); await q.fill(im('serie'), 'SN-UI-20'); await q.fill(im('validade'), '2020-01-01'); await q.locator(im('validade')).dispatchEvent('change'); check('vencido: pede a ciência', await q.locator(im('vencido_ciente')).isVisible());
    await nada('#tab-desccirurgica', 'formulário da descrição'); await foto('descricao-form'); await q.fill(im('validade'), '2031-01-31'); await q.locator(im('validade')).dispatchEvent('change'); check('na validade, a ciência some', !(await q.locator(im('vencido_ciente')).isVisible())); await q.click('#dcrForm .primary'); await q.waitForSelector('.dcr-texto');
    const tx = await q.locator('.dcr-texto').textContent(); check('emitida: horários do hospital e implante no texto', tx.includes('lote LOTE-UI-20, série SN-UI-20, validade 31/01/2031') && tx.includes(`${ini.slice(8, 10)}/${ini.slice(5, 7)}/${ini.slice(0, 4)}, ${ini.slice(11)}`), tx); await nada('#tab-desccirurgica', 'descrição emitida'); await foto('descricao');
    const [imp] = await Promise.all([q.context().waitForEvent('page'), q.click('[data-dcr-imp]')]); await imp.waitForSelector('.assinatura'); check('impressão com a assinatura e o endereço da conferência', /\/verificar\/[A-Z0-9-]{10,}/.test(await imp.locator('body').textContent())); await foto('descricao-impressa', null, imp); await imp.close();
    await q.click('#dcrCancelar'); await q.fill('#modal [name="motivo"]', 'faltou o dreno'); await q.click('#modalOk'); await q.waitForSelector('#dcrForm'); check('cancelar abre a correção preenchida, com o implante', await q.inputValue(im('lote')) === 'LOTE-UI-20' && /Incisão elíptica/.test(await q.inputValue(c('tecnica')))); await q.fill(c('drenos'), 'Dreno de sucção'); await q.click('#dcrForm .primary'); await q.waitForSelector('.dcr-texto'); check('corrigida', /Dreno de sucção/.test(await q.locator('.dcr-texto').textContent()));

    await abrirAba(q, 'implantes'); await q.fill('#imrTermo', 'lote-ui-20'); await q.click('#imrForm .primary'); await q.waitForSelector('#imrLista table'); check('recolhimento: um paciente, sem repetir a descrição cancelada', /1 paciente/.test(await q.locator('#imrLista').textContent()) && await q.locator('#imrLista tbody tr').count() === 1); await nada('#tab-implantes', 'implantes'); await foto('implantes');
    const [dl] = await Promise.all([q.waitForEvent('download'), q.click('#imrCsv')]); check('baixa a planilha', dl.suggestedFilename() === 'implantes-recolhimento.csv');
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); for (const t of ['mensagensportal', 'simagenda', 'desccirurgica', 'implantes']) { await abrirAba(q, t); await q.waitForTimeout(500); if (t === 'desccirurgica') await q.locator(`[data-dcr="${ci.id}"]`).click(); if (t === 'mensagensportal') { await q.selectOption('#mpoSituacao', 'todas'); await q.locator('[data-mpo]').first().click(); await q.waitForSelector('.mpo-falas'); } check(`celular: ${t} não rola de lado`, await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); await foto(`cel-${t}`); }
    check('sem erro no console (fora os esperados)', !erros.filter((e) => !/status of (400|401|403|409|422)/.test(e)).length, erros);
    await q.context().close();
    }

    if (roda(21)) {
    secao('21. Paciente e prontuário em alta densidade: resumo ao lado, abas do prontuário e legenda da agenda (ADR-707)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const nada = async (sel, n, pg = q) => { const v = await axe(pg, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    const lado = async (n, pg = q) => check(`${n}: não rola de lado`, await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001', ANA = '30000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const { rows: [pac] } = await db.query(`INSERT INTO patients_data (tenant_id, medical_record, name, social_name, birth_date, mother_name, sex, cpf_enc, cpf_hash) VALUES ($1, 'PT-UI-21', 'Densidade Ui Vinte', 'Dê Vinte', '1941-02-28', 'Mãe da Densidade', 'F', private.pii_enc('70770770707'), private.pii_hash('70770770707')) RETURNING id`, [T]);
    // uma consulta por vir (amanhã ou depois, dia útil) com a Dra. Ana, no primeiro horário livre
    const { rows: [pcd] } = await db.query(`SELECT id FROM procedures WHERE code = '10101012-ONC1'`);
    const { resultados: ofertas } = await http('GET', `/availability?procedimento_id=${pcd.id}&tipo=consulta&profissional_id=${ANA}&data_inicio=${new Date(Date.now() + 864e5).toISOString().slice(0, 10)}&data_fim=${new Date(Date.now() + 12 * 864e5).toISOString().slice(0, 10)}&limite=5&max_por_dia=5`);
    const vaga = ofertas[0].slots[0], cs = await http('POST', '/appointments', { slot_token: vaga.slot_token, paciente: { id: pac.id }, aceita_particular: true }), dia = new Date(vaga.inicio).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }); if (!cs.id) throw new Error(`consulta do teste: ${JSON.stringify(cs).slice(0, 300)}`);
    await http('POST', '/records/allergies', { prontuario: 'PT-UI-21', substancia: 'Dipirona', categoria: 'medicamento', reacao: 'Urticária', gravidade: 'grave' });
    const evoluir = (tipo, texto) => http('POST', '/records/notes', { prontuario: 'PT-UI-21', profissional_id: ANA, tipo, subjetivo: texto, objetivo: 'Bom estado geral.', avaliacao: 'Estável.', plano: 'Manter.' });
    const ev = [await evoluir('consulta', 'Refere fadiga leve.'), await evoluir('evolucao', 'Sem queixas novas.')]; if (!ev.every((x) => x.id || x.codigo)) throw new Error(`evolução do teste: ${JSON.stringify(ev).slice(0, 400)}`);

    // plano de quimioterapia com dois dias por ciclo: o primeiro ciclo completo e uma falta no segundo
    const { rows: [pt] } = await db.query(`SELECT id, procedure_id FROM therapy_protocols WHERE tenant_id = $1 ORDER BY code LIMIT 1`, [T]), { rows: [ch] } = await db.query(`SELECT id, room_id FROM chairs WHERE tenant_id = $1 ORDER BY code LIMIT 1`, [T]);
    const { rows: [cic] } = await db.query(`INSERT INTO chemo_cycle_plans (tenant_id, code, patient_id, protocol_id, cycles, cycle_days, application_days, start_date, preferred_time, created_by) VALUES ($1, 'CIC-2026-990021', $2, $3, 4, 21, '{1,8}', current_date - 30, '09:00', 'ui') RETURNING id`, [T, pac.id, pt.id]);
    for (const [n, dd, atras, st] of [[1, 1, 30, 'realizado'], [1, 8, 23, 'realizado'], [2, 1, 9, 'faltou']]) await db.query(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, procedure_id, therapy_protocol_id, room_id, chair_id, start_at, end_at, source, created_by, cycle_number, cycle_day, cycle_plan_id) VALUES ($1, $2, 'medicacao', 'infusao', $3, $4, $5, $6, $7, $8, current_date - $9::int + time '12:00', current_date - $9::int + time '14:00', 'recepcao', 'ui', $10, $11, $12)`, [T, `AG-UI-21-${n}-${dd}`, st, pac.id, pt.procedure_id, pt.id, ch.room_id, ch.id, atras, n, dd, cic.id]);

    // pacientes: só pela data de nascimento
    await abrirAba(q, 'pacientes'); await q.fill('#pacNasc', '1941-02-28'); await q.click('#pacSearch button[type=submit]'); await q.waitForSelector('[data-pac-ver]');
    const li = await q.locator('#pacList').textContent(); check('busca pela data de nascimento: nome social, mãe e idade', /Dê Vinte/.test(li) && /Nome civil: Densidade Ui Vinte/.test(li) && /Mãe da Densidade/.test(li) && /1 paciente\(s\)/.test(li), li); await nada('#tab-pacientes', 'lista de pacientes'); await lado('pacientes');

    // resumo ao lado
    const olho = q.locator(`[data-pac-ver="${pac.id}"]`); await olho.focus(); await q.keyboard.press('Enter'); await q.waitForSelector('#fichaRapida .fr-dados'); const fr = q.locator('#fichaRapida');
    const tx = await fr.textContent(); check('resumo: alergia, mãe, próximo horário e CPF mascarado', /Dipirona/.test(tx) && /Mãe da Densidade/.test(tx) && /\*\*\*\.707\.707-\*\*/.test(tx) && /Dra\. Ana Souza/.test(tx) && !tx.includes('707.707.707-07'), tx); await nada('#fichaRapida', 'resumo do paciente');
    await q.click('#fichaRapida .cpf-ver'); check('quem pode vê o CPF ao clicar em Mostrar, e oculta de novo', /707\.707\.707-07/.test(await fr.textContent())); await q.click('#fichaRapida .cpf-ver'); check('CPF oculto de novo', !/707\.707\.707-07/.test(await fr.textContent()));
    await q.keyboard.press('Escape'); check('Esc fecha o resumo e devolve o foco', await fr.isHidden() && await olho.evaluate((x) => x === document.activeElement));

    // ficha
    await q.click(`[data-pac-ficha="${pac.id}"]`); await q.waitForSelector('.fp-grupos'); const fi = await q.locator('#fpRoot').textContent(); check('ficha: filiação, chegadas e CPF mascarado', /Filiação e responsáveis/.test(fi) && /Últimas chegadas/.test(fi) && !fi.includes('707.707.707-07'), fi.slice(0, 600)); await nada('#fpRoot', 'ficha do paciente');
    check('nenhum texto vaza do cartão da ficha', await q.evaluate(() => [...document.querySelectorAll('.fp-grupos dd')].every((d) => d.scrollWidth <= d.clientWidth + 1)));

    // prontuário em abas
    await abrirAba(q, 'prontuario'); await q.fill('#ppProntuario', 'PT-UI-21'); await q.click('#ppBuscar'); await q.waitForSelector('#ppCab [data-pp-doc]');
    const faixa = await q.locator('#ppFaixa').textContent(); check('faixa: nome social, idade completa, alergia e CPF mascarado', /Dê Vinte/.test(faixa) && /85 a|8\d a \d+ m \d+ d/.test(faixa) && /Alergia: Dipirona/.test(faixa) && /\*\*\*\.707\.707-\*\*/.test(faixa), faixa);
    check('as abas trazem a contagem e o admin vê Acessos', /Evoluções 2/.test((await q.locator('#peAba-evolucoes').textContent()).replace(/\s+/g, ' ')) && await q.locator('#peAba-acessos').count() === 1);
    for (const k of ['resumo', 'evolucoes', 'tratamento', 'exames', 'estadiamento', 'navegacao', 'cuidados', 'linha', 'anexos', 'acessos']) {
      await q.click(`#peAba-${k}`); await q.waitForFunction((x) => { const e = document.querySelector(`#pePainel-${x}`); return !e.hidden && !e.querySelector('.estado-carregando') && document.querySelectorAll('#ppCorpo [data-pe-painel]:not([hidden])').length === 1; }, k);
      check(`aba ${k}: abre sem erro`, !(await q.locator(`#pePainel-${k} .estado-erro`).count())); await nada('#ppCorpo', `prontuário, aba ${k}`); await lado(`aba ${k}`);
    }
    const ci = await q.locator('#peCiclos').textContent(); check('tratamento: o ciclo só conta com todos os dias de aplicação, e a falta aparece', /1 de 4 ciclo\(s\) realizado\(s\) · 1 falta\(s\)/.test(ci) && await q.locator('.pe-ciclos li').count() === 2 && await q.locator('.pe-ciclos .is-feito').count() === 1 && /D8/.test(ci), ci);
    check('acessos: a própria abertura já aparece', /\d+ acesso\(s\)/.test(await q.locator('#peAcessos').textContent()));
    await q.focus('#peAba-acessos'); await q.keyboard.press('Home'); check('Home e setas trocam de aba pelo teclado', await q.evaluate(() => document.activeElement.id === 'peAba-resumo' && document.activeElement.getAttribute('aria-selected') === 'true')); await q.keyboard.press('ArrowRight'); check('seta para a direita vai para Evoluções', await q.locator('#pePainel-evolucoes').isVisible());
    await q.fill('#peEvTexto', 'FADIGA'); check('evoluções: o texto filtra sem ligar para maiúsculas e mostra o total', /1 de 2/.test(await q.locator('#peEvTotal').textContent()) && await q.locator('#ppEvolucoes .pp-ev:visible').count() === 1); await q.fill('#peEvTexto', 'nada disso'); check('sem resultado: avisa e não deixa imprimir', await q.locator('#peEvVazio').isVisible() && await q.locator('#peEvImprimir').isDisabled());
    await q.fill('#peEvTexto', ''); await q.selectOption('#peEvTipo', 'consulta'); const [imp] = await Promise.all([q.context().waitForEvent('page'), q.click('#peEvImprimir')]); await imp.waitForSelector('article'); check('imprime só o que está filtrado, com as alergias', await imp.locator('article').count() === 1 && /Alergias: Dipirona/.test(await imp.locator('header').textContent())); await imp.close(); await q.selectOption('#peEvTipo', '');
    await q.click('#peProximos'); await q.waitForSelector('#modal[open]'); check('próximos agendamentos sem sair do prontuário', (await q.locator('#modal').textContent()).includes(cs.protocolo) && /Próximos \(1\)/.test(await q.locator('#peProximos').textContent())); await nada('#modal', 'próximos agendamentos'); await q.keyboard.press('Escape');
    await q.evaluate(() => { document.querySelector('#ppEvolucoes').style.minHeight = '3000px'; scrollTo(0, 1200); }); await q.waitForTimeout(300); check('a faixa do paciente continua à vista ao rolar', await q.evaluate(() => { const r = document.querySelector('#ppFaixa').getBoundingClientRect(); return r.top >= 0 && r.top < 160 && r.bottom > r.top; })); await q.evaluate(() => { document.querySelector('#ppEvolucoes').style.minHeight = ''; scrollTo(0, 0); });
    check('reabrir o mesmo paciente mantém a aba', await (async () => { await q.click('#ppBuscar'); await q.waitForTimeout(700); return q.locator('#pePainel-evolucoes').isVisible(); })());

    // agenda: cartão com os livres, legenda que filtra e resumo do paciente sem sair da grade
    await abrirAba(q, 'novo'); await q.selectOption('#nvEsp', { label: 'Oncologia Clínica' }); await q.waitForTimeout(1500); const alvo = Number(dia.slice(8));
    for (let k = 0; k < 2 && !(await q.locator('#nvCal').textContent()).includes(new Date(`${dia}T12:00`).toLocaleDateString('pt-BR', { month: 'long' }).replace(/^./, (c) => c.toUpperCase())) && dia.slice(0, 7) > new Date().toLocaleDateString('sv-SE').slice(0, 7); k++) { await q.click('#nvMesProx'); await q.waitForTimeout(1500); break; }
    await q.waitForSelector('#nvCards .aa-cardl');   // só depois do mês certo: no fim do mês o atual não tem mais vaga
    await q.evaluate((n) => [...document.querySelectorAll('#nvCal button')].find((x) => parseInt(x.textContent, 10) === n && !x.disabled)?.click(), alvo); await q.waitForFunction((d) => document.querySelector('#nvCards')?.textContent.includes(d), dia.split('-').reverse().join('/'));
    check('o cartão do médico traz os próximos livres e a prioridade', await q.locator('#nvCards [data-aa-livre]').count() > 0 && /1 prioridade/.test(await q.locator('#nvCards').textContent()), await q.locator('#nvCards').textContent()); await nada('#nvCards', 'cartões do dia');
    const hr = await q.locator('#nvCards [data-aa-livre]').first().getAttribute('data-aa-livre'); await q.locator('#nvCards [data-aa-livre]').first().click(); await q.waitForSelector('.aa-gd-t tr.is-alvo'); check('o horário livre abre a grade já na linha dele', await q.locator('tr.is-alvo').getAttribute('data-g-hora') === hr);
    const leg = q.locator('[data-g-leg-sit="agendado"], [data-g-leg-sit="confirmado"]').first(), sit = await leg.getAttribute('data-g-leg-sit'); await leg.click(); check('a legenda filtra e acompanha o campo Situação', await q.inputValue('#gfSit') === sit && await q.locator('.aa-gd-t tbody tr:visible').count() === await q.locator(`.aa-gd-t tbody tr[data-g-sit="${sit}"]`).count() && await leg.getAttribute('aria-pressed') === 'true');
    await leg.click(); check('outro clique tira o filtro', await q.inputValue('#gfSit') === ''); await nada('#nvHorarios', 'grade do médico');
    await q.locator(`[data-g-pac="${pac.id}"]`).first().click(); await q.waitForSelector('#fichaRapida .fr-dados'); check('o nome do paciente abre o resumo sem sair da grade', await q.locator('.aa-gd-t').isVisible() && /Dê Vinte/.test(await fr.textContent())); await q.keyboard.press('Escape');

    // celular
    const cel = await entrar(b, { ...devices['iPhone 13'] }), c = cel.p; await abrirAba(c, 'prontuario'); await c.fill('#ppProntuario', 'PT-UI-21'); await c.click('#ppBuscar'); await c.waitForSelector('#ppCab [data-pp-doc]'); await lado('prontuário no celular', c); await c.click('#peAba-anexos'); await lado('anexos no celular', c); await nada('#ppCorpo', 'prontuário no celular', c); await c.context().close();
    check('nenhum erro no console', !erros.length && !cel.erros.length, [...erros, ...cel.erros]); await db.end(); await q.context().close();
    }
    if (roda(8)) {
    secao('8. Todas as telas no celular (iPhone 13): sem rolagem lateral e alvos de toque de 24 px (ADR-521)');
    const cel = await entrar(b, { ...devices['iPhone 13'] });
    const telas = await cel.p.$$eval('#tabs button[data-tab]', (x) => [...new Set(x.map((b) => b.dataset.tab))]);
    const lateral = {}, pequenos = {};
    for (const t of telas) {
      await cel.p.evaluate((x) => document.querySelector(`#tabs button[data-tab="${x}"]`).click(), t);
      await cel.p.waitForTimeout(250);
      const r = await cel.p.evaluate((x) => {
        const sec = document.querySelector(`#tab-${x}`);
        if (!sec || sec.hidden) return null;
        const W = innerWidth, nome = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
        const rola = (e) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return true; } return false; };
        const vis = (e) => { const q = e.getBoundingClientRect(); return q.width > 0 && q.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
        const fora = [...sec.querySelectorAll('*')].filter((e) => vis(e) && e.getBoundingClientRect().right > W + 1 && !rola(e)).map(nome);
        const alvo = [...sec.querySelectorAll('button, select, summary, input:not([type=hidden]):not([type=checkbox]):not([type=radio]), [role=button]')]
          .filter((e) => vis(e) && !e.closest('[hidden]')).filter((e) => { const q = e.getBoundingClientRect(); return q.width < 24 || q.height < 24; })
          .map((e) => `${nome(e)} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`);
        return { larg: document.documentElement.scrollWidth > W + 1, fora: [...new Set(fora)].slice(0, 4), alvo: [...new Set(alvo)].slice(0, 4), nAlvo: alvo.length };
      }, t);
      if (!r) continue;
      if (r.larg || r.fora.length) lateral[t] = r.fora;
      if (r.nAlvo) pequenos[t] = r.alvo;
    }
    console.log(`     ${telas.length} telas; rolagem lateral em ${Object.keys(lateral).length}, alvos pequenos em ${Object.keys(pequenos).length}`);
    check('nenhuma tela com rolagem lateral no celular (tabelas rolam dentro da própria caixa)', !Object.keys(lateral).length, lateral);
    check('nenhum botão, seleção ou campo menor que 24 px no celular (WCAG 2.2, 2.5.8)', !Object.keys(pequenos).length, pequenos);
    check('nenhum erro no console (celular, todas as telas)', cel.erros.length === 0, cel.erros.slice(0, 5));
    }
    if (roda(9)) {
    secao('9. Tempo de abertura de cada tela e chamadas à API (ADR-521)');
    // login próprio, sem as atualizações de fundo (1, 2, 5, 10 min): aos 10 minutos disparam 8 juntas e contavam para a tela aberta naquela hora
    const { p } = await entrar(b, { viewport: { width: 1440, height: 1000 } }, () => {
      const f0 = window.setInterval; window.setInterval = (f, ms, ...a) => (ms >= 60000 ? 0 : f0(f, ms, ...a));
    });
    await p.evaluate(() => {
      const w = window; if (w.__med) return; w.__med = { pend: 0, total: 0 };
      const f0 = w.fetch.bind(w);
      w.fetch = (...a) => { w.__med.pend++; w.__med.total++; return f0(...a).finally(() => { w.__med.pend--; }); };
    });
    const telas = await p.$$eval('#tabs button[data-tab]', (x) => [...new Set(x.map((b) => b.dataset.tab))]);
    const med = [];
    for (const t of telas) {
      const r = await p.evaluate(async (x) => {
        const m = window.__med; const t0 = performance.now(), n0 = m.total;
        document.querySelector(`#tabs button[data-tab="${x}"]`).click();
        let quieto = 0, fim = t0;
        while (performance.now() - t0 < 10000) {
          await new Promise((r) => setTimeout(r, 25));
          if (m.pend === 0) { if (!quieto) { quieto = performance.now(); fim = quieto; } if (performance.now() - quieto > 200) break; } else quieto = 0;
        }
        return { ms: Math.round(fim - t0), n: m.total - n0 };
      }, t);
      med.push({ t, ...r });
    }
    med.sort((a, b) => b.ms - a.ms);
    const TETO_MS = 2500, TETO_N = 8;
    console.log(`     ${med.length} telas; mais lentas: ${med.slice(0, 8).map((m) => `${m.t} ${m.ms} ms/${m.n}`).join(', ')}`);
    const muitas = [...med].sort((a, b) => b.n - a.n);
    console.log(`     mais chamadas: ${muitas.slice(0, 8).map((m) => `${m.t} ${m.n}`).join(', ')}`);
    if (process.env.UI_MED) require('node:fs').writeFileSync(process.env.UI_MED, JSON.stringify(med, null, 1));
    check(`toda tela abre em até ${TETO_MS} ms (servidor local)`, med.every((m) => m.ms <= TETO_MS), med.filter((m) => m.ms > TETO_MS));
    check(`nenhuma tela faz mais de ${TETO_N} chamadas à API ao abrir`, med.every((m) => m.n <= TETO_N), muitas.filter((m) => m.n > TETO_N));
    }
    if (roda(10)) {
    secao('10. Diálogos e teclado: o primeiro diálogo de cada tela (axe, foco ao abrir, Esc fecha e o foco volta) (ADR-521)');
    await p.addScriptTag({ path: AXE }).catch(() => {});
    const telas = await p.$$eval('#tabs button[data-tab]', (x) => [...new Set(x.map((b) => b.dataset.tab))]);
    const ABRE = /^(\+\s*)?(Nov[oa]|Adicionar|Registrar|Cadastrar|Incluir|Editar|Abrir)\b/;
    const probl = {}; let abertos = 0;
    for (const t of telas) {
      await p.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
      await p.evaluate((x) => document.querySelector(`#tabs button[data-tab="${x}"]`).click(), t);
      await p.waitForTimeout(300);
      const alvo = await p.evaluate(({ x, re }) => {
        const sec = document.querySelector(`#tab-${x}`); if (!sec || sec.hidden) return null;
        const b = [...sec.querySelectorAll('button')].find((e) => e.offsetParent && !e.disabled && new RegExp(re).test(e.textContent.trim()));
        if (!b) return null; b.setAttribute('data-ui-abre', '1'); return b.textContent.trim().slice(0, 40);
      }, { x: t, re: ABRE.source });
      if (!alvo) continue;
      await p.focus('[data-ui-abre="1"]'); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
      const r = await p.evaluate(async () => {
        const d = document.querySelector('dialog[open]'); if (!d) return null;
        const nome = d.getAttribute('aria-labelledby') ? document.getElementById(d.getAttribute('aria-labelledby'))?.textContent.trim() : d.getAttribute('aria-label');
        const v = await window.axe.run(d, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
        return { id: d.id, nome: nome ?? '', focoDentro: d.contains(document.activeElement), v: v.violations.map((y) => `${y.id}: ${y.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`) };
      });
      if (!r) { await p.evaluate(() => document.querySelector('[data-ui-abre]')?.removeAttribute('data-ui-abre')); continue; }
      abertos++;
      await p.keyboard.press('Escape'); await p.waitForTimeout(300);
      const fim = await p.evaluate(() => ({ fechou: !document.querySelector('dialog[open]'), voltou: document.activeElement?.getAttribute('data-ui-abre') === '1' }));
      await p.evaluate(() => document.querySelector('[data-ui-abre]')?.removeAttribute('data-ui-abre'));
      const erros = [...r.v, !r.nome && 'o diálogo não tem nome (aria-labelledby/aria-label)', !r.focoDentro && 'o foco não entrou no diálogo',
        !fim.fechou && 'Esc não fechou', fim.fechou && !fim.voltou && 'o foco não voltou ao botão que abriu'].filter(Boolean);
      if (erros.length) probl[`${t} (${alvo})`] = erros;
    }
    await p.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
    console.log(`     ${abertos} diálogos abertos pelo teclado em ${telas.length} telas`);
    check('ao menos 20 diálogos testados', abertos >= 20, abertos);
    check('diálogos sem problema de acessibilidade, com nome, foco dentro, Esc e foco de volta', !Object.keys(probl).length, probl);
    }
    if (roda(22)) {
    secao('22. Paciente pelo CPF ou nome no campo, atualizar sem aviso e rascunho devolvido (ADR-708)');
    const { p: q, erros: e22 } = await entrar(b, { viewport: { width: 1440, height: 1000 } }); paginaAtual = q;
    let avisos = 0; q.on('dialog', async (d) => { if (d.type() === 'beforeunload') avisos++; await d.accept(); });
    const tela = (sel) => q.locator(sel).evaluate((e) => Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get.call(e));
    await abrirAba(q, 'prontuario'); await q.fill('#ppProntuario', 'maria apa'); await q.waitForSelector('#pbLista [data-pb]'); await q.press('#ppProntuario', 'ArrowDown'); await q.press('#ppProntuario', 'Enter');
    await q.waitForSelector('#peIdent h3');
    check('o campo mostra o nome, com o CPF e o prontuário abaixo, e a tela recebe o prontuário', (await tela('#ppProntuario')) === MARIA.nome && (await valorDe(q.locator('#ppProntuario'))) === MARIA.pr
      && new RegExp(`CPF .*${MARIA.pr}`).test(await q.locator('#ppProntuario + .pb-nome').textContent()), [await tela('#ppProntuario'), await valorDe(q.locator('#ppProntuario'))]);
    const v22 = await axe(q, '#tab-prontuario'); check('acessibilidade: campo com o nome do paciente', !v22.length, v22);
    if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/busca-nome.png` });
    await q.fill('#ppProntuario', 'PR-000104'); await q.click('#ppBuscar'); await q.waitForFunction(() => /Pedro Henrique/.test(document.querySelector('#peIdent h3')?.textContent));
    await q.waitForTimeout(400); check('prontuário digitado também abre, e o campo passa a mostrar o nome', /^Pedro Henrique/.test(await tela('#ppProntuario')) && (await valorDe(q.locator('#ppProntuario'))) === 'PR-000104', await tela('#ppProntuario'));
    await q.locator('#ppProntuario').press('End'); await q.keyboard.type('x'); check('mexer no texto solta o paciente escolhido', !(await valorDe(q.locator('#ppProntuario'))).startsWith('PR-') && !(await q.locator('#ppProntuario + .pb-nome').count()));
    const env = await q.evaluate(async (pr) => { const f = document.createElement('form'); f.innerHTML = `<input name="prontuario" placeholder="Prontuário" value="${pr}">`; document.querySelector('#tab-prontuario').append(f); await new Promise((r) => setTimeout(r, 900));
      const el = f.elements[0], r = [Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get.call(el), new FormData(f).get('prontuario')]; f.remove(); return r; }, MARIA.pr);
    check('formulário já preenchido: mostra o nome e envia o prontuário', env[0] === MARIA.nome && env[1] === MARIA.pr, env);

    // formulário pela metade: atualizar não pergunta nada e devolve o que foi digitado, mesmo em campo sem id
    const alvo = await q.evaluate(() => { const t = [...document.querySelectorAll('#app .tab form[id] input[name]:not([id])')].find((e) => ['text', ''].includes(e.getAttribute('type') ?? '') && !e.dataset.pb && !e.form.querySelector('[type=hidden]') && !e.closest('dialog, details:not([open]), [data-sem-rascunho]')
      && document.querySelector(`#tabs button[data-tab="${e.closest('.tab').id.slice(4)}"]`)); return { tab: t.closest('.tab').id.slice(4), sel: `#${t.form.id} [name="${t.name}"]` }; });
    await abrirAba(q, alvo.tab); await q.locator(alvo.sel).evaluate((e) => { let n = e; while (n) { if (n.tagName === 'DETAILS') n.open = true; if (n.hidden && !n.matches('.tab')) n.hidden = false; n = n.parentElement; } });
    await q.fill(alvo.sel, 'Rascunho 708'); await q.reload(); await q.waitForSelector('#app:not([hidden])', { timeout: 15000 }); await q.waitForTimeout(3200);
    check(`atualizar não abre "Sair do site?" e devolve o que foi digitado (${alvo.tab})`, avisos === 0 && (await q.locator(alvo.sel).inputValue()) === 'Rascunho 708', { avisos, alvo, v: await q.locator(alvo.sel).inputValue() });
    check('nenhum erro de JavaScript', !e22.length, e22); await q.context().close();
    }
    if (roda(23)) {
    secao('23. Atendimentos sem desfecho, recurso de negativa e qualidade de vida (ADR-709 a 711)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel, pg = q) => { if (process.env.UI_SHOT) await (sel ? pg.locator(sel) : pg).screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, ...(sel ? {} : { fullPage: true }) }); };
    const nada = async (sel, n, pg = q) => { const v = await axe(pg, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const um = async (sql, v) => (await db.query(sql, v)).rows[0];
    const pac = await um(`INSERT INTO patients (tenant_id, medical_record, name, birth_date, phone_whatsapp) VALUES ($1, 'PT-UI-23', 'Desfecho Ui Vinte', '1970-02-02', '+5511986450723') RETURNING id`, [T]);
    const sala = await um(`INSERT INTO rooms (tenant_id, name, kind) VALUES ($1, 'Consultório Ui 23', 'consultorio') RETURNING id`, [T]), med = await um(`INSERT INTO professionals (tenant_id, name, kind, council) VALUES ($1, 'Dra. Desfecho Ui', 'medico', 'CRM-SP 230230') RETURNING id`, [T]);
    const proc = await um(`SELECT id FROM procedures WHERE tenant_id = $1 AND name ILIKE 'retorno%' LIMIT 1`, [T]), conv = await um(`SELECT id FROM insurers WHERE tenant_id = $1 AND kind = 'convenio' AND active ORDER BY name LIMIT 1`, [T]);
    const marcar = async (n, dias, status, fin) => { const a = await um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, start_at, end_at, source, created_by) VALUES ($1, $2, 'consulta', 'retorno', $3, $4, $5, $6, $7,
        date_trunc('day', now()) + make_interval(days => $8::int, hours => 15), date_trunc('day', now()) + make_interval(days => $8::int, hours => 15, mins => 20), 'recepcao', 'ui') RETURNING id`, [T, `AG-UI-23${n}`, status, pac.id, med.id, proc.id, sala.id, dias]);
      await db.query(`INSERT INTO financial_records (tenant_id, appointment_id, patient_id, insurer_id, status) VALUES ($1, $2, $3, $4, $5)`, [T, a.id, pac.id, conv.id, fin]); return a.id; };
    await marcar('A', -2, 'agendado', 'pendente_autorizacao'); await marcar('B', -3, 'confirmado', 'pendente_autorizacao'); const veio = await marcar('C', -4, 'faltou', 'pendente_autorizacao');
    await db.query(`INSERT INTO auto_no_shows (tenant_id, appointment_id, previous_status, previous_billing, notified) VALUES ($1, $2, 'agendado', 'pendente_autorizacao', false)`, [T, veio]); await marcar('D', 5, 'agendado', 'negado');

    // sem desfecho
    await abrirAba(q, 'semdesfecho'); await q.waitForSelector('#sdfLista [data-sdf]'); await q.selectOption('#sdfMedico', { label: 'Dra. Desfecho Ui' });
    check('lista os dias passados em aberto, filtra pelo médico e explica a regra', (await q.locator('#sdfLista [data-sdf]').count()) === 2 && /Falta automática ligada/.test(await q.locator('#sdfRegra').textContent()) && /nenhum sinal/.test(await q.locator('#sdfLista').textContent()));
    await nada('#tab-semdesfecho', 'atendimentos sem desfecho'); await foto('semdesfecho');
    check('sem marcar ninguém, os botões ficam desligados', await q.locator('#sdfRealizado').isDisabled()); await q.check('#sdfTodos'); check('marcar todos conta no botão', (await q.textContent('#sdfRealizado')) === 'Marcar realizado (2)');
    await q.uncheck('#sdfTodos'); await q.locator('#sdfLista [data-sdf]').first().check(); await q.click('#sdfRealizado'); await q.waitForSelector('#modal [name="motivo"]'); await nada('#modal', 'marcar realizado'); await q.click('#modalOk'); await q.waitForFunction(() => document.querySelectorAll('#sdfLista [data-sdf]').length === 1);
    await q.locator('#sdfLista [data-sdf]').first().check(); await q.click('#sdfFalta'); await q.waitForSelector('#modal [name="motivo"]'); await q.click('#modalOk'); await q.waitForFunction(() => ![...document.querySelectorAll('#sdfLista tr')].some((t) => /Desfecho Ui Vinte/.test(t.textContent)));
    const sts = (await db.query(`SELECT string_agg(status::text, ',' ORDER BY protocol) AS s FROM appointments WHERE protocol IN ('AG-UI-23A', 'AG-UI-23B')`)).rows[0].s; check('um realizado e uma falta gravados', sts.split(',').sort().join() === 'faltou,realizado', sts);
    await q.click(`[data-sdf-veio="${veio}"]`); await q.waitForSelector('#modal [name="motivo"]'); await q.fill('#modal [name="motivo"]', 'Chegou e não retirou senha'); await q.click('#modalOk'); await q.waitForFunction(() => /corrigida por/.test(document.querySelector('#sdfAuto').textContent)); check('a falta do sistema é corrigida pela tela', true);
    await q.click('#sdfConfig'); await q.waitForSelector('#modal [name="ligada"]'); await q.selectOption('#modal [name="ligada"]', 'nao'); await q.click('#modalOk'); await q.waitForFunction(() => /desligada/.test(document.querySelector('#sdfRegra').textContent)); await http('PUT', '/unresolved-appointments/settings', { ligada: true, avisar: true }); check('o administrador desliga a regra', true);

    // recurso de negativa
    await abrirAba(q, 'recursonegativa'); await q.locator('#rngSem tr', { hasText: 'Desfecho Ui Vinte' }).locator('button').click(); await q.waitForSelector('#modal [name="motivo_tipo"]'); await nada('#modal', 'abrir recurso');
    await q.fill('#modal [name="motivo"]', 'Procedimento fora da diretriz'); if (!(await q.inputValue('#modal [name="responsavel"]'))) await q.fill('#modal [name="responsavel"]', 'Equipe'); await q.click('#modalOk'); await q.waitForSelector('#rngForm');
    check('o recurso abre avisando que a resposta pode não chegar a tempo', /pode não chegar antes/.test(await q.locator('#rngDetalhe [role="alert"]').textContent())); await nada('#tab-recursonegativa', 'recurso em preparo');
    await q.fill('#rngForm [name="texto"]', 'O tratamento é indicado para o caso e a espera traz risco ao paciente.'); await q.check('#rngForm [data-doc="0"]'); await q.fill('#rngOutro', 'Parecer da equipe'); await foto('recurso');
    const [imp] = await Promise.all([q.context().waitForEvent('page'), q.click('#rngImprimir')]); await imp.waitForLoadState(); check('imprime o recurso com o texto gravado', /espera traz risco/.test(await imp.locator('body').textContent())); await imp.close();
    await q.click('#rngEnviar'); await q.waitForSelector('#modal [name="protocolo"]'); check('ao enviar, avisa o que falta juntar', /Relatório médico/.test(await q.locator('#modal').textContent())); await q.fill('#modal [name="protocolo"]', 'OP-23'); await q.click('#modalOk'); await q.waitForSelector('#rngResultado');
    check('enviado: protocolo, prazo e andamento', /OP-23/.test(await q.locator('#rngDetalhe').textContent()) && /Parecer da equipe/.test(await q.locator('#rngDetalhe').textContent())); await nada('#tab-recursonegativa', 'recurso enviado');
    await q.click('#rngResultado'); await q.waitForSelector('#modal [name="senha"]'); await q.fill('#modal [name="senha"]', 'SENHA23'); await q.click('#modalOk'); await q.waitForFunction(() => /Aceito/.test(document.querySelector('#rngDetalhe').textContent));
    check('aceito: a senha vai para o agendamento', (await um(`SELECT authorization_number AS n FROM financial_records f JOIN appointments a ON a.id = f.appointment_id WHERE a.protocol = 'AG-UI-23D'`)).n === 'SENHA23');

    // qualidade de vida: consultório, curva, revisão, prontuário e portal
    const boas = { energia: 4, dor: 0, tarefas: 4, cuidado: 0, tristeza: 1, prazer: 3, apoio: 4, peso: 0, geral: 9 }; await db.query(`INSERT INTO quality_of_life_answers (tenant_id, code, patient_id, channel, answers, score, domains, worsened, reasons, recorded_by, answered_at) VALUES ($1, 'QDV-2020-000023', $2, 'equipe', $3, 93, '{"corpo":100,"dia_a_dia":100,"emocoes":75,"convivio":100,"geral":90}', false, '{}', 'ui', now() - interval '9 days')`, [T, pac.id, JSON.stringify(boas)]);
    const link = (await http('POST', '/portal/links', { prontuario: 'PT-UI-23' })).link.replace(/^https?:\/\/[^/]+/, URL), cel = await (await b.newContext({ ...devices['iPhone 13'], bypassCSP: true })).newPage(); await cel.goto(link); await cel.fill('[name="nascimento"]', '1970-02-02'); await cel.click('button[type="submit"]'); await cel.click('a:has-text("Responder agora")');
    await nada('body', 'questionário no portal', cel); await foto('portal-qualidade', null, cel); check('questionário no celular: não rola de lado', await cel.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    for (const [k, v] of Object.entries({ energia: 1, dor: 3, tarefas: 1, cuidado: 2, tristeza: 3, prazer: 1, apoio: 4, peso: 2 })) await cel.check(`[name="${k}"][value="${v}"]`); await cel.selectOption('#geral', '3'); await cel.click('button[type="submit"]'); await cel.waitForURL(/m=qualidade_piora/);
    check('o paciente vê a orientação e quando responde de novo', /semana foi mais difícil/.test(await cel.locator('body').textContent()) && /Pode responder de novo/.test(await cel.locator('body').textContent())); await cel.context().close();
    await abrirAba(q, 'qualidadevida'); await q.locator('#qdvRevisar tr', { hasText: 'Desfecho Ui Vinte' }).locator('[data-qdv-pac]').click(); await q.waitForSelector('#qdvPaciente .fi-graf'); check('a curva aparece para o total e os 5 temas', (await q.locator('#qdvPaciente .fi-graf').count()) === 6);
    await nada('#tab-qualidadevida', 'qualidade de vida'); await foto('qualidade');
    await q.locator('#qdvRevisar tr', { hasText: 'Desfecho Ui Vinte' }).locator('[data-qdv-rev]').click(); await q.fill('#modal [name="conduta"]', 'Consulta adiantada'); await q.click('#modalOk'); await q.waitForFunction(() => !/Desfecho Ui Vinte/.test(document.querySelector('#qdvRevisar').textContent)); check('conduta registrada tira da fila', true);
    await q.fill('#qdvBusca', 'PT-UI-23'); await q.click('#qdvNova'); await q.waitForSelector('#qdvForm form'); await nada('#qdvForm', 'questionário no consultório'); await foto('qualidade-form', '#qdvForm');
    for (const [k, v] of Object.entries(boas)) if (k !== 'geral') await q.check(`#qdvForm [name="${k}"][value="${v}"]`); await q.selectOption('#qdvForm [name="geral"]', '9'); await q.click('#qdvForm .primary'); await q.waitForFunction(() => /Consulta adiantada/.test(document.querySelector('#qdvPaciente').textContent)); check('resposta no consultório gravada, e a conduta aparece no histórico', (await q.locator('#qdvPaciente tbody tr').count()) >= 3);
    await abrirAba(q, 'prontuario'); await q.fill('#ppProntuario', 'PT-UI-23'); await q.click('#ppBuscar'); await q.waitForSelector('#peIdent h3'); await q.click('#peAba-cuidados'); await q.waitForSelector('#peQdv .fi-graf'); await nada('#pePainel-cuidados', 'qualidade de vida no prontuário'); await foto('pep-qualidade', '#peQdv'); check('o prontuário mostra a curva em Cuidados', /de 100/.test(await q.locator('#peQdv').textContent()));
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); for (const t of ['semdesfecho', 'recursonegativa', 'qualidadevida']) { await abrirAba(q, t); await q.waitForTimeout(500); check(`${t} no celular: não rola de lado`, await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); }
    await db.end(); check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
    if (roda(24)) {
    secao('24. Sobrevida, regulação do SUS, cuidador e luto (ADR-712 a 714)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel, pg = q) => { if (process.env.UI_SHOT) await (sel ? pg.locator(sel) : pg).screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, ...(sel ? {} : { fullPage: true }) }); };
    const nada = async (sel, n, pg = q) => { const v = await axe(pg, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const um = async (sql, v) => (await db.query(sql, v)).rows[0];
    const pessoa = async (pr, nome, fone, cpf = null) => um(`INSERT INTO patients (tenant_id, medical_record, name, birth_date, phone_whatsapp, cpf) VALUES ($1, $2, $3, '1960-02-02', $4, $5) RETURNING id`, [T, pr, nome, fone, cpf]);
    const reg = await pessoa('PT-UI-24', 'Regulada Ui Vinte', '+5511986450724', '72472400190');
    // 72 fichas em quatro estádios, com óbitos mais cedo nos estádios mais altos
    await db.query(`WITH n AS (SELECT i, (i % 4) AS e FROM generate_series(1, 72) i), p AS (INSERT INTO patients (tenant_id, medical_record, name, birth_date, phone_whatsapp) SELECT $1, 'PT-SBV-' || i, 'Sobrevida Ui ' || i, '1955-01-01', '+55119864' || (60000 + i) FROM n RETURNING id, medical_record)
      INSERT INTO cancer_cases (tenant_id, code, patient_id, topography, diagnosis_date, diagnosis_basis, stage_group, created_by) SELECT $1, 'RHC-2020-9' || lpad(i::text, 4, '0'), p.id, 'C71.9', current_date - 700 - i * 15, 'imagem', (ARRAY['IA', 'II', 'IIIB', 'IV'])[e + 1], 'ui' FROM n JOIN p ON p.medical_record = 'PT-SBV-' || i`, [T]);
    await db.query(`INSERT INTO patient_deaths (tenant_id, patient_id, death_date, source, summary, created_by) SELECT $1, f.patient_id, f.diagnosis_date + (1100 - 260 * (i % 4)) * (i % 7 + 1) / 7, 'familia', '{}', 'ui' FROM (SELECT f.*, split_part(p.medical_record, '-', 3)::int AS i FROM cancer_cases f JOIN patients p ON p.id = f.patient_id WHERE p.medical_record LIKE 'PT-SBV-%') f WHERE i % 5 <= i % 4 AND f.diagnosis_date + (1100 - 260 * (i % 4)) * (i % 7 + 1) / 7 < current_date`, [T]);
    await db.query(`INSERT INTO cancer_follow_ups (tenant_id, case_id, patient_id, contact_on, outcome, source, created_by) SELECT $1, f.id, f.patient_id, current_date - 20 - split_part(p.medical_record, '-', 3)::int, 'vivo_sem_doenca', 'telefone', 'ui' FROM cancer_cases f JOIN patients p ON p.id = f.patient_id WHERE p.medical_record LIKE 'PT-SBV-%' AND split_part(p.medical_record, '-', 3)::int % 6 <> 0 AND NOT EXISTS (SELECT 1 FROM patient_deaths o WHERE o.patient_id = p.id)`, [T]);

    // sobrevida
    await abrirAba(q, 'sobrevida'); await q.waitForSelector('#sbvGraf svg'); await q.selectOption('#sbvFiltros [name="tumor"]', 'C71'); await q.waitForFunction(() => /18 caso/.test(document.querySelector('.sbv-leg')?.textContent ?? ''));
    check('quatro curvas, com legenda, rótulo em cada uma e a tabela de valores', (await q.locator('#sbvGraf .sbv-linha').count()) === 4 && (await q.locator('.sbv-leg li').count()) === 4 && (await q.locator('#sbvGraf .sbv-rot').count()) === 4 && /em risco/.test(await q.locator('#sbvCurvas table').textContent()) && /Poucos casos/.test(await q.locator('#sbvCurvas').textContent()));
    const cx = await q.locator('#sbvGraf svg').boundingBox(); await q.mouse.move(cx.x + cx.width * 0.4, cx.y + 80); check('passar o mouse mostra o mês e as quatro porcentagens', /meses.*Estádio I:.*Estádio IV:/s.test(await q.locator('.sbv-dica').textContent())); await foto('sobrevida-grafico', '.sbv-fig'); await q.mouse.move(5, 5);
    await nada('#tab-sobrevida', 'sobrevida'); await foto('sobrevida');
    await q.evaluate(async () => { document.documentElement.dataset.tema = 'escuro'; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); await Promise.allSettled(document.getAnimations().filter((x) => x.effect.getTiming().iterations !== Infinity).map((x) => x.finished)); });   // os botões trocam de cor aos poucos: medir só no fim
    await nada('#tab-sobrevida', 'sobrevida no tema escuro'); await foto('sobrevida-escuro'); await q.evaluate(() => { delete document.documentElement.dataset.tema; });
    const antes = await q.locator('#sbvSem tbody tr').count(); await q.locator('#sbvSem [data-sbv-reg]').first().click(); await q.waitForSelector('#modal [name="situacao"]'); await q.selectOption('#modal [name="situacao"]', 'vivo_com_doenca'); await q.click('#modalOk');
    await q.waitForFunction((n) => document.querySelectorAll('#sbvSem tbody tr').length === n - 1, antes); check('registrar o contato tira o paciente da lista', true);
    await q.selectOption('#sbvFiltros [name="comparar"]', 'geral'); await q.waitForFunction(() => document.querySelectorAll('#sbvGraf .sbv-linha').length === 1); check('uma curva só não precisa de legenda', (await q.locator('.sbv-leg').count()) === 0);
    await q.locator('#sbvSem [data-sbv-ver]').first().click(); await q.waitForSelector('#sbvPaciente .sbv-ficha'); await nada('#sbvPaciente', 'ficha da sobrevida');

    // regulação: digitar, agendar, dar baixa, planilha e vagas
    const proc = await um(`SELECT id, name FROM procedures WHERE tenant_id = $1 AND name ILIKE 'retorno%' AND active LIMIT 1`, [T]), sala = await um(`INSERT INTO rooms (tenant_id, name, kind) VALUES ($1, 'Consultório Ui 24', 'consultorio') RETURNING id`, [T]), med = await um(`INSERT INTO professionals (tenant_id, name, kind, council) VALUES ($1, 'Dra. Regulação Ui', 'medico', 'CRM-SP 240240') RETURNING id`, [T]);
    const ag = await um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, start_at, end_at, source, created_by) VALUES ($1, 'AG-UI-24', 'consulta', 'retorno', 'agendado', $2, $3, $4, $5, date_trunc('day', now()) + interval '39 hours', date_trunc('day', now()) + interval '39 hours 20 minutes', 'recepcao', 'ui') RETURNING id`, [T, reg.id, med.id, proc.id, sala.id]);
    await abrirAba(q, 'regulacao'); await q.waitForSelector('#rgsAcoes:not([hidden])'); await q.click('#rgsNova'); await q.waitForSelector('#modal [name="codigo"]'); const hj = await q.evaluate(() => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }));
    await q.fill('#modal [name="codigo"]', '424.000.001'); await q.fill('#modal [name="prontuario"]', 'PT-UI-24'); await q.selectOption('#modal [name="procedimento_id"]', proc.id); await q.fill('#modal [name="data"]', hj); await q.selectOption('#modal [name="risco"]', 'amarelo'); await foto('regulacao-nova'); await q.click('#modalOk'); await q.waitForSelector('#rgsAg');
    check('solicitação digitada: aberta, com o prazo perto e o agendamento do paciente para escolher', /424000001/.test(await q.locator('#rgsDetalhe').textContent()) && /Prazo em até 3 dias/.test(await q.locator('#rgsDetalhe').textContent()) && (await q.locator('#rgsAg option').count()) === 2);
    await nada('#tab-regulacao', 'regulação'); await foto('regulacao'); await q.selectOption('#rgsAg', ag.id); await q.click('#rgsLigar'); await q.waitForFunction(() => /Agendada/.test(document.querySelector('#rgsDetalhe').textContent));
    check('agendada: sem baixa nem devolução', (await q.locator('#rgsBaixa, #rgsDevolver').count()) === 0); await db.query(`UPDATE appointments SET status = 'faltou' WHERE id = $1`, [ag.id]);
    await q.locator('#rgsLista [data-rgs]').first().click(); await q.waitForSelector('#rgsBaixa'); await q.click('#rgsBaixa'); await q.waitForSelector('#modal [name="resultado"]'); await q.click('#modalOk'); await q.waitForFunction(() => /Baixa: faltou/.test(document.querySelector('#rgsDetalhe').textContent)); check('a falta da agenda vira a baixa', true);
    const csv = `Código da solicitação;CPF;Procedimento;Data;Hora\r\n424000002;72472400190;${proc.name};${hj.split('-').reverse().join('/')};08:30\r\n424000003;00000000191;${proc.name};${hj.split('-').reverse().join('/')};\r\n`;
    await q.setInputFiles('#rgsArquivo', { name: 'regulados.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') }); await q.waitForSelector('#rgsImportar'); check('planilha conferida antes de gravar, com o erro explicado', /Paciente não encontrado/.test(await q.locator('#rgsPlanilha').textContent())); await nada('#rgsPlanilha', 'planilha da regulação'); await foto('regulacao-planilha', '#rgsPlanilha');
    await q.click('#rgsImportar'); await q.waitForFunction(() => /1 importada/.test(document.querySelector('#rgsPlanilha').textContent)); check('importa só a linha certa', (await um(`SELECT count(*)::int AS n FROM regulation_requests WHERE origin = 'planilha'`)).n === 1); await q.click('#rgsPlFechar');
    await q.click('#rgsOferta'); await q.waitForSelector('#modal [name="quantidade"]'); await q.selectOption('#modal [name="procedimento_id"]', proc.id); await q.fill('#modal [name="quantidade"]', '10'); await q.click('#modalOk'); await q.waitForSelector('[data-rgs-dv]'); await q.click('[data-rgs-dv]'); await q.waitForSelector('#modal [name="motivo"]'); await q.fill('#modal [name="quantidade"]', '3'); await q.fill('#modal [name="motivo"]', 'Médico em férias'); await q.click('#modalOk');
    await q.waitForSelector('#rgsVagas details'); check('vagas do mês: oferecidas, ocupadas e devolvidas', /10/.test(await q.locator('#rgsVagas tbody').textContent())); await foto('regulacao-vagas');

    // cuidador e luto
    await abrirAba(q, 'cuidador'); await q.waitForSelector('#cdlResumo b'); await q.fill('#cdlBusca', 'PT-UI-24'); await q.click('#cdlNova'); await q.waitForSelector('#cdlForm form'); await nada('#cdlForm', 'questionário do cuidador'); await foto('cuidador-form', '#cdlForm');
    await q.fill('#cdlForm [name="cuidador"]', 'Filha da Regulada'); await q.selectOption('#cdlForm [name="parentesco"]', 'filho'); for (const [k, v] of Object.entries({ cansaco: 4, sono: 4, saude: 3, vida: 3, dinheiro: 2, preparo: 2, animo: 3, rede: 1, medo: 'nao', ajuda: 'sim' })) await q.check(`#cdlForm [name="${k}"][value="${v}"]`);
    await q.click('#cdlForm .primary'); await q.waitForSelector('#cdlRevisar [data-cdl-rev]'); check('sobrecarga alta e pedido de ajuda vão para a revisão', /Sobrecarga alta \(75 de 100\)/.test(await q.locator('#cdlRevisar').textContent()) && /Pediu para conversar/.test(await q.locator('#cdlRevisar').textContent()));
    await abrirAba(q, 'prontuario'); await q.fill('#ppProntuario', 'PT-UI-24'); await q.click('#ppBuscar'); await q.waitForSelector('#peIdent h3'); await q.click('#peAba-cuidados'); await q.waitForSelector('#peCuidador .pe-cartao'); check('o prontuário mostra quem cuida', /Filha da Regulada/.test(await q.locator('#peCuidador').textContent()));
    await abrirAba(q, 'cuidador'); await q.locator('[data-cdl-rev]').first().click(); await q.fill('#modal [name="conduta"]', 'Psicologia amanhã'); await q.click('#modalOk'); await q.waitForSelector('#cdlRevisar .estado-vazio'); check('conduta registrada, sai da fila', true);
    await db.query(`INSERT INTO patient_deaths (tenant_id, patient_id, death_date, source, summary, created_by) VALUES ($1, $2, $3::date - 40, 'hospital', '{}', 'ui')`, [T, reg.id, hj]); await q.click('#cdlAtualizar');
    await q.locator('#cdlSem tr', { hasText: 'Regulada Ui Vinte' }).locator('[data-cdl-abrir]').click(); await q.waitForSelector('#modal [name="familiar"]'); await q.fill('#modal [name="familiar"]', 'Filha da Regulada'); await q.selectOption('#modal [name="parentesco"]', 'filho'); await q.fill('#modal [name="telefone"]', '(11) 98645-0725'); await q.click('#modalOk'); await q.waitForSelector('#cdlFamilias [data-cdl-ct]');
    check('família acompanhada: o contato de hoje e os próximos', (await q.locator('#cdlFamilias .cdl-linha li').count()) === 4 && /Contatar hoje/.test(await q.locator('#cdlFamilias').textContent())); await nada('#tab-cuidador', 'cuidador e luto'); await foto('cuidador');
    await q.click('#cdlFamilias [data-cdl-ct]'); await q.waitForSelector('#modal [data-checks="sinais"]'); await foto('luto-contato'); await q.check('#modal [value="ideia_morte"]'); await q.fill('#modal [name="nota"]', 'Chorou muito'); await q.fill('#modal [name="encaminhamento"]', 'Pronto atendimento com a irmã'); await q.click('#modalOk'); await q.waitForSelector('#cdlFamilias .is-feito'); check('contato registrado com o encaminhamento', /Encaminhado: Pronto atendimento/.test(await q.locator('#cdlFamilias').textContent()));
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); const passam = () => q.evaluate(() => (document.documentElement.scrollWidth <= innerWidth + 1 ? [] : [`página com ${document.documentElement.scrollWidth}`, ...[...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.table-wrap, table')).slice(0, 8).map((e) => `${e.tagName}#${e.id}.${e.className}: ${Math.round(e.getBoundingClientRect().right)}`)]));
    for (const t of ['sobrevida', 'regulacao', 'cuidador']) { await abrirAba(q, t); await q.waitForTimeout(700); const largos = await passam(); check(`${t} no celular: não rola de lado`, !largos.length, largos); await foto(`${t}-celular`); }
    await db.end(); check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
    if (roda(25)) {
    secao('25. Ligação após a quimio, alto custo e dose planejada e realizada (ADR-715 a 717)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel, pg = q) => { if (process.env.UI_SHOT) await (sel ? pg.locator(sel) : pg).screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, ...(sel ? {} : { fullPage: true }) }); };
    const nada = async (sel, n, pg = q) => { const v = await axe(pg, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const um = async (sql, v) => (await db.query(sql, v)).rows[0];
    const pessoa = async (pr, nome, fone, cpf = null) => um(`INSERT INTO patients (tenant_id, medical_record, name, birth_date, phone_whatsapp, cpf) VALUES ($1, $2, $3, '1960-02-02', $4, $5) RETURNING id`, [T, pr, nome, fone, cpf]);
    const P = { l: await pessoa('PT-UI-25', 'Quimio Ui Vinte', '+5511986450735'), d: await pessoa('PT-UI-26', 'Dose Ui Vinte', '+5511986450736') };
    const pq = await um(`INSERT INTO procedures (tenant_id, name, code, appointment_type, default_subtype, duration_minutes, room_kind) SELECT tenant_id, 'Quimio Ui 25', 'QT-UI-25', appointment_type, default_subtype, duration_minutes, room_kind FROM procedures WHERE id = '70000000-0000-4000-8000-000000000030' RETURNING id`);
    const pt = await um(`INSERT INTO therapy_protocols (tenant_id, procedure_id, code, name, infusion_minutes, cycle_days) VALUES ($1, $2, 'UI25', 'Protocolo Ui 25', 60, 21) RETURNING id`, [T, pq.id]), dg = await um(`INSERT INTO protocol_drugs (tenant_id, protocol_id, drug, dose, dose_unit) VALUES ($1, $2, 'Carboplatina Ui', 60, 'mg/m2') RETURNING id`, [T, pt.id]);
    const inf = async (n, pac, horas, ciclo, dada) => { const a = await um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, chair_id, room_id, therapy_protocol_id, cycle_number, cycle_day, start_at, end_at, source, created_by) SELECT $1, $2, 'medicacao', 'infusao', 'realizado', $3, '30000000-0000-4000-8000-000000000002', $4, c.id, c.room_id, $5, $6, 1, now() - make_interval(hours => $7 + 1), now() - make_interval(hours => $7), 'recepcao', 'ui' FROM chairs c WHERE c.id = '42000000-0000-4000-8000-000000000001' RETURNING id`, [T, `AG-UI25-${n}`, pac, pq.id, pt.id, ciclo, horas]);
      if (dada) { const r = await um(`INSERT INTO chemo_prescriptions (tenant_id, code, appointment_id, patient_id, protocol_id, prescriber_id, cycle, weight_kg, height_cm, bsa, bsa_real, sex, age, status, prescribed_by, validated_by, validated_at) VALUES ($1, $2, $3, $4, $5, '30000000-0000-4000-8000-000000000002', $6, 70, 170, 1.8, 1.8, 'F', 60, 'validada', 'ui', 'ui', now()) RETURNING id`, [T, `QT-UI25-${n}`, a.id, pac, pt.id, ciclo]);
        await db.query(`INSERT INTO chemo_prescription_items (tenant_id, prescription_id, protocol_drug_id, position, drug, dose_ref, dose_unit, route, days, calculated_mg, reduction_pct, final_mg) VALUES ($1, $2, $3, 1, 'Carboplatina Ui', 60, 'mg/m2', 'IV', 'D1', 108, round(100 - $4::numeric / 108 * 100, 1), $4)`, [T, r.id, dg.id, dada]); } };
    await inf(1, P.l.id, 30, 1); await inf(2, P.d.id, 24 * 70, 1, 108); await inf(3, P.d.id, 24 * 40, 2, 81); await inf(4, P.d.id, 24 * 12, 3, 81);

    // ligação
    await abrirAba(q, 'ligaquimio'); await q.waitForSelector('#lqmLista [data-lqm]'); const linha = q.locator('#lqmLista tr', { hasText: 'Quimio Ui Vinte' }); check('quem ligar agora, com a primeira infusão em destaque', /Ligar agora/.test(await linha.textContent()) && /Primeira infusão/.test(await linha.textContent()));
    await linha.locator('[data-lqm-na]').click(); await q.waitForFunction(() => /1 tentativa/.test(document.querySelector('#lqmLista').textContent)); check('não atendeu: conta a tentativa e o paciente continua', true); await nada('#tab-ligaquimio', 'ligação após a quimio'); await foto('ligaquimio');
    await q.locator('#lqmLista tr', { hasText: 'Quimio Ui Vinte' }).locator('[data-lqm]').click(); await q.waitForSelector('#lqmForm form'); check('o foco vai para o roteiro', await q.evaluate(() => document.activeElement?.closest('#lqmForm') !== null)); await nada('#lqmForm', 'roteiro da ligação'); await foto('ligaquimio-roteiro', '#lqmForm');
    for (const n of await q.evaluate(() => [...new Set([...document.querySelectorAll('#lqmForm [name^="s_"]')].map((x) => x.name))])) await q.check(`#lqmForm [name="${n}"][value="0"]`); for (const o of ['remedios', 'liquidos', 'plantao']) await q.check(`#lqmForm [name="o_${o}"][value="sim"]`);
    await q.fill('#lqmForm [name="temperatura"]', '38,4'); await q.click('#lqmForm .primary'); await q.waitForSelector('#modal [name="desfecho"]'); check('febre abre a conduta na hora', /alarme urgente/i.test(await q.locator('#modal').textContent())); await foto('ligaquimio-conduta');
    await q.selectOption('#modal [name="desfecho"]', 'pronto_atendimento'); await q.fill('#modal [name="nota"]', 'Vir agora ao pronto atendimento'); await q.click('#modalOk'); await q.waitForFunction(() => /conduta registrada/.test(document.querySelector('#lqmFeitas').textContent)); check('sai da lista e fica no histórico com a conduta', !/Quimio Ui Vinte/.test(await q.locator('#lqmLista').textContent()));

    // alto custo
    await abrirAba(q, 'altocusto'); await q.waitForSelector('#acmNovo:not([hidden])'); await q.click('#acmNovo'); await q.waitForSelector('#modal [name="medicamento"]'); const hj = await q.evaluate(() => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })), mais = (n) => new Date(Date.parse(`${hj}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
    await q.fill('#modal [name="prontuario"]', 'PT-UI-26'); await q.fill('#modal [name="medicamento"]', 'Trastuzumabe 440 mg'); await q.selectOption('#modal [name="via"]', 'estado'); await q.fill('#modal [name="por_uso"]', '1'); await q.fill('#modal [name="intervalo_dias"]', '21'); await q.fill('#modal [name="precisa_em"]', mais(3)); await foto('altocusto-novo'); await q.click('#modalOk');
    await q.waitForSelector('#acmDetalhe [data-acm-doc]'); check('pedido aberto: documentos da via e o aviso de falta', (await q.locator('#acmDetalhe [data-acm-doc]').count()) === 6 && /Sem remédio para o uso/.test(await q.locator('#acmDetalhe').textContent()));
    await q.check('#acmDetalhe [data-acm-doc="0"]'); await q.waitForFunction(() => /faltam 5 documento/.test(document.querySelector('#acmLista').textContent)); check('documento marcado e o foco continua nele', await q.evaluate(() => document.activeElement?.dataset?.acmDoc === '0')); await nada('#tab-altocusto', 'alto custo'); await foto('altocusto');
    const ac = async (nome, campos = {}) => { await q.click(`#acmDetalhe [data-acm-ac="${nome}"]`); await q.waitForSelector('#modal [name="data"]'); for (const [k, v] of Object.entries(campos)) await q.fill(`#modal [name="${k}"]`, v); const antes = await q.locator('#acmDetalhe tbody tr').count(); await q.click('#modalOk'); await q.waitForFunction((n) => document.querySelectorAll('#acmDetalhe tbody tr').length === n + 1, antes); };
    await ac('enviar', { numero: 'CEAF-25', prazo: mais(20) }); await ac('aprovar', { validade: mais(90) }); await ac('entrega', { quantidade: '2', lote: 'LT25', validade: mais(200) }); check('entregue: cobre dois usos e a falta some', /cobre 2 uso/.test(await q.locator('#acmDetalhe').textContent()) && !/Sem remédio para/.test(await q.locator('#acmDetalhe').textContent()));
    await ac('uso'); await ac('acerto', { quantidade: '0', nota: 'Frasco quebrado' }); check('uso e acerto levam o saldo a zero', /Saldo0 /.test((await q.locator('#acmDetalhe .pe-dl').textContent()).replace(/\s+/g, ' ')), await q.locator('#acmDetalhe .pe-dl').textContent()); await foto('altocusto-historico', '#acmDetalhe');

    // dose
    await abrirAba(q, 'dosequimio'); await q.waitForSelector('#dzrLista [data-dzr="PT-UI-26"]'); await q.selectOption('#dzrProtocolo', pt.id); await q.waitForFunction(() => document.querySelectorAll('#dzrLista [data-dzr]').length === 2); check('lista com a intensidade em destaque', (await q.locator('#dzrLista .is-baixa').count()) === 1);
    await q.click('#dzrLista [data-dzr="PT-UI-26"]'); await q.waitForSelector('#dzrPaciente .dzr-trat'); check('por ciclo: dose, atraso e o que falta explicar', /75%/.test(await q.locator('#dzrPaciente').textContent()) && /9 dia\(s\) depois/.test(await q.locator('#dzrPaciente').textContent()) && (await q.locator('#dzrPaciente [data-dzr-mt]').count()) === 4, await q.locator('#dzrPaciente').textContent()); await nada('#tab-dosequimio', 'dose planejada e realizada'); await foto('dosequimio');
    await q.locator('#dzrPaciente [data-dzr-mt]').first().click(); await q.selectOption('#modal [name="motivo"]', 'exames'); await q.click('#modalOk'); await q.waitForFunction(() => /Exames fora do limite/.test(document.querySelector('#dzrPaciente').textContent) && /Exames fora do limite/.test(document.querySelector('#dzrMotivos').textContent)); check('motivo registrado aparece no paciente e no resumo', true);
    await q.evaluate(async () => { document.documentElement.dataset.tema = 'escuro'; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); await Promise.allSettled(document.getAnimations().filter((x) => x.effect.getTiming().iterations !== Infinity).map((x) => x.finished)); });
    await nada('#tab-dosequimio', 'dose no tema escuro'); await foto('dosequimio-escuro'); await q.evaluate(() => { delete document.documentElement.dataset.tema; });
    await abrirAba(q, 'prontuario'); await q.fill('#ppProntuario', 'PT-UI-26'); await q.click('#ppBuscar'); await q.waitForSelector('#peIdent h3'); await q.click('#peAba-tratamento'); await q.waitForSelector('#peDose .pe-cartao'); await q.waitForSelector('#peAltoCusto .pe-cartao'); check('o prontuário mostra a dose e o remédio', /abaixo de 85%/.test(await q.locator('#peDose').textContent()) && /Trastuzumabe/.test(await q.locator('#peAltoCusto').textContent())); await nada('#pePainel-tratamento', 'tratamento no prontuário'); await foto('pep-tratamento', '#pePainel-tratamento');
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); const passam = () => q.evaluate(() => (document.documentElement.scrollWidth <= innerWidth + 1 ? [] : [`página com ${document.documentElement.scrollWidth}`, ...[...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.table-wrap, table')).slice(0, 8).map((e) => `${e.tagName}#${e.id}.${e.className}: ${Math.round(e.getBoundingClientRect().right)}`)]));
    for (const t of ['ligaquimio', 'altocusto', 'dosequimio']) { await abrirAba(q, t); await q.waitForTimeout(700); const largos = await passam(); check(`${t} no celular: não rola de lado`, !largos.length, largos); await foto(`${t}-celular`); }
    await db.end(); check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
    if (roda(26)) {
    secao('26. Resultados sem leitura, frascos e transferência entre hospitais (ADR-718 a 720)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel, pg = q) => { if (process.env.UI_SHOT) await (sel ? pg.locator(sel) : pg).screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, ...(sel ? {} : { fullPage: true }) }); };
    const nada = async (sel, n, pg = q) => { const v = await axe(pg, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const um = async (sql, v) => (await db.query(sql, v)).rows[0];
    const pessoa = async (pr, nome, fone, cpf = null) => um(`INSERT INTO patients (tenant_id, medical_record, name, birth_date, phone_whatsapp, cpf) VALUES ($1, $2, $3, '1960-02-02', $4, $5) RETURNING id`, [T, pr, nome, fone, cpf]);
    const P = { a: await pessoa('PT-UI-27', 'Resultado Ui Vinte', '+5511986450737', '71871800109'), b: await pessoa('PT-UI-28', 'Frasco Ui Vinte', '+5511986450738') }, MED = '30000000-0000-4000-8000-000000000002', CAD = '42000000-0000-4000-8000-000000000001', texto = (s) => q.locator(s).textContent();
    const doc = await um(`INSERT INTO professionals (tenant_id, name, kind, council) VALUES ($1, 'Dra. Leitora Ui', 'medico', 'CRM-SP 26001') RETURNING id`, [T]);
    const lab = await um(`INSERT INTO lab_orders (tenant_id, code, patient_id, requester_id, exams, status, requested_by, released_at) VALUES ($1, 'LAB-2026-926001', $2, $3, ARRAY['Hemograma'], 'liberado', 'ui', now() - interval '9 days') RETURNING id`, [T, P.a.id, doc.id]);
    await um(`INSERT INTO pathology_exams (tenant_id, code, patient_id, requesting_professional_id, exam_kind, specimen, site, collected_at, lab, status, result_on, diagnosis, malignant, result_recorded_at, created_by) VALUES ($1, 'AP-2026-926001', $2, $3, 'histopatologico', 'biopsia', 'Mama direita', now() - interval '5 days', 'Lab', 'laudado', current_date, 'Carcinoma invasivo', true, now() - interval '2 hours', 'ui') RETURNING id`, [T, P.a.id, doc.id]);
    const modal = async (campos = {}) => { for (const [k, v] of Object.entries(campos)) { const c = q.locator(`#modal [name="${k}"]`); if (await c.evaluate((e) => e.tagName) === 'SELECT') await c.selectOption(v); else await c.fill(v); } await q.click('#modalOk'); };
    const espera = (sel, re) => q.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent ?? ''), [sel, re.source]);

    await abrirAba(q, 'resultadosler'); await espera('#rnlLista', /Hemograma/); await q.fill('#rnlBusca', '718.718.001-09'); await q.press('#rnlBusca', 'Enter'); await q.waitForFunction(() => document.querySelectorAll('#rnlLista tbody tr').length === 2);
    check('lista com o que está pronto: malignidade urgente e o comum fora do prazo', /Urgente/.test(await texto('#rnlLista tbody tr:nth-child(1)')) && /Maligno/.test(await texto('#rnlLista tbody tr:nth-child(1)')) && /Fora do prazo/.test(await texto('#rnlLista tbody tr:nth-child(2)')), await texto('#rnlLista'));
    check('a chefia vê quem está devendo leitura', /Dra\. Leitora Ui/.test(await texto('#rnlChefia')), await texto('#rnlChefia')); await nada('#tab-resultadosler', 'resultados sem leitura'); await foto('resultados');
    await q.locator('#rnlLista tbody tr').nth(1).getByRole('button', { name: 'Passar a outro' }).click(); await q.waitForSelector('#modal [name="nota"]'); await modal({ profissional_id: MED, nota: 'Médica de férias' }); await espera('#rnlLista', /Médica de férias/); check('passado a outro médico, com o motivo', true);
    await q.locator('#rnlLista tbody tr').nth(0).getByRole('button', { name: 'Registrar leitura' }).click(); await q.waitForSelector('#modal [name="conduta"]'); await nada('#modal', 'diálogo da leitura'); check('o diálogo já sugere o médico que pediu', await q.inputValue('#modal [name="profissional_id"]') === doc.id);
    await modal({ conduta: 'consulta', nota: 'Antecipar a consulta', avisado: 'sim' }); await q.waitForFunction(() => document.querySelectorAll('#rnlLista tbody tr').length === 1); await q.selectOption('#rnlSituacao', 'lidos'); await espera('#rnlLista', /Antecipar a consulta/); check('lido sai da lista e fica no histórico com a conduta', /paciente avisado/.test(await texto('#rnlLista')), await texto('#rnlLista'));
    await q.click('#rnlPrazos'); await q.waitForSelector('#modal [name="rotina_dias"]'); await modal({ rotina_dias: '10' }); await espera('#rnlRegra', /10 dia/); check('prazo do hospital ajustado pelo administrador', true);
    await q.evaluate(() => { location.hash = ''; }); check('a leitura gravada bate com o banco', (await um(`SELECT count(*)::int AS n FROM result_reads WHERE lab_order_id = $1 OR professional_id = $2`, [lab.id, doc.id])).n === 2);

    const it = await um(`INSERT INTO inventory_items (tenant_id, name, code, category, unit) SELECT tenant_id, 'Bortezo Ui 100 mg', 'BTZ-UI', category, 'fa' FROM inventory_items WHERE id = '80000000-0000-4000-8000-000000000010' RETURNING id`), pq = await um(`INSERT INTO procedures (tenant_id, name, code, appointment_type, default_subtype, duration_minutes, room_kind) SELECT tenant_id, 'Quimio Ui 26', 'QT-UI-26', appointment_type, default_subtype, duration_minutes, room_kind FROM procedures WHERE id = '70000000-0000-4000-8000-000000000030' RETURNING id`);
    const pt = await um(`INSERT INTO therapy_protocols (tenant_id, procedure_id, code, name, infusion_minutes, cycle_days) VALUES ($1, $2, 'UI26', 'Protocolo Ui 26', 30, 21) RETURNING id`, [T, pq.id]), dg = await um(`INSERT INTO protocol_drugs (tenant_id, protocol_id, drug, inventory_item_id, dose, dose_unit) VALUES ($1, $2, 'Bortezo Ui', $3, 60, 'mg/m2') RETURNING id`, [T, pt.id, it.id]), hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), itens = [];
    for (const [n, pac] of [P.a, P.b].entries()) { const a = await um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, chair_id, therapy_protocol_id, start_at, end_at, source, created_by) VALUES ($1, $2, 'medicacao', 'infusao', 'confirmado', $3, $4, $5, (SELECT room_id FROM chairs WHERE id = $6), $6, $7, ($8::date + time '03:00' + make_interval(mins => $9)) AT TIME ZONE 'America/Sao_Paulo', ($8::date + time '03:10' + make_interval(mins => $9)) AT TIME ZONE 'America/Sao_Paulo', 'recepcao', 'ui') RETURNING id`, [T, `AG-UI26-${n}`, pac.id, MED, pq.id, CAD, pt.id, hoje, n * 20]);
      const r = await um(`INSERT INTO chemo_prescriptions (tenant_id, code, appointment_id, patient_id, protocol_id, prescriber_id, cycle, weight_kg, height_cm, bsa, bsa_real, sex, age, status, prescribed_by, validated_by, validated_at) VALUES ($1, $2, $3, $4, $5, $6, 1, 70, 170, 1.8, 1.8, 'F', 60, 'validada', 'ui', 'ui', now()) RETURNING id`, [T, `QT-2026-92600${n}`, a.id, pac.id, pt.id, MED]); itens.push((await um(`INSERT INTO chemo_prescription_items (tenant_id, prescription_id, protocol_drug_id, position, drug, dose_ref, dose_unit, route, days, calculated_mg, final_mg) VALUES ($1, $2, $3, 1, 'Bortezo Ui', 60, 'mg/m2', 'IV', 'D1', 45, 45) RETURNING id`, [T, r.id, dg.id])).id); }
    await abrirAba(q, 'frascos'); await espera('#frsPlano', /Bortezo Ui/); const cartao = q.locator('.frs-item', { hasText: 'Bortezo Ui' }); check('sem o tamanho, a tela pede para informar', /Informe o tamanho do frasco/.test(await cartao.textContent()));
    await cartao.getByRole('button', { name: 'Tamanho e validade' }).click(); await q.waitForSelector('#modal [name="por_frasco"]'); await modal({ por_frasco: '100', estabilidade_h: '8', preco: '1.250,50' }); await espera('#frsPlano', /Abrir mais 1 frasco de 100 mg/); check('duas doses de 45 mg: 1 frasco em vez de 2, com o preço em reais', /1 frasco preparando junto, 2 um por vez/.test(await cartao.textContent()) && /poupa 1 frasco/.test(await cartao.textContent()) && /1\.250,50/.test(await texto('#frsConfig')), await cartao.textContent());
    await cartao.getByRole('button', { name: 'Registrar abertura' }).click(); await q.waitForSelector('#modal [name="lote"]'); await modal({ lote: 'UI26' }); await espera('#frsAbertos', /100 mg/); const far = '30000000-0000-4000-8000-000000000007', bolsa = await http('POST', '/compounding', { item_id: itens[0], preparador_id: far, dose_mg: 45, lote: 'UI26', validade_lote: `${Number(hoje.slice(0, 4)) + 1}-12-31`, diluente: 'sf09', volume_diluente_ml: 100, volume_final_ml: 110, estabilidade_h: 8, armazenamento: 'ambiente', fotoprotecao: false });
    await abrirAba(q, 'altocusto'); await abrirAba(q, 'frascos'); await q.waitForSelector(`[data-frs-bolsa="${bolsa.id}"]`); check('frasco aberto e inteiro não vira economia negativa', /^0frascos poupados/.test(await texto('#frsIndicador')) && /Não precisa abrir mais/.test(await cartao.textContent()), await texto('#frsIndicador')); await nada('#tab-frascos', 'aproveitamento de frascos'); await foto('frascos'); await q.click(`[data-frs-bolsa="${bolsa.id}"]`); await espera('#frsAbertos', /55 mg/); check('a bolsa tira a dose do frasco e a sobra aparece', !(await q.locator(`[data-frs-bolsa="${bolsa.id}"]`).count()));
    await q.locator('#frsAbertos tr', { hasText: 'Bortezo Ui' }).getByRole('button', { name: 'Descartar' }).click(); await q.waitForSelector('#modal [name="motivo"]'); await modal({ quantidade: '5', motivo: 'Resto no frasco' }); await espera('#frsAbertos', /50 mg/); check('descarte de parte da sobra, e o indicador', /5 mg \(5%\)/.test(await texto('#frsIndicador')), await texto('#frsIndicador'));

    await abrirAba(q, 'transferencias'); await q.waitForSelector('[data-trf-novo="saida"]:not([hidden])'); await q.click('[data-trf-novo="saida"]'); await q.waitForSelector('#modal [name="prioridade"]'); await nada('#modal', 'diálogo do pedido'); await modal({ prontuario: 'PT-UI-28', prioridade: 'emergencia', leito: 'uti', motivo: 'uti', necessidades: 'Diálise' });
    await q.waitForSelector('#trfDetalhe .card'); check('pedido de saída aberto, dizendo o que falta', /Falta para sair: resumo clínico e médico/.test(await texto('#trfDetalhe')) && /Emergência/.test(await texto('#trfLista')), await texto('#trfDetalhe'));
    const ac = async (a, campos) => { await q.click(`#trfDetalhe [data-trf-ac="${a}"]`); await q.waitForSelector('#modal[open]'); await modal(campos); };
    await ac('contato', { hospital: 'Hospital Alfa', resposta: 'recusa', nota: 'Sem leito' }); await espera('#trfDetalhe', /Vaga recusada/); await ac('vaga_zero', { hospital: 'Hospital Beta', regulador: 'Dra. Reg, CRM 12345', regulacao: 'CROSS-9' }); await espera('#trfDetalhe', /Vaga zero, regulação CROSS-9/); check('recusa no histórico e vaga zero com a regulação', /CROSS-9/.test(await texto('#trfDetalhe')) && /para Hospital Beta/.test(await texto('#trfDetalhe')));
    await q.click('#trfDetalhe [data-trf-ac="resumo"]'); await q.waitForSelector('#modal [name="resumo"]'); check('o resumo já vem com o que há no prontuário', /Frasco Ui Vinte/.test(await q.inputValue('#modal [name="resumo"]'))); await modal({ medico: 'Dra. Ana, CRM 11223' }); await espera('#trfDetalhe', /Dra\. Ana, CRM 11223/);
    await nada('#tab-transferencias', 'transferência aberta'); await foto('transferencias'); await ac('saida', { transporte: 'uti_movel', equipe: 'Dr. Leo e enf. Rita', acordo: 'risco_iminente' }); await espera('#trfDetalhe', /A caminho/); check('depois da saída o resumo não se altera na tela', !(await q.locator('#trfDetalhe [data-trf-ac="resumo"]').count()));
    const [jan] = await Promise.all([q.context().waitForEvent('page'), q.click('#trfDetalhe [data-trf-ac="imprimir"]')]); await jan.waitForLoadState(); check('resumo para imprimir abre em outra janela', /Vaga zero: regulação CROSS-9/.test(await jan.textContent('body'))); await jan.close();
    await ac('chegada', { pessoa: 'Enf. Lia' }); await espera('#trfDetalhe', /Concluída/); await q.click('[data-trf-novo="entrada"]'); await q.waitForSelector('#modal [name="nome"]'); await modal({ hospital: 'Hospital Delta', nome: 'Paciente De Fora' }); await espera('#trfDetalhe', /sem cadastro/); check('entrada de paciente sem cadastro', /de Hospital Delta/.test(await texto('#trfDetalhe')) && /Aceitar o paciente/.test(await texto('#trfDetalhe')), await texto('#trfDetalhe'));

    await q.evaluate(() => { document.documentElement.dataset.tema = 'escuro'; }); for (const t of ['resultadosler', 'frascos', 'transferencias']) { await abrirAba(q, t); await q.waitForTimeout(600); await nada(`#tab-${t}`, `${t} no tema escuro`); } await foto('transferencias-escuro'); await q.evaluate(() => { delete document.documentElement.dataset.tema; });
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); const passam = () => q.evaluate(() => (document.documentElement.scrollWidth <= innerWidth + 1 ? [] : [`página com ${document.documentElement.scrollWidth}`, ...[...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.table-wrap, table')).slice(0, 8).map((e) => `${e.tagName}#${e.id}.${e.className}: ${Math.round(e.getBoundingClientRect().right)}`)]));
    for (const t of ['resultadosler', 'frascos', 'transferencias']) { await abrirAba(q, t); await q.waitForTimeout(700); const largos = await passam(); check(`${t} no celular: não rola de lado`, !largos.length, largos); await foto(`${t}-celular`); }
    await db.end(); check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
    if (roda(27)) {
    secao('27. Preparo para cirurgia, custo por paciente e serviço social (ADR-721 a 723)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel, pg = q) => { if (process.env.UI_SHOT) await (sel ? pg.locator(sel) : pg).screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, ...(sel ? {} : { fullPage: true }) }); };
    const nada = async (sel, n, pg = q) => { const v = await axe(pg, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const um = async (sql, v) => (await db.query(sql, v)).rows[0];
    const pessoa = async (pr, nome, fone, cpf = null) => um(`INSERT INTO patients (tenant_id, medical_record, name, birth_date, phone_whatsapp, cpf) VALUES ($1, $2, $3, '1960-02-02', $4, $5) RETURNING id`, [T, pr, nome, fone, cpf]);
    const P = { a: await pessoa('PT-UI-29', 'Cirurgia Ui Sete', '+5511986450739', '72172100121'), b: await pessoa('PT-UI-30', 'Custo Ui Sete', '+5511986450740') }, MED = '30000000-0000-4000-8000-000000000002', CAD = '42000000-0000-4000-8000-000000000001', texto = (s) => q.locator(s).textContent();
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), soma = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10), br = (d) => d.split('-').reverse().join('/');
    const ag = await um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, start_at, end_at, source, created_by) VALUES ($1, 'AG-UI27-1', 'cirurgia', 'cirurgia', 'agendado', $2, $3, '70000000-0000-4000-8000-000000000020', '40000000-0000-4000-8000-000000000020', ($4::date + time '03:00') AT TIME ZONE 'America/Sao_Paulo', ($4::date + time '04:00') AT TIME ZONE 'America/Sao_Paulo', 'recepcao', 'ui') RETURNING id`, [T, P.a.id, MED, soma(hoje, 4)]);
    const cir = await um(`INSERT INTO surgeries (tenant_id, appointment_id, laterality, estimated_room_minutes, opme_required) VALUES ($1, $2, 'direita', 120, true) RETURNING id`, [T, ag.id]);
    const modal = async (campos = {}) => { for (const [k, v] of Object.entries(campos)) { const c = q.locator(`#modal [name="${k}"]`); if (await c.evaluate((e) => e.tagName) === 'SELECT') await c.selectOption(v); else await c.fill(v); } await q.click('#modalOk'); };
    const espera = (sel, re) => q.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent ?? ''), [sel, re.source]);

    await abrirAba(q, 'preparocirurgia'); await espera('#pcrLista', /Cirurgia Ui Sete/); await q.fill('#pcrBusca', '721.721.001-21'); await q.press('#pcrBusca', 'Enter'); await q.waitForFunction(() => document.querySelectorAll('#pcrLista tbody tr').length === 1);
    check('lista com o que falta e o destaque das que estão perto', /faltam 10 itens/.test(await texto('#pcrLista')) && /em 4 dias/.test(await texto('#pcrLista')) && !/^0/.test(await texto('#pcrResumo')), await texto('#pcrLista')); await q.click(`[data-pcr="${cir.id}"]`); await q.waitForSelector('#pcrDetalhe .card'); await nada('#tab-preparocirurgia', 'preparo para cirurgia aberto'); await foto('preparo');
    const item = (n) => q.locator('#pcrDetalhe .pcr-item', { hasText: n });
    await item('Exames pré-operatórios').getByRole('button', { name: 'Pronto' }).click(); await q.waitForSelector('#modal [name="data"]'); await nada('#modal', 'diálogo do item'); await modal({ nota: 'Hemograma e ECG' }); await espera('#pcrDetalhe', /Hemograma e ECG/); check('item pronto com a data e quem fez', /Pronto/.test(await item('Exames pré-operatórios').textContent()) && /faltam 9 itens/.test(await texto('#pcrDetalhe')), await item('Exames pré-operatórios').textContent());
    await item('Prótese ou material').getByRole('button', { name: 'Outra situação' }).click(); await q.waitForSelector('#modal [name="situacao"]'); await modal({ situacao: 'problema', nota: 'Fornecedor sem estoque' }); await espera('#pcrDetalhe', /Fornecedor sem estoque/); check('problema aparece com o motivo', /Problema/.test(await item('Prótese ou material').textContent()));
    await q.click('#pcrRemedio'); await q.waitForSelector('#modal [name="remedio"]'); check('o diálogo sugere o cirurgião', /Bruno/.test(await q.inputValue('#modal [name="medico"]'))); await modal({ remedio: 'Varfarina 5 mg', acao: 'suspender', dias_antes: '5' }); await espera('#pcrDetalhe', /Varfarina 5 mg/); check('prazo do remédio já passado: a tela avisa e pede para confirmar', (await texto('#pcrDetalhe')).includes(`última dose até ${br(soma(hoje, -1))}`) && /confirmar com o paciente se parou: Varfarina/.test(await texto('#pcrDetalhe')), await texto('#pcrDetalhe'));
    await q.locator('#pcrDetalhe tr', { hasText: 'Dr. Bruno' }).getByRole('button', { name: 'Confirmar parada' }).click(); await q.waitForSelector('#modal [name="ultima_dose"]'); await modal({ ultima_dose: soma(hoje, -2) }); await espera('#pcrDetalhe', /última dose em/); check('parada confirmada deixa os remédios prontos', /Pronto/.test(await item('Remédios de uso').textContent()), await item('Remédios de uso').textContent());
    const [folha] = await Promise.all([q.context().waitForEvent('page'), q.click('#pcrImprimir')]); await folha.waitForLoadState(); check('folha do paciente abre em outra janela', /Preparo para a sua cirurgia/.test(await folha.textContent('body')) && /Remédios para parar/.test(await folha.textContent('body'))); await nada('body', 'folha do paciente', folha); await foto('folha', null, folha); await folha.close();
    await q.click('#pcrConfig'); await q.waitForSelector('#modal [name="pronto_dias"]'); await modal({ pronto_dias: '3' }); await espera('#pcrRegras', /Tudo pronto 3 dia/); check('prazos do hospital ajustados pelo administrador', true);

    const mes = soma(`${hoje.slice(0, 7)}-01`, -1).slice(0, 7), forn = await um(`INSERT INTO suppliers (tenant_id, name) VALUES ($1, 'Fornecedor Ui 27') RETURNING id`, [T]), itm = await um(`INSERT INTO inventory_items (tenant_id, name, code, category, unit) SELECT tenant_id, 'Droga Ui 27', 'D-UI27', category, 'fa' FROM inventory_items WHERE id = '80000000-0000-4000-8000-000000000010' RETURNING id`);
    const pc = await um(`INSERT INTO purchase_orders (tenant_id, code, supplier_id, status, requested_by, approved_by, approved_at, sent_at, closed_at) VALUES ($1, 'PC-UI27', $2, 'recebido', 'ui', 'ui', now() - interval '60 days', now() - interval '59 days', now() - interval '50 days') RETURNING id`, [T, forn.id]); await um(`INSERT INTO purchase_order_items (tenant_id, order_id, inventory_item_id, quantity, received_quantity, unit_price) VALUES ($1, $2, $3, 10, 10, 400) RETURNING id`, [T, pc.id, itm.id]);
    const inf = await um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, chair_id, start_at, end_at, source, created_by) VALUES ($1, 'AG-UI27-2', 'medicacao', 'infusao', 'realizado', $2, $3, '70000000-0000-4000-8000-000000000030', (SELECT room_id FROM chairs WHERE id = $4), $4, ($5::date + time '03:00') AT TIME ZONE 'America/Sao_Paulo', ($5::date + time '04:00') AT TIME ZONE 'America/Sao_Paulo', 'recepcao', 'ui') RETURNING id`, [T, P.b.id, MED, CAD, `${mes}-05`]);
    await um(`INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, appointment_id, actor) VALUES ($1, $2, 'baixa', 2, $3, 'ui') RETURNING id`, [T, itm.id, inf.id]); await um(`INSERT INTO financial_records (tenant_id, appointment_id, patient_id, status, amount_expected) VALUES ($1, $2, $3, 'particular_pago', 500) RETURNING id`, [T, inf.id, P.b.id]);
    await abrirAba(q, 'custopaciente'); await espera('#cptLista', /Custo Ui Sete/); const lin = q.locator('#cptLista tbody tr', { hasText: 'Custo Ui Sete' }); check('custo, receita e prejuízo do paciente em reais', /800,00/.test(await lin.textContent()) && /500,00/.test(await lin.textContent()) && /-R\$\s*300,00/.test(await lin.textContent()) && await q.inputValue('#cptAte') === mes, await lin.textContent());
    await lin.getByRole('button', { name: 'Detalhar' }).click(); await q.waitForSelector('#cptDetalhe .card'); check('detalhe por tratamento', /Outras medicações: custo/.test(await texto('#cptDetalhe')) && /sem custo indireto|sem centro de custo/.test(await texto('#cptDetalhe')), await texto('#cptDetalhe')); await nada('#tab-custopaciente', 'custo por paciente'); await foto('custo');
    const [baixado] = await Promise.all([q.waitForEvent('download'), q.click('#cptCsv')]); check('planilha baixada', /custo-paciente/.test(baixado.suggestedFilename()), baixado.suggestedFilename()); await q.selectOption('#cptOrdem', 'prejuizo'); await espera('#cptLista tbody tr:first-child', /-R\$/); check('ordem pelo pior resultado', true);

    await abrirAba(q, 'servicosocial'); await q.waitForSelector('#ssoAcoes:not([hidden])'); await q.click('#ssoNovoAt'); await q.waitForSelector('#modal [name="assistente"]'); await nada('#modal', 'diálogo do atendimento social'); await q.locator('#modal [data-checks="necessidades"] input[value="renda"]').check(); await modal({ prontuario: 'PT-UI-30', assistente: 'Marta Reis', pessoas_casa: '4', renda_familiar: '1.500,00', resumo: 'Perdeu o emprego', retorno: hoje });
    await espera('#ssoDetalhe', /Perdeu o emprego/); await espera('#ssoFila', /retorno em/); check('atendimento registrado, com a renda por pessoa e o retorno na fila', /375,00/.test(await texto('#ssoDetalhe')) && /retorno em/.test(await texto('#ssoFila')) && /renda \(1\)/.test(await texto('#ssoTrimestre')), await texto('#ssoDetalhe'));
    await q.click('#ssoBen2'); await q.waitForSelector('#modal [name="beneficio"]'); await modal({ beneficio: 'bpc' }); await espera('#ssoDetalhe', /BPC \(LOAS\)/); await q.locator('#ssoDetalhe .sso-docs input').first().check(); await espera('#ssoLista', /faltam 4 documento/); check('documento marcado grava na hora', /CadÚnico atualizado/.test(await texto('#ssoDetalhe')));
    const pas = async (a, campos) => { await q.click(`#ssoDetalhe [data-sso-ac="${a}"]`); await q.waitForSelector('#modal[open]'); await modal(campos); };
    await pas('envio', { data: soma(hoje, -10), numero: 'NB 727', prazo: soma(hoje, -1) }); await espera('#ssoDetalhe', /Sem resposta desde/); await pas('negativa', { nota: 'Renda acima do limite' }); await espera('#ssoDetalhe', /Renda acima do limite/); check('negado com o prazo de recurso sugerido', /Prazo/.test(await texto('#ssoDetalhe')) && (await texto('#ssoDetalhe')).includes(br(soma(hoje, 30))), await texto('#ssoDetalhe')); await nada('#tab-servicosocial', 'serviço social'); await foto('social');
    await q.click('#ssoDireitos summary'); await espera('#ssoDireitosLista', /Saque do FGTS/); await nada('#ssoDireitos', 'direitos do paciente'); check('lista de direitos com quem pode e os documentos', /Imposto de renda|imposto de renda/.test(await texto('#ssoDireitosLista')));

    await q.evaluate(() => { document.documentElement.dataset.tema = 'escuro'; }); for (const t of ['preparocirurgia', 'custopaciente', 'servicosocial']) { await abrirAba(q, t); await q.waitForTimeout(600); await nada(`#tab-${t}`, `${t} no tema escuro`); } await foto('social-escuro'); await q.evaluate(() => { delete document.documentElement.dataset.tema; });
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); const passam = () => q.evaluate(() => (document.documentElement.scrollWidth <= innerWidth + 1 ? [] : [`página com ${document.documentElement.scrollWidth}`, ...[...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.table-wrap, table')).slice(0, 8).map((e) => `${e.tagName}#${e.id}.${e.className}: ${Math.round(e.getBoundingClientRect().right)}`)]));
    for (const t of ['preparocirurgia', 'custopaciente', 'servicosocial']) { await abrirAba(q, t); await q.waitForTimeout(700); const largos = await passam(); check(`${t} no celular: não rola de lado`, !largos.length, largos); await foto(`${t}-celular`); }
    await abrirAba(q, 'preparocirurgia'); const cortados = await q.evaluate(() => [...document.querySelectorAll('.pcr-item button')].filter((e) => e.getBoundingClientRect().right > innerWidth).length); check('no celular, os botões de cada item cabem na tela', !cortados && await q.locator('.pcr-item button').count() > 5, cortados);
    await db.end(); check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
    if (roda(28)) {
    secao('28. Lotes recolhidos, reabilitação e dimensionamento da enfermagem (ADR-724 a 726)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel, pg = q) => { if (process.env.UI_SHOT) await (sel ? pg.locator(sel) : pg).screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, ...(sel ? {} : { fullPage: true }) }); };
    const nada = async (sel, n, pg = q) => { const v = await axe(pg, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const um = async (sql, v) => (await db.query(sql, v)).rows[0];
    const pessoa = async (pr, nome, fone, cpf = null) => um(`INSERT INTO patients (tenant_id, medical_record, name, birth_date, phone_whatsapp, cpf) VALUES ($1, $2, $3, '1960-02-02', $4, $5) RETURNING id`, [T, pr, nome, fone, cpf]);
    const P = { a: await pessoa('PT-UI-31', 'Lote Ui Oito', '+5511986450741'), b: await pessoa('PT-UI-32', 'Reab Ui Oito', '+5511986450742', '72572500130'), c: await pessoa('PT-UI-33', 'Leito Ui Oito', '+5511986450743') }, MED = '30000000-0000-4000-8000-000000000002', CAD = '42000000-0000-4000-8000-000000000001', texto = (s) => q.locator(s).textContent();
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), soma = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10), br = (d) => d.split('-').reverse().join('/');
    const modal = async (campos = {}) => { for (const [k, v] of Object.entries(campos)) { const c = q.locator(`#modal [name="${k}"]`); if (await c.evaluate((e) => e.tagName) === 'SELECT') await c.selectOption(v); else await c.fill(v); } await q.click('#modalOk'); };
    const espera = (sel, re) => q.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent ?? ''), [sel, re.source]);
    const atend = async (n, pac, dia, status) => um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, chair_id, start_at, end_at, source, created_by) VALUES ($1, $2, 'medicacao', 'infusao', $3, $4, $5, '70000000-0000-4000-8000-000000000030', (SELECT room_id FROM chairs WHERE id = $6), $6, ($7::date + time '01:00') AT TIME ZONE 'America/Sao_Paulo', ($7::date + time '01:20') AT TIME ZONE 'America/Sao_Paulo', 'recepcao', 'ui') RETURNING id`, [T, `AG-UI28-${n}`, status, pac, MED, CAD, dia]);

    const itm = await um(`INSERT INTO inventory_items (tenant_id, name, code, category, unit) SELECT tenant_id, 'Medicamento Ui 28', 'M-UI28', category, 'fa' FROM inventory_items WHERE id = '80000000-0000-4000-8000-000000000010' RETURNING id`); await http('POST', `/inventory/${itm.id}/entries`, { quantidade: 8, lote: 'UI-28A', validade: soma(hoje, 200) });
    const lt = await um(`SELECT id FROM inventory_lots WHERE inventory_item_id = $1`, [itm.id]), a1 = await atend(1, P.a.id, soma(hoje, -4), 'realizado'); await um(`INSERT INTO inventory_movements (tenant_id, inventory_item_id, type, quantity, appointment_id, actor, lot_id) VALUES ($1, $2, 'baixa', 2, $3, 'ui', $4) RETURNING id`, [T, itm.id, a1.id, lt.id]);
    await abrirAba(q, 'recolhimentos'); await espera('#rclLista', /Nenhum lote recolhido/); await q.fill('#rclLote', 'ui 28a'); await q.press('#rclLote', 'Enter'); await espera('#rclAchados', /Medicamento Ui 28/); check('o lote é achado com o saldo e quem recebeu', /saldo 8 fa/.test(await texto('#rclAchados')) && /1 paciente\(s\) receberam/.test(await texto('#rclAchados')), await texto('#rclAchados')); await nada('#tab-recolhimentos', 'busca do lote'); await foto('lote-busca');
    await q.click('#rclAbrir'); await q.waitForFunction(() => /Marque ao menos um/.test(document.body.textContent)); check('sem marcar o produto, a tela pede', await q.locator('#modal[open]').count() === 0);
    await q.locator('#rclAchados input').first().check(); await q.click('#rclAbrir'); await q.waitForSelector('#modal [name="motivo"]'); await nada('#modal', 'diálogo do recolhimento'); await modal({ origem: 'anvisa', alerta: 'RE 28', motivo: 'Partículas no frasco', orientacao: 'Procure o hospital se tiver febre' }); await espera('#rclDetalhe', /por avisar/); check('recolhido: saldo separado e paciente por avisar', /8 fa/.test(await texto('#rclDetalhe')) && /Lote Ui Oito/.test(await texto('#rclDetalhe')) && Number((await um(`SELECT quantity_on_hand AS n FROM inventory_items WHERE id = $1`, [itm.id])).n) === 0); await nada('#tab-recolhimentos', 'recolhimento aberto'); await foto('lote');
    await q.click('[data-rcl-contato="PT-UI-31"]'); await q.waitForSelector('#modal [name="desfecho"]'); check('o diálogo traz o telefone e o que dizer', /Telefone/.test(await texto('#modal')) && /febre/.test(await texto('#modal'))); await modal({ desfecho: 'reacao', nota: 'Teve febre' }); await espera('#rclDetalhe', /Teve febre/); const [pl] = await Promise.all([q.waitForEvent('download'), q.click('#rclCsv')]); check('lista baixada', /REC-/.test(pl.suggestedFilename()), pl.suggestedFilename());
    await q.click('#rclEncerrar'); await q.waitForSelector('#modal [name="destino"]'); await modal({ destino: 'devolvido', nota: 'Coletado pelo fabricante' }); await espera('#rclDetalhe', /Devolvido ao fornecedor/); await espera('#rclLista', /Nenhum lote recolhido/); check('encerrado sai da lista em andamento', !await q.locator('#rclEncerrar').count());

    await um(`INSERT INTO lymphedema_cases (tenant_id, code, patient_id, side, surgery, surgery_date, axillary_dissection, radiotherapy, opened_by, referred_at, referred_by, referred_to) VALUES ($1, 'LNF-2026-280001', $2, 'direito', 'mastectomia', current_date - 100, true, false, 'ui', now(), 'ui', 'Fisioterapia') RETURNING id`, [T, P.b.id]);
    await abrirAba(q, 'reabilitacao'); await espera('#rebFila', /Reab Ui Oito/); await q.locator('#rebFila tr', { hasText: 'Reab Ui Oito' }).getByRole('button', { name: 'Avaliar' }).click(); await q.waitForSelector('#modal [name="a1"]'); await nada('#modal', 'diálogo da avaliação'); await foto('reab-dialogo', '#modal'); await modal({ profissional: 'Fis. Marta', avaliacao: 'Limitação do ombro', cuidados: 'Não medir pressão no braço direito', a1: 'Pentear o cabelo', h1: '2', m1: '8', a2: 'Estender roupa', h2: '4', m2: '9' });
    await espera('#rebDetalhe', /Pentear o cabelo/); await q.waitForFunction(() => !/Reab Ui Oito/.test(document.querySelector('#rebFila').textContent)); check('plano aberto pelo encaminhamento, com cuidados e metas', /Não medir pressão/.test(await texto('#rebDetalhe')) && await q.locator('#rebDetalhe .reb-metas li').count() === 2 && !/Reab Ui Oito/.test(await texto('#rebFila')));
    await q.click('#rebSessao'); await q.waitForSelector('#modal [name="dor_antes"]'); await modal({ dor_antes: '6', dor_depois: '3', nota: 'Drenagem manual' }); await espera('#rebDetalhe', /6 → 3/); await q.click('#rebFalta'); await q.waitForSelector('#modal [name="data"]'); await modal({}); await espera('#rebDetalhe', /faltou/); check('sessão com a dor antes e depois, e a falta', /1 de 10/.test(await texto('#rebDetalhe')));
    await q.click('#rebReavaliar'); await q.waitForSelector('#modal [name="n0"]'); await modal({ n0: '8', n1: '6' }); await espera('#rebDetalhe', /melhora importante/); check('reavaliação mostra a média antes e agora', /Média de 3 para 7/.test(await texto('#rebDetalhe')) && /meta atingida/.test(await texto('#rebDetalhe')), await texto('#rebDetalhe')); await nada('#tab-reabilitacao', 'reabilitação'); await foto('reab');
    await q.fill('#rebBusca', '725.725.001-30'); await q.press('#rebBusca', 'Enter'); await q.waitForFunction(() => document.querySelectorAll('#rebLista tbody tr').length === 1); check('busca pelo CPF', /Reab Ui Oito/.test(await texto('#rebLista')));

    const bed = await um(`INSERT INTO beds (tenant_id, code, kind, unit) VALUES ($1, 'UI28-1', 'enfermaria', 'Ala Ui 28') RETURNING id`, [T]), a2 = await atend(2, P.c.id, hoje, 'em_atendimento'); await um(`INSERT INTO bed_reservations (tenant_id, bed_id, appointment_id, period, status) VALUES ($1, $2, $3, tstzrange(now() - interval '1 day', now() + interval '2 days'), 'ocupado') RETURNING id`, [T, bed.id, a2.id]);
    const set = await um(`INSERT INTO duty_sectors (tenant_id, name, created_by) VALUES ($1, 'Enfermagem Ui 28', 'ui') RETURNING id`, [T]);
    await abrirAba(q, 'dimensionamento'); const ala = q.locator('.dmn-un', { hasText: 'Ala Ui 28' }); await ala.getByRole('button', { name: 'Classificar Leito Ui Oito' }).click(); await q.waitForSelector('#modal [name="n8"]'); await nada('#modal', 'diálogo da classificação'); await modal({ enfermeiro: 'Enf. Fernanda' }); await q.waitForFunction(() => /Falta escolher: estado mental/.test(document.body.textContent)); check('sem escolher os itens, nada é gravado', /sem classificar/.test(await ala.textContent())); await ala.getByRole('button', { name: 'Classificar Leito Ui Oito' }).click(); await q.waitForSelector('#modal[open] [name="n8"]'); await foto('dim-dialogo', '#modal'); await modal({ n0: '3', n1: '3', n2: '3', n3: '3', n4: '3', n5: '2', n6: '3', n7: '3', n8: '3', enfermeiro: 'Enf. Fernanda' });
    await espera('#dmnUnidades', /Alta dependência/); check('classificado: categoria, pontos e a equipe', /26 pontos, hoje/.test(await ala.textContent()) && /Precisa de 1 enfermeiro e 0 técnicos/.test(await ala.textContent()), await ala.textContent());
    await ala.locator('select').selectOption(set.id); await q.waitForFunction(() => /faltam 1 enfermeiro/.test([...document.querySelectorAll('.dmn-un')].find((e) => /Ala Ui 28/.test(e.textContent))?.textContent ?? '')); check('ligada à escala vazia, mostra a falta', /de amanhã/.test(await ala.textContent()) && /0 enfermeiros e 0 técnicos/.test(await ala.textContent())); await nada('#tab-dimensionamento', 'dimensionamento'); await foto('dim');
    await ala.getByRole('button', { name: /Histórico/ }).click(); await espera('#dmnHistorico', /o quadro seria de/); check('histórico com o quadro estimado', /média de 10 horas/.test(await texto('#dmnHistorico')), await texto('#dmnHistorico')); await nada('#dmnHistorico', 'histórico da unidade');
    await q.click('#dmnConfig'); await q.waitForSelector('#modal [name="h0"]'); await nada('#modal', 'diálogo das horas'); await modal({ h0: '4,5' }); await q.waitForFunction(() => !document.querySelector('#modal').open); await q.waitForTimeout(500); check('horas ajustadas pelo administrador', (await http('GET', '/nursing-staffing')).config.horas[0] === 4.5);

    await q.evaluate(() => { document.documentElement.dataset.tema = 'escuro'; }); await q.selectOption('#rclSituacao', 'todos', { force: true }).catch(() => {}); for (const t of ['recolhimentos', 'reabilitacao', 'dimensionamento']) { await abrirAba(q, t); await q.waitForTimeout(600); await nada(`#tab-${t}`, `${t} no tema escuro`); } await foto('dim-escuro'); await q.evaluate(() => { delete document.documentElement.dataset.tema; });
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); const passam = () => q.evaluate(() => (document.documentElement.scrollWidth <= innerWidth + 1 ? [] : [`página com ${document.documentElement.scrollWidth}`, ...[...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.table-wrap, table')).slice(0, 8).map((e) => `${e.tagName}#${e.id}.${e.className}: ${Math.round(e.getBoundingClientRect().right)}`)]));
    for (const t of ['recolhimentos', 'reabilitacao', 'dimensionamento']) { await abrirAba(q, t); await q.waitForTimeout(700); const largos = await passam(); check(`${t} no celular: não rola de lado`, !largos.length, largos); await foto(`${t}-celular`); }
    await db.end(); check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
    if (roda(29)) {
    secao('29. Unidades da mesma conta (ADR-727)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel) => { if (process.env.UI_SHOT) await (sel ? q.locator(sel) : q).screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, ...(sel ? {} : { fullPage: true }) }); };
    const nada = async (sel, n) => { const v = await axe(q, sel); check(`acessibilidade: ${n}`, !v.length, v); }, texto = (x) => q.locator(x).textContent();
    const modal = async (campos = {}) => { for (const [k, v] of Object.entries(campos)) { const c = q.locator(`#modal [name="${k}"]`); if (await c.evaluate((e) => e.tagName) === 'SELECT') await c.selectOption(v); else await c.fill(v); } await q.click('#modalOk'); };
    const espera = (sel, re) => q.waitForFunction(([x, r]) => new RegExp(r).test(document.querySelector(x)?.textContent ?? ''), [sel, re.source]);
    await http('POST', '/users', { nome: 'Rita Ui Unidade', email: 'rita.ui29@hospital.test', papel: 'recepcao' }); const mae = (await http('GET', '/branches')).unidades[0];

    await abrirAba(q, 'unidades'); await espera('#unLista', /Unidade principal/); check('com uma unidade só, o topo não muda', !await q.locator('#unTopo').isVisible()); await nada('#tab-unidades', 'unidades');
    await q.click('#unNova'); await q.waitForSelector('#modal [name="copiar_de"]'); await nada('#modal', 'diálogo da unidade nova'); await foto('un-nova', '#modal'); await modal({ nome: 'Unidade Ui Norte', sigla: 'uin', endereco: 'Av. Norte, 29', telefone: '(11) 4000-0029', copiar_de: mae.id, leitos: 'sim' });
    await espera('#unEstrutura', /Unidade Ui Norte/); await q.waitForFunction(() => document.querySelectorAll('#unSeletor option').length === 3); check('criada com as salas copiadas, e a escolha aparece no topo', /\(UIN\)/.test(await texto('#unEstrutura')) && await q.locator('#unTopo').isVisible() && await q.locator('#unSeletor option').count() === 3, await texto('#unResumo')); await nada('#unEstrutura', 'salas e leitos'); await foto('un-lista');
    await q.click('[data-un-novo="sala"]'); await q.waitForSelector('#modal [name="andar"]'); await modal({ nome: 'Consultório Ui 29', tipo: 'consultorio', andar: '3' }); await espera('#unEstrutura', /Consultório Ui 29/); const sala = q.locator('#unEstrutura .pcr-item', { hasText: 'Consultório Ui 29' });
    await sala.getByRole('button', { name: /Desativar/ }).click(); await q.waitForSelector('#modal[open]'); await q.click('#modalOk'); await q.waitForFunction(() => /desativado/.test([...document.querySelectorAll('#unEstrutura .pcr-item')].find((e) => /Consultório Ui 29/.test(e.textContent))?.textContent ?? '')); check('sala incluída e desativada pela tela', await sala.getByRole('button', { name: /Reativar/ }).count() === 1);
    await q.locator('#unPessoas .pcr-item', { hasText: 'Rita Ui Unidade' }).getByRole('button').click(); await q.waitForSelector('#modal [data-checks="unidades"]'); await nada('#modal', 'diálogo do acesso'); await q.locator('#modal [data-checks="unidades"] label', { hasText: 'Unidade Ui Norte' }).locator('input').check(); await q.click('#modalOk');
    await q.waitForFunction(() => /Recepção · Unidade Ui Norte/.test([...document.querySelectorAll('#unPessoas .pcr-item')].find((e) => /Rita Ui/.test(e.textContent))?.textContent ?? '')); check('o acesso da pessoa fica na lista', true);
    const norte = (await http('GET', '/branches')).unidades.find((u) => u.sigla === 'UIN'); await Promise.all([q.waitForEvent('load'), q.selectOption('#unSeletor', norte.id)]); await q.waitForSelector('#app:not([hidden])'); await q.waitForFunction((id) => document.querySelector('#unSeletor').value === id, norte.id);
    await abrirAba(q, 'leitos'); await espera('#tab-leitos', /UIN-/); const lt = await texto('#tab-leitos'); const outros = (await http('GET', `/branches/${mae.id}/structure`)).leitos.map((l) => l.nome); check('escolhida no topo, a unidade filtra os leitos e continua ao recarregar', !outros.some((n) => new RegExp(`(^|[^-\\w])${n}\\b`).test(lt)), [lt.slice(0, 300), outros]); await foto('un-leitos');
    await abrirAba(q, 'novo'); await q.waitForTimeout(500); await nada('#unTopo', 'topo com a escolha da unidade'); await foto('un-topo', '.topbar');

    await q.evaluate(() => { document.documentElement.dataset.tema = 'escuro'; }); await abrirAba(q, 'unidades'); await q.click('[data-un-salas]'); await espera('#unEstrutura', /Salas e leitos/); await q.waitForTimeout(400); await nada('#tab-unidades', 'unidades no tema escuro'); await nada('#unTopo', 'topo no tema escuro'); await foto('un-escuro'); await q.evaluate(() => { delete document.documentElement.dataset.tema; });
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); const passam = () => q.evaluate(() => (document.documentElement.scrollWidth <= innerWidth + 1 ? [] : [`página com ${document.documentElement.scrollWidth}`, ...[...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.table-wrap, table')).slice(0, 8).map((e) => `${e.tagName}#${e.id}.${e.className}: ${Math.round(e.getBoundingClientRect().right)}`)]));
    const largos = await passam(); check('no celular: não rola de lado', !largos.length, largos); check('no celular, a escolha da unidade continua à mão', await q.locator('#unTopo').isVisible()); await foto('un-celular');
    check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
    if (roda(30)) {
    secao('30. Tabela de Valores (ADR-728)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 }, acceptDownloads: true }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel) => { if (process.env.UI_SHOT) await (sel ? q.locator(sel) : q).screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, ...(sel ? {} : { fullPage: true }) }); };
    const nada = async (sel, n) => { const v = await axe(q, sel); check(`acessibilidade: ${n}`, !v.length, v); }, texto = (x) => q.locator(x).textContent();
    const modal = async (campos = {}) => { await q.waitForSelector('#modal[open]'); for (const [k, v] of Object.entries(campos)) { const c = q.locator(`#modal [name="${k}"]`); if (await c.evaluate((e) => e.tagName) === 'SELECT') await c.selectOption(v); else await c.fill(v); } await q.click('#modalOk'); };
    const espera = (sel, re) => q.waitForFunction(([x, r]) => new RegExp(r).test(document.querySelector(x)?.textContent ?? ''), [sel, re.source]), linha = (t) => q.locator('.tbv-tab tbody tr', { hasText: t });

    await abrirAba(q, 'precos'); await espera('#tbvLista', /Particular/); check('abre com os itens por categoria e os avisos', /Consultas/.test(await texto('#tbvLista')) && /itens na tabela/.test(await texto('#tbvResumo'))); await nada('#tab-precos', 'tabela de valores'); await foto('tbv-lista');
    await q.click('#tbvNovo'); await q.waitForSelector('#modal [name="categoria"]'); await nada('#modal', 'diálogo do item novo'); await modal({ codigo: 'TX-UI30', nome: 'Taxa de sala Ui 30', categoria: 'taxa', preco: '200,00', custo: '250' });
    await espera('#tbvPainel', /Taxa de sala Ui 30/); await espera('#tbvLista', /Taxa de sala Ui 30/); check('item novo na lista, com o aviso de abaixo do custo', /Abaixo do custo/.test(await linha('Taxa de sala Ui 30').textContent())); await nada('#tbvPainel', 'detalhe do item');
    await q.click('#tbvPreco'); await q.waitForSelector('#modal [name="desde"]'); await nada('#modal', 'diálogo do preço'); await modal({ valor: '1.300,50' }); await q.waitForFunction(() => /1\.300,50/.test(document.querySelector('.tbv-tab').textContent)); check('preço novo em vigor e o anterior no histórico', /substituído/.test(await texto('#tbvPainel'))); await foto('tbv-item', '#tbvPainel');

    await q.click('#tbvTabelas'); await espera('#tbvPainel', /Todos usam a Particular/); await q.click('#tbvTabNova'); await modal({ nome: 'Social Ui', percentual: '-30' }); await espera('#tbvPainel', /30% abaixo da Particular/); check('a tabela nova vira coluna, com o preço calculado', /910,35/.test(await linha('Taxa de sala Ui 30').textContent())); await nada('#tbvPainel', 'tabelas e pacientes'); await foto('tbv-tabelas', '#tbvPainel');
    await q.click('#tbvConvenios'); await q.waitForSelector('#modal [data-checks="c"]'); await q.locator('#modal [data-checks="c"] input').first().check(); await q.click('#modalOk'); await q.waitForFunction(() => document.querySelectorAll('.tbv-tab thead th').length === 5); check('o convênio aparece ao lado', true);

    await q.click('#tbvReajuste'); await q.waitForSelector('#modal [name="arredondar"]'); await nada('#modal', 'diálogo do reajuste'); await q.locator('#modal [data-checks="categorias"] input[value="taxa"]').check(); await modal({ percentual: '10' }); await espera('#tbvPainel', /Simulação do reajuste/);
    check('a simulação mostra de e para sem mudar nada', /1\.430,55/.test(await texto('#tbvPainel')) && /1\.300,50/.test(await linha('Taxa de sala Ui 30').textContent()), await texto('#tbvPainel')); await nada('#tbvPainel', 'simulação do reajuste'); await foto('tbv-reajuste', '#tbvPainel');
    await q.click('#tbvAplicar'); await espera('#tbvPainel', /Reajustes e planilhas/); await q.waitForFunction(() => /1\.430,55/.test(document.querySelector('.tbv-tab').textContent)); await q.locator('[data-tbv-lote]').first().click(); await modal(); await espera('#tbvPainel', /desfeito/); await q.waitForFunction(() => /1\.300,50/.test(document.querySelector('.tbv-tab').textContent)); check('aplicado e desfeito pela tela', true); await nada('#tbvPainel', 'reajustes feitos');

    await q.click('#tbvImportar'); await q.setInputFiles('#tbvArq', { name: 'valores.csv', mimeType: 'text/csv', buffer: Buffer.from('Código;Nome;Categoria;Preço\r\nTX-UI30;;;1.500,00\r\nDI-UI30;Diária Ui 30;Diárias;450,00\r\nNADA-UI30;;;10\r\n') }); await q.click('#tbvImp button[type="submit"]'); await espera('#tbvImpRes', /1 linha com erro/);
    check('a planilha é conferida linha a linha', /código não encontrado/.test(await texto('#tbvImpRes')) && /Importar só as 2 certas/.test(await texto('#tbvImpRes')), await texto('#tbvImpRes')); await nada('#tbvPainel', 'conferência da planilha'); await foto('tbv-planilha', '#tbvPainel');
    await q.click('#tbvImpOk'); await espera('#tbvLista', /Diária Ui 30/); check('importada pela tela', /1\.500,00/.test(await linha('Taxa de sala Ui 30').textContent()));
    await q.click('#tbvExportar'); const [baixa] = await Promise.all([q.waitForEvent('download'), modal()]); check('exporta a planilha', /tabela-de-valores-particular/.test(baixa.suggestedFilename()), baixa.suggestedFilename());
    await q.click('#tbvRegras'); await q.waitForSelector('#modal [name="especial"]'); await nada('#modal', 'diálogo das regras'); await foto('tbv-regras', '#modal'); await modal({ especial: '30', recepcao: '5' }); await q.waitForFunction(() => !document.querySelector('#modal').open); await q.waitForTimeout(400); const rg = await http('GET', '/price-rules'); check('regras salvas', rg.especial_pct === 30 && rg.desconto_max.recepcao === 5, rg);

    await q.fill('#tbvBusca', 'Ui 30'); await q.waitForFunction(() => document.querySelectorAll('.tbv-tab tbody tr:not(.tbv-grupo)').length === 2); check('a busca filtra', true); await q.fill('#tbvBusca', 'zzz nada'); await espera('#tbvLista', /Nenhum item com esse filtro/); await q.fill('#tbvBusca', ''); await espera('#tbvLista', /Consultas/);
    await abrirAba(q, 'orcamentos'); await q.click('#opNovo'); await q.waitForSelector('#modal [name="tabela"]'); check('o orçamento oferece as tabelas', /Social Ui/.test(await texto('#modal'))); await nada('#modal', 'diálogo do orçamento'); await q.keyboard.press('Escape');
    await q.evaluate(() => { document.documentElement.dataset.tema = 'escuro'; }); await abrirAba(q, 'precos'); await q.locator('[data-tbv-item]').first().click(); await espera('#tbvPainel', /Preços/); await q.waitForTimeout(400); await nada('#tab-precos', 'tabela de valores no tema escuro'); await foto('tbv-escuro'); await q.evaluate(() => { delete document.documentElement.dataset.tema; });
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(400); const largos = await q.evaluate(() => (document.documentElement.scrollWidth <= innerWidth + 1 ? [] : [`página com ${document.documentElement.scrollWidth}`, ...[...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.tbv-rolar')).slice(0, 8).map((e) => `${e.tagName}#${e.id}.${e.className}: ${Math.round(e.getBoundingClientRect().right)}`)])); check('no celular: não rola de lado', !largos.length, largos); await foto('tbv-celular');
    check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
    if (roda(31)) {
    secao('31. Estoque, caixa e faturamento por unidade (ADR-729)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 }, acceptDownloads: true }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n, sel) => { if (process.env.UI_SHOT) await (sel ? q.locator(sel) : q).screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, ...(sel ? {} : { fullPage: true }) }); };
    const nada = async (sel, n) => { const v = await axe(q, sel); check(`acessibilidade: ${n}`, !v.length, v); }, texto = (x) => q.locator(x).textContent();
    const modal = async (campos = {}) => { await q.waitForSelector('#modal[open]'); for (const [k, v] of Object.entries(campos)) { const c = q.locator(`#modal [name="${k}"]`); if (await c.evaluate((e) => e.tagName) === 'SELECT') await c.selectOption(v); else await c.fill(v); } await q.click('#modalOk'); };
    const espera = (sel, re) => q.waitForFunction(([x, r]) => new RegExp(r).test(document.querySelector(x)?.textContent ?? ''), [sel, re.source]), linha = (t) => q.locator('.tbv-tab tbody tr', { hasText: t });

    // com uma unidade só, nada muda
    await http('GET', '/branches'); let us = (await http('GET', '/branches')).unidades;
    if (us.length === 1) {
      await abrirAba(q, 'estoque'); await q.waitForSelector('#stockList tbody tr'); check('com uma unidade, o estoque fica como era', !await q.locator('#stockEntre').isVisible() && !/Unidade principal/.test(await texto('#stockList')));
      await abrirAba(q, 'estoqueunidades'); await espera('#teuUma', /uma unidade só/); check('com uma unidade, a tela diz que não há para onde transferir', await q.locator('#teuUma').isVisible() && !await q.locator('#teuTudo').isVisible());
      await http('POST', '/branches', { nome: 'Unidade Ui Sul', sigla: 'uis', cnes: '7654321', copiar_de: us[0].id }); us = (await http('GET', '/branches')).unidades;
    }
    const mae = us.find((u) => u.principal), sul = us.find((u) => !u.principal); await q.reload(); await q.waitForSelector('#app:not([hidden])'); await q.waitForFunction(() => document.querySelectorAll('#unSeletor option').length > 2);
    const est = (await http('GET', '/inventory')).itens.filter((i) => Number(i.disponivel) >= 6 && i.categoria !== 'radiofarmaco'), it = est[0], it2 = est[1];
    await http('PATCH', `/inventory/${it.id}`, { minimo: 4, unidade_id: sul.id });

    // estoque: saldo de cada unidade, entrada e contagem pedem a unidade
    await abrirAba(q, 'estoque'); await espera('#stockList', new RegExp(sul.nome)); const lin = q.locator('#stockList tbody tr', { hasText: it.nome }).first(); check('o saldo aparece por unidade', (await lin.textContent()).includes(`${sul.nome}: 0`), await lin.textContent()); await nada('#tab-estoque', 'estoque com unidades'); await foto('teu-estoque');
    await lin.getByRole('button', { name: 'Entrada' }).click(); await q.waitForSelector('#modal [name="unidade_id"]'); await nada('#modal', 'diálogo da entrada'); await modal({ unidade_id: sul.id, quantidade: '1', lote: 'UI31', validade: '2028-05-10', nota: 'NF 31' }); await q.waitForFunction(([n, u]) => [...document.querySelectorAll('#stockList tbody tr')].some((e) => e.textContent.includes(n) && e.textContent.includes(`${u}: 1`)), [it.nome, sul.nome]); check('a entrada vai para a unidade escolhida', true);

    // transferência: pedir, separar, receber com falta
    await q.click('#stockEntre'); await espera('#teuLista', /Nenhuma transferência/); await q.click('#teuNovo summary'); await q.waitForSelector('#teuItens [data-teu-q]'); await q.selectOption('#teuDe', mae.id); await q.selectOption('#teuPara', sul.id); await espera('#teuSugerir', /sugestão/);
    await q.waitForSelector('#teuSugerir:not([hidden])'); await q.click('#teuSugerir'); const q1 = q.locator(`[data-teu-q="${it.id}"]`); check('a sugestão preenche o que falta para o mínimo', await q1.inputValue() === '3', await q1.inputValue());
    await q.fill('#teuBusca', it2.nome.slice(0, 12)); await q.locator(`[data-teu-q="${it2.id}"]`).fill('2'); await q.fill('#teuObs', 'Repor para a semana'); await q.check('#teuUrgente'); await nada('#teuNovo', 'pedido de material'); await foto('teu-pedido');
    await q.click('#teuPedir'); await espera('#teuDetalhe', /Confira os lotes/); check('pedido na lista, urgente e a separar', /a separar/.test(await texto('#teuLista')) && /urgente/.test(await texto('#teuLista'))); await nada('#teuDetalhe', 'separação dos lotes'); await foto('teu-separar');
    await q.fill('#teuLeva', 'Motorista Ui'); await q.click('#teuEnviar'); await espera('#teuDetalhe', /Confira o que chegou/); check('enviada, a caminho', /a caminho/.test(await texto('#teuLista')) && /Motorista Ui/.test(await texto('#teuDetalhe'))); await nada('#teuDetalhe', 'conferência da chegada');
    const r1 = q.locator('#teuDetalhe [data-teu-r]').first(); await r1.fill('1'); await q.waitForSelector('#teuDetalhe .teu-motivo:not([hidden])'); await q.click('#teuReceber'); await q.waitForTimeout(400); check('sem o motivo da falta não recebe', /Confirmar recebimento/.test(await texto('#teuDetalhe'))); await foto('teu-receber');
    await q.locator('#teuDetalhe .teu-motivo:not([hidden]) input').first().fill('caixa molhada na entrega'); await q.click('#teuReceber'); await espera('#teuLista', /Nenhuma transferência/); await q.selectOption('#teuSituacao', 'recebidas'); await espera('#teuLista', /recebida/); await q.locator('#teuLista [data-teu-ver]').first().click(); await espera('#teuDetalhe', /caixa molhada na entrega/); check('recebida, com a falta e o motivo no histórico', true); await foto('teu-recebida');

    // compras, controlados, caixa e faturamento com a unidade
    await abrirAba(q, 'compras'); await q.waitForSelector('#pcNovo'); await q.click('#pcNovo'); await q.waitForSelector('#modal [name="unidade_id"]'); await modal({ unidade_id: sul.id, item_id: it.id, quantidade: '5' }); await espera('#pcList', new RegExp(`entrega em ${sul.nome}`)); check('a compra diz onde entregar', true); await nada('#tab-compras', 'compras com unidades');
    await abrirAba(q, 'tesouraria'); await q.waitForSelector('#cxNovo'); await q.click('#cxNovo'); await q.waitForSelector('#modal [name="unidade_id"]'); await modal({ unidade_id: sul.id, nome: 'Caixa Ui 31' }); await espera('#cxCaixa', new RegExp(`Caixa Ui 31, ${sul.nome}`)); check('o caixa mostra a unidade', true); await nada('#tab-tesouraria', 'caixa com unidades');
    await abrirAba(q, 'fatpainel'); await q.waitForSelector('#fpConv h3, #fpConv table, #fpConv p'); await abrirAba(q, 'caixaperiodo'); await q.waitForSelector('#cxpTurnos table, #cxpTurnos .estado-vazio, #cxpTurnos p'); await abrirAba(q, 'controlados'); await q.waitForSelector('#ctItens, #ctNovoItem'); check('caixa por período e controlados abrem sem erro', !erros.length, erros);

    // com a unidade escolhida no topo, o mínimo é o dela
    await Promise.all([q.waitForEvent('load'), q.selectOption('#unSeletor', sul.id)]); await q.waitForSelector('#app:not([hidden])'); await q.waitForFunction((id) => document.querySelector('#unSeletor').value === id, sul.id); await abrirAba(q, 'compras'); await q.check('#pcTodos'); await q.waitForSelector(`[data-pv-aj="${it.id}"]`); await q.click(`[data-pv-aj="${it.id}"]`); await q.waitForSelector('#modal [name="minimo"]');
    check('ajuste do mínimo avisa que é da unidade', /só para a unidade/.test(await texto('#modalBody')) && await q.inputValue('#modal [name="minimo"]') === '4'); await modal({ minimo: '7' }); await q.waitForFunction(() => !document.querySelector('#modal').open); await q.waitForTimeout(600); const mins = async (un) => Number((await (await fetch(`${URL}/api/v1/inventory`, { headers: { authorization: `Bearer ${CHAVE}`, 'x-unidade': un } })).json()).itens.find((i) => i.id === it.id).minimo); check('o mínimo mudou só nela', await mins(sul.id) === 7 && await mins(mae.id) === Number(it.minimo), [await mins(sul.id), await mins(mae.id), it.minimo]);

    await q.evaluate(() => { document.documentElement.dataset.tema = 'escuro'; }); await abrirAba(q, 'estoqueunidades'); await q.selectOption('#teuSituacao', 'todas'); await espera('#teuLista', /recebida/); await q.click('#teuNovo summary'); await q.waitForSelector('#teuItens [data-teu-q]'); await q.waitForTimeout(400); await nada('#tab-estoqueunidades', 'material entre unidades no tema escuro'); await foto('teu-escuro'); await q.evaluate(() => { delete document.documentElement.dataset.tema; });
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); const largos = await q.evaluate(() => (document.documentElement.scrollWidth <= innerWidth + 1 ? [] : [`página com ${document.documentElement.scrollWidth}`, ...[...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.table-wrap, table')).slice(0, 8).map((e) => `${e.tagName}#${e.id}.${e.className}`)]));
    check('no celular: não rola de lado', !largos.length, largos); await foto('teu-celular'); check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
    if (roda(32)) {
    secao('32. Comparar unidades (ADR-730)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 }, acceptDownloads: true }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const http = async (m, c, corpo) => (await fetch(`${URL}/api/v1${c}`, { method: m, headers: { authorization: `Bearer ${CHAVE}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })).json();
    const foto = async (n) => { if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, fullPage: true }); }, texto = (x) => q.locator(x).textContent();
    const espera = (sel, re) => q.waitForFunction(([x, r]) => new RegExp(r).test(document.querySelector(x)?.textContent ?? ''), [sel, re.source]);
    let us = (await http('GET', '/branches')).unidades.filter((u) => u.ativa);
    if (us.length === 1) {
      await abrirAba(q, 'comparaunidades'); await espera('#cunUma', /mais de uma unidade/); check('com uma unidade, a tela explica quando a comparação aparece', await q.locator('#cunUma').isVisible() && !await q.locator('#cunTudo').isVisible() && !await q.locator('#cunCsv').isVisible());
      await abrirAba(q, 'indicadores'); await q.waitForSelector('#kpiBody .kpi'); check('e o atalho não aparece em Indicadores', !await q.locator('#kpiComparar').isVisible());
      await http('POST', '/branches', { nome: 'Unidade Ui Sul', sigla: 'uis', copiar_de: us[0].id }); us = (await http('GET', '/branches')).unidades.filter((u) => u.ativa);
    }
    const sul = us.find((u) => !u.principal); await q.reload(); await q.waitForSelector('#app:not([hidden])'); await q.waitForFunction(() => document.querySelectorAll('#unSeletor option').length > 2);
    await abrirAba(q, 'unidades'); await q.waitForSelector('#unComparar:not([hidden])'); await q.click('#unComparar'); await q.waitForSelector('#cunTabela table');
    const cab = await q.locator('#cunTabela thead th').allTextContents(); check('uma coluna por unidade e a do conjunto', cab.length === us.length + 2 && cab.at(-1) === 'Todas' && us.every((u) => cab.some((c) => c.includes(u.nome))), cab);
    const dia1 = /^01\//.test(await texto('#cunPeriodo')) && /^(01\/\d\d\/\d{4}) a \1/.test(await texto('#cunPeriodo'));   // no dia 1º o mês ainda pode não ter movimento, e o grupo não aparece
    check('grupos e período comparado', (dia1 || /Atendimento/.test(await texto('#cunTabela'))) && /Estoque hoje/.test(await texto('#cunTabela')) && /comparado com/.test(await texto('#cunPeriodo')) && !await q.locator('#tab-comparaunidades .tb-barra').count());
    let v = await axe(q, '#tab-comparaunidades'); check('acessibilidade: comparar unidades', !v.length, v); await foto('cun-claro');
    const mesAnt = await q.evaluate(() => { const [a, m] = document.querySelector('#cunMes').value.split('-').map(Number); return new Date(Date.UTC(a, m - 2, 1)).toISOString().slice(0, 7); }); await q.fill('#cunMes', mesAnt); await espera('#cunPeriodo', new RegExp(`^01/${mesAnt.slice(5)}/${mesAnt.slice(0, 4)} a `)); check('outro mês: fechado, sem corte', !/em andamento/.test(await texto('#cunPeriodo'))); await foto('cun-fechado');
    const barra = async () => q.locator('#cunBarras li').count(); await q.selectOption('#cunIndicador', 'receita'); check('o indicador muda as barras e os seis meses', await barra() === us.length && /R\$/.test(await texto('#cunBarras')) && await q.locator('#cunMeses tbody tr').count() === 6, await texto('#cunBarras'));
    const [d] = await Promise.all([q.waitForEvent('download'), q.click('#cunCsv')]), csv = require('fs').readFileSync(await d.path(), 'utf8'); check('planilha com o atual e o anterior de cada unidade', /unidades-\d{4}-\d{2}\.csv/.test(d.suggestedFilename()) && csv.includes(`${sul.nome} (período anterior)`) && csv.includes('Receita prevista (R$)'), csv.slice(0, 300));
    await Promise.all([q.waitForEvent('load'), q.selectOption('#unSeletor', sul.id)]); await q.waitForSelector('#app:not([hidden])'); await q.waitForFunction((id) => document.querySelector('#unSeletor').value === id, sul.id);
    await abrirAba(q, 'indicadores'); await q.waitForSelector('#kpiComparar:not([hidden])'); await q.click('#kpiComparar'); await q.waitForSelector('#cunTabela table'); check('com uma escolhida no topo, continua comparando todas', await q.locator('#cunTabela thead th').count() === us.length + 2);
    await q.evaluate(() => { document.documentElement.dataset.tema = 'escuro'; }); await q.waitForTimeout(300); v = await axe(q, '#tab-comparaunidades'); check('acessibilidade: tema escuro', !v.length, v); await foto('cun-escuro');
    await q.setViewportSize({ width: 390, height: 844 }); await q.waitForTimeout(300); check('no celular: não rola de lado', await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); await foto('cun-celular');
    check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
    if (roda(33)) {
    secao('33. Pós-operatório, aproveitamento do centro cirúrgico e reinternação (ADR-731 a 733)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const foto = async (n) => { if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, fullPage: true }); }, texto = (x) => q.locator(x).textContent(), nada = async (sel, n) => { const v = await axe(q, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    const espera = (sel, re) => q.waitForFunction(([x, r]) => new RegExp(r).test(document.querySelector(x)?.textContent ?? ''), [sel, re.source]);
    const modal = async (campos) => { for (const [k, v] of Object.entries(campos)) { const c = q.locator(`#modal [name="${k}"]`); if (await c.evaluate((e) => e.tagName) === 'SELECT') await c.selectOption(v); else await c.fill(v); } await q.click('#modalOk'); };
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const um = async (sql, v) => (await db.query(sql, v)).rows[0], pessoa = (pr, nome, fone) => um(`INSERT INTO patients (tenant_id, medical_record, name, birth_date, phone_whatsapp) VALUES ($1, $2, $3, '1960-02-02', $4) RETURNING id`, [T, pr, nome, fone]);
    const H = 36e5, atras = (h) => new Date(Date.now() - h * H), sala = await um(`INSERT INTO rooms (tenant_id, name, kind) VALUES ($1, 'Sala Ui 33', 'sala_cirurgica') RETURNING id`, [T]); let n33 = 0;
    const atend = (pac, tipo, status, ini, comecou, acabou) => um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, chair_id, start_at, end_at, source, created_by, started_at, finished_at) VALUES ($1, $2, $3::appointment_type, $4::appointment_subtype, $5, $6, '30000000-0000-4000-8000-000000000002', $7, $8, $9, $10, $10::timestamptz + interval '1 hour', 'recepcao', 'ui', $11, $12) RETURNING id`,
      [T, `AG-UI33-${++n33}`, tipo, tipo === 'cirurgia' ? 'cirurgia' : 'infusao', status, pac, tipo === 'cirurgia' ? '70000000-0000-4000-8000-000000000020' : '70000000-0000-4000-8000-000000000030', sala.id, tipo === 'cirurgia' ? null : '42000000-0000-4000-8000-000000000001', ini, comecou, acabou]);
    const cirurgia = (ag) => um(`INSERT INTO surgeries (tenant_id, appointment_id, laterality, estimated_room_minutes, map_status) VALUES ($1, $2, 'direita', 120, 'finalizado') RETURNING id`, [T, ag]), log = (ent, id, acao, em, antes = null) => db.query(`INSERT INTO audit_logs (tenant_id, entity, entity_id, action, old_status, origin, actor_type, actor_name, created_at) VALUES ($1, $2, $3, $4, $5, 'recepcao', 'user', 'ui', $6)`, [T, ent, id, acao, antes, em]);
    const [p1, p2, p3] = [await pessoa('PT-UI-331', 'Operada Ui Um', '+5511986453301'), await pessoa('PT-UI-332', 'Operado Ui Dois', '+5511986453302'), await pessoa('PT-UI-333', 'Volta Ui Tres', '+5511986453303')];
    const c1 = await cirurgia((await atend(p1.id, 'cirurgia', 'realizado', atras(10 * 24 + 1), atras(10 * 24), atras(10 * 24 - 2))).id); await log('surgery', c1.id, 'rpa', atras(10 * 24 - 1.5)); const ini2 = atras(42); const c2 = await cirurgia((await atend(p2.id, 'cirurgia', 'realizado', ini2, ini2, atras(40))).id);

    await abrirAba(q, 'posoperatorio'); await espera('#popLista', /Operada Ui Um/); const l1 = q.locator('#popLista tbody tr', { hasText: 'Operada Ui Um' }); check('quem contatar, com o momento e o prazo', /10 dias/.test(await l1.textContent()) && /Ligar agora/.test(await l1.textContent()) && /Primeiros dias em casa/.test(await q.locator('#popLista tbody tr', { hasText: 'Operado Ui Dois' }).textContent()), await l1.textContent());
    await q.click(`[data-pop-na="${c1.id}"]`); await espera('#popLista', /1 tentativa/); check('não atendeu conta a tentativa e mantém na lista', true); await nada('#tab-posoperatorio', 'pós-operatório');
    await q.click(`[data-pop="${c1.id}"]`); await q.waitForSelector('#popForm form'); check('o foco vai para o roteiro', await q.evaluate(() => document.activeElement?.closest('#popForm') !== null)); await nada('#popForm', 'roteiro do contato'); await foto('pop-roteiro');
    await q.fill('#popForm [name="temperatura"]', '38,2'); await q.fill('#popForm [name="dor"]', '6'); await q.check('#popForm [name="ferida"][value="pus"]'); for (const [k, v] of [['dreno', 'nao_tem'], ['antibiotico', 'nao'], ['outro_servico', 'internado'], ['o_curativo', 'nao'], ['o_remedios', 'sim'], ['o_retorno', 'sim']]) await q.check(`#popForm [name="${k}"][value="${v}"]`);
    await q.click('#popForm .primary'); await q.waitForSelector('#modal [name="desfecho"]'); check('o alarme abre a conduta na hora, com a CCIH', /alarme urgente/i.test(await texto('#modal')) && await q.locator('#modal [name="ccih"]').count() === 1, await texto('#modal')); await nada('#modal', 'conduta do pós-operatório');
    await q.keyboard.press('Escape'); await espera('#popAlertas', /Suspeita de infecção/); check('sem conduta, o alarme fica na lista', /Alarme urgente/.test(await texto('#popAlertas'))); await foto('pop-claro');
    await q.locator('#popAlertas [data-pop-cd]').first().click(); await q.waitForSelector('#modal [name="desfecho"]'); await modal({ desfecho: 'consulta_antecipada', nota: 'Vem hoje às 16h', ccih: 'sim' }); await espera('#popFeitas', /CCIH: IR/); check('conduta registrada, a CCIH avisada e o alarme some', !await q.locator('#popAlertasBloco').isVisible() && /Vem hoje às 16h/.test(await texto('#popFeitas')), await texto('#popFeitas'));

    // duas cirurgias no dia 10 do mês passado, a primeira com 40 minutos de atraso, e uma suspensa na véspera
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), mes = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7), em = (d, h) => new Date(`${mes}-${d}T${h}:00-03:00`);
    const a = await cirurgia((await atend(p3.id, 'cirurgia', 'realizado', em(10, '07:00'), em(10, '07:40'), em(10, '10:00'))).id); await log('surgery', a.id, 'rpa', em(10, '09:00')); const c = await cirurgia((await atend(p3.id, 'cirurgia', 'realizado', em(10, '10:00'), em(10, '09:35'), em(10, '12:00'))).id); await log('surgery', c.id, 'rpa', em(10, '11:30'));
    const sus = await atend(p3.id, 'cirurgia', 'cancelado', em(12, '07:00'), null, null), s = await cirurgia(sus.id); await log('appointment', sus.id, 'cancelado', em(11, '16:00'));
    await abrirAba(q, 'aproveitacc'); await q.waitForSelector('#accNumeros table'); await q.fill('#accMes', mes); await espera('#accOcorrencias', /Começou 40 min depois/); check('números do mês, atraso e suspensão', /35 min/.test(await texto('#accNumeros')) && /Cancelada/.test(await texto('#accOcorrencias')) && /Sala Ui 33/.test(await texto('#accSalas')), await texto('#accNumeros'));
    await q.click(`[data-acc="${s.id}"]`); await q.waitForSelector('#modal [name="motivo"]'); await nada('#modal', 'motivo da suspensão'); await modal({ motivo: 'leito', nota: 'UTI lotada' }); await espera('#accMotivos', /Falta de leito/); check('motivo registrado e somado', /UTI lotada/.test(await texto('#accOcorrencias'))); await nada('#tab-aproveitacc', 'aproveitamento do centro cirúrgico'); await foto('acc-claro');

    const estadia = async (tipo, entrou, saiu) => { const g = await atend(p3.id, tipo, 'realizado', entrou, entrou, entrou), r = await um(`INSERT INTO bed_reservations (tenant_id, bed_id, appointment_id, period, status) VALUES ($1, (SELECT id FROM beds LIMIT 1), $2, tstzrange($3, $4), 'liberado') RETURNING id`, [T, g.id, entrou, saiu]); await log('bed_reservation', r.id, 'internacao', entrou); await log('bed_reservation', r.id, 'liberacao', saiu, 'ocupado'); return r; };
    await estadia('medicacao', em(14, '09:00'), em(16, '09:00')); const volta = await estadia('medicacao', em(20, '09:00'), em(22, '09:00'));
    await abrirAba(q, 'reinternacao'); await espera('#rinAnalisar', /Volta Ui Tres/); check('volta a analisar, com os dias desde a alta', /depois de 4 dia/.test(await texto('#rinAnalisar')) && await q.inputValue('#rinMes') === mes, await texto('#rinAnalisar')); await nada('#tab-reinternacao', 'reinternação');
    await q.locator(`#rinAnalisar [data-rin="${volta.id}"]`).click(); await q.waitForSelector('#modal [name="tipo"]'); await modal({ tipo: 'relacionada', nota: 'Febre em casa' }); await q.waitForSelector('#modal [name="causa"]'); await nada('#modal', 'causa da reinternação'); await modal({ causa: 'infeccao', evitavel: 'sim' }); await espera('#rinCausas', /Infecção/); check('análise registrada, com a causa', /era evitável/.test(await texto('#rinVoltas')) && !/Volta Ui Tres/.test(await texto('#rinAnalisar')), await texto('#rinVoltas')); await foto('rin-claro');

    await q.evaluate(() => { document.documentElement.dataset.tema = 'escuro'; }); for (const t of ['posoperatorio', 'aproveitacc', 'reinternacao']) { await abrirAba(q, t); await q.waitForTimeout(500); await nada(`#tab-${t}`, `${t} no tema escuro`); } await foto('rin-escuro');
    await q.setViewportSize({ width: 390, height: 844 }); for (const t of ['posoperatorio', 'aproveitacc', 'reinternacao']) { await abrirAba(q, t); await q.waitForTimeout(500); check(`${t} no celular: não rola de lado`, await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); await foto(`${t}-celular`); }
    await abrirAba(q, 'posoperatorio'); await q.click(`[data-pop="${c2.id}"]`); await q.waitForSelector('#popForm form'); check('roteiro no celular: não rola de lado', await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); await foto('pop-roteiro-celular');
    await db.end(); check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }

    if (roda(34)) {
    secao('34. Paciente internado: visita diária, trombose e sepse (ADR-734 a 736)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const foto = async (n) => { if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, fullPage: true }); }, texto = (x) => q.locator(x).textContent(), nada = async (sel, n) => { const v = await axe(q, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    const espera = (sel, re) => q.waitForFunction(([x, r]) => new RegExp(r).test(document.querySelector(x)?.textContent ?? ''), [sel, re.source]), lado = async (n) => check(`${n}: não rola de lado no celular`, await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const modal = async (campos) => { for (const [k, v] of Object.entries(campos)) { const c = q.locator(`#modal [name="${k}"]`); if (await c.evaluate((e) => e.tagName) === 'SELECT') await c.selectOption(v); else await c.fill(v); } await q.click('#modalOk'); };
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const um = async (sql, v) => (await db.query(sql, v)).rows[0], H = 36e5, atras = (h) => new Date(Date.now() - h * H), MED = '30000000-0000-4000-8000-000000000002'; let n34 = 0;
    const internar = async (nome, h, unidade) => { n34++; const p = await um(`INSERT INTO patients (tenant_id, medical_record, name, birth_date, phone_whatsapp) VALUES ($1, $2, $3, '1950-02-02', $4) RETURNING id`, [T, `PT-UI-34${n34}`, nome, `+551198645340${n34}`]);
      const a = await um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, chair_id, start_at, end_at, source, created_by) VALUES ($1, $2, 'medicacao', 'infusao', 'realizado', $3, $4, '70000000-0000-4000-8000-000000000030', (SELECT id FROM rooms LIMIT 1), '42000000-0000-4000-8000-000000000001', $5, $5::timestamptz + interval '2 minutes', 'recepcao', 'ui') RETURNING id`, [T, `AG-UI34-${n34}`, p.id, MED, atras(h)]);
      const l = await um(`INSERT INTO beds (tenant_id, code, kind, unit) VALUES ($1, $2, (SELECT kind FROM beds LIMIT 1), $3) RETURNING id`, [T, `UI34-${n34}`, unidade]); await db.query(`INSERT INTO bed_reservations (tenant_id, bed_id, appointment_id, period, status) VALUES ($1, $2, $3, tstzrange($4, now() + interval '1 day'), 'ocupado')`, [T, l.id, a.id, atras(h)]); return p.id; };
    const p1 = await internar('Internada Ui Um', 75, 'Clínica Ui'), p2 = await internar('Internado Ui Dois', 30, 'Cirúrgica Ui'), dia = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    for (const [p, s, r, pas] of [[p1, 8, 'alto', 86], [p2, 5, 'medio', 112]]) await db.query(`INSERT INTO news_scores (tenant_id, patient_id, resp_rate, spo2, on_oxygen, temperature, systolic_bp, heart_rate, consciousness, score, risk, next_due_at, recorded_by, recorded_at) VALUES ($1, $2, 24, 93, false, 38.4, $3, 112, 'A', $4, $5, now() + interval '4 hours', 'ui', now() - interval '20 minutes')`, [T, p, pas, s, r]);
    await db.query(`INSERT INTO urinary_catheters (tenant_id, patient_id, indication, inserted_on, inserted_by, created_by) VALUES ($1, $2, 'retencao_urinaria', $3, 'Equipe ui', 'ui')`, [T, p1, dia(-8)]);

    await abrirAba(q, 'visitadiaria'); await espera('#vdiLista', /Internada Ui Um/); check('lista dos internados com o que precisa de atenção', /Há 8 dias/.test(await texto('#vdiLista')) && /Hoje ainda não/.test(await texto('#vdiLista'))); await nada('#tab-visitadiaria', 'visita diária');
    await q.selectOption('#vdiUnidade', 'Cirúrgica Ui'); check('filtro por setor', !/Internada Ui Um/.test(await texto('#vdiLista')) && /Internado Ui Dois/.test(await texto('#vdiLista'))); await q.selectOption('#vdiUnidade', '');
    await q.click(`[data-vdi="${p1}"]`); await q.waitForSelector('#vdiForm'); check('o foco vai para o paciente aberto', await q.evaluate(() => document.activeElement?.closest('#vdiDetalhe') !== null)); await nada('#vdiDetalhe', 'paciente da visita'); await foto('vdi-claro');
    await q.click('#vdiForm .primary'); await q.fill('#vdiForm [name="resumo"]', 'Febre hoje. Colher culturas.'); await q.click('#vdiForm .primary'); await q.waitForTimeout(200); check('sem quem participou, não grava', await q.locator('#vdiForm').count() === 1);
    await q.check('#vdiForm [name="equipe"][value="medico"]'); await q.check('#vdiForm [name="equipe"][value="enfermagem"]'); await q.fill('#vdiForm [name="alta"]', dia(3)); await q.locator('[data-vdi-sug]', { hasText: 'sonda vesical' }).click(); check('a sugestão vira meta', /sonda vesical/.test(await q.inputValue('.vdi-meta [name="meta"]')));
    await q.click('#vdiMais'); await q.locator('.vdi-meta [name="meta"]').nth(1).fill('Sentar na poltrona'); await q.locator('.vdi-meta [name="resp"]').nth(1).selectOption('fisioterapia'); await nada('#vdiForm', 'formulário da visita'); await q.click('#vdiForm .primary'); await espera('#vdiDetalhe', /Visita feita hoje/); check('visita gravada, com as metas abertas', await q.locator('[data-vdi-sim]').count() === 2);
    await q.locator('[data-vdi-sim]').first().click(); await espera('#vdiDetalhe', /cumprida/); await q.waitForFunction(() => document.querySelectorAll('[data-vdi-nao]').length === 1); await q.click('[data-vdi-nao]'); await q.waitForSelector('#modal [name="motivo"]'); await modal({ motivo: 'Tontura ao levantar' }); await espera('#vdiDetalhe', /Não cumprida: Tontura/); await espera('#vdiResumo', /50%/); check('metas fechadas contam no percentual', true); await foto('vdi-feita');

    await abrirAba(q, 'trombose'); await espera('#tvpLista', /Internada Ui Um/); check('sem avaliação, com o prazo vencido', /venceu/.test(await texto('#tvpLista'))); await nada('#tab-trombose', 'trombose'); await q.click(`[data-tvp="${p1}"]`); await q.waitForSelector('#tvpForm form'); check('a idade já conta um ponto', /1 ponto/.test(await texto('#tvpPontos')) && /pela idade/.test(await texto('#tvpPontos')));
    await q.check('#tvpForm [name="padua"][value="mobilidade"]'); check('os pontos somam na hora', /4 ponto/.test(await texto('#tvpPontos')) && /risco alto/.test(await texto('#tvpPontos'))); await q.selectOption('#tvpForm [name="decisao"]', 'nenhuma'); check('alto risco sem prevenção pede o motivo', /Por que ficar sem/.test(await texto('#tvpMotivoRot')) && await q.locator('#tvpForm [name="motivo"]').evaluate((e) => e.required)); await nada('#tvpForm', 'avaliação de trombose'); await foto('tvp-form');
    await q.selectOption('#tvpForm [name="escala"]', 'caprini'); check('Caprini troca os fatores e os pontos', /3 ponto/.test(await texto('#tvpPontos')) && await q.locator('#tvpForm [data-escala="padua"]').isHidden()); await q.selectOption('#tvpForm [name="escala"]', 'padua'); await q.selectOption('#tvpForm [name="decisao"]', 'farmacologica'); await q.selectOption('#tvpForm [name="medico"]', MED); await q.click('#tvpForm .primary'); await espera('#tvpLista', /Remédio não prescrito/); check('remédio decidido e não prescrito fica na lista', true); await foto('tvp-claro');

    await abrirAba(q, 'sepse'); await espera('#sepAlertas', /Internado Ui Dois/); check('alertas com os sinais e o prazo', /NEWS2 8/.test(await texto('#sepAlertas')) && /Hipotensão/.test(await texto('#sepAlertas')) && /passou há/.test(await texto('#sepAlertas'))); await nada('#tab-sepse', 'sepse'); await foto('sep-alertas');
    await q.click(`[data-sep-nao="${p2}"]`); await q.waitForSelector('#modal [name="motivo"]'); await nada('#modal', 'afastar sepse'); await modal({ motivo: 'Dor depois do curativo' }); await q.waitForFunction((i) => !document.querySelector(`[data-sep-nao="${i}"]`), p2); check('suspeita afastada sai da lista', true);
    await q.click(`[data-sep-abre="${p1}"]`); await q.waitForSelector('#modal [name="foco"]'); check('a hipotensão já vem marcada', await q.inputValue('#modal [name="hipotensao"]') === 'sim'); await nada('#modal', 'abrir protocolo'); await modal({ foco: 'urina', peso: '70,5' }); await espera('#sepAbertos', /SEP-/); const ab = await texto('#sepAbertos'); check('relógio da primeira hora e volume pelo peso', /Primeira hora: faltam/.test(ab) && /2\.100 mL/.test(ab), ab); await nada('#sepAbertos', 'protocolo aberto');
    const et = async (e, v, re) => { await q.click(`[data-sep-et="${e}"]`); await q.waitForSelector('#modal [name="em"]'); await modal(v); await espera('#sepAbertos', re); }; await et('lactato', { valor: '3,2' }, /3,2 mmol/); check('lactato acima de 2 pede outro', /Novo lactato/.test(await texto('#sepAbertos'))); await et('hemocultura', {}, /2 par/); await et('antibiotico', { detalhe: 'Ceftriaxona 2 g' }, /Ceftriaxona/); await foto('sep-aberto');
    await q.click('[data-sep-pula="volume"]'); await modal({ motivo: 'Insuficiência cardíaca' }); await espera('#sepAbertos', /Insuficiência card/); await et('lactato2', { valor: '1,5' }, /1,5 mmol/); await q.click('[data-sep-fim]'); await q.waitForSelector('#modal [name="desfecho"]'); await nada('#modal', 'encerrar protocolo'); await modal({ medico_id: MED }); await espera('#sepFechados', /Sepse confirmada/); check('encerrado, com os indicadores', /100%/.test(await texto('#sepResumo')) && /Completa/.test(await texto('#sepFechados')), await texto('#sepResumo'));

    await abrirAba(q, 'prontuario'); await q.fill('#ppProntuario', 'PT-UI-341'); await q.click('#ppBuscar'); await q.waitForSelector('#peIdent h3'); await q.click('#peAba-tratamento'); await q.waitForSelector('#peInternado .pe-cartao'); check('o prontuário mostra a internação e a visita', /Internado no leito UI34-1/.test(await texto('#peInternado')) && /Colher culturas/.test(await texto('#peInternado')), await texto('#peInternado')); await nada('#peInternado', 'internação no prontuário');

    await q.evaluate(() => { document.documentElement.dataset.tema = 'escuro'; }); for (const t of ['visitadiaria', 'trombose', 'sepse']) { await abrirAba(q, t); await q.waitForTimeout(500); await nada(`#tab-${t}`, `${t} no tema escuro`); await foto(`${t}-escuro`); }
    await q.setViewportSize({ width: 390, height: 844 }); for (const t of ['visitadiaria', 'trombose', 'sepse']) { await abrirAba(q, t); await q.waitForTimeout(500); await lado(t); await foto(`${t}-celular`); }
    await abrirAba(q, 'visitadiaria'); await q.click(`[data-vdi="${p2}"]`); await q.waitForSelector('#vdiForm'); await q.click('#vdiMais'); await lado('visita aberta'); await foto('vdi-form-celular'); await abrirAba(q, 'trombose'); await q.click(`[data-tvp="${p2}"]`); await q.waitForSelector('#tvpForm form'); await lado('avaliação de trombose'); await foto('tvp-form-celular');
    await db.end(); check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }

    if (roda(35)) {
    secao('35. Glicemia do internado, material por cirurgia e preparo antes da cirurgia (ADR-737 a 739)');
    const { p: q, erros } = await entrar(b, { viewport: { width: 1366, height: 900 } }); paginaAtual = q; q.setDefaultTimeout(12_000);
    const foto = async (n) => { if (process.env.UI_SHOT) await q.screenshot({ path: `${process.env.UI_SHOT}/${n}.png`, fullPage: true }); }, texto = (x) => q.locator(x).textContent(), nada = async (sel, n) => { const v = await axe(q, sel); check(`acessibilidade: ${n}`, !v.length, v); };
    const espera = (sel, re) => q.waitForFunction(([x, r]) => new RegExp(r).test(document.querySelector(x)?.textContent ?? ''), [sel, re.source]), lado = async (n) => check(`${n}: não rola de lado no celular`, await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const modal = async (campos) => { for (const [k, v] of Object.entries(campos)) { const c = q.locator(`#modal [name="${k}"]`); if (await c.evaluate((e) => e.tagName) === 'SELECT') await c.selectOption(v); else await c.fill(v); } await q.click('#modalOk'); };
    try { process.loadEnvFile('.env'); } catch { /* o ambiente já traz o endereço do banco */ }
    const { Client } = require('pg'), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); const T = '10000000-0000-4000-8000-000000000001'; await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    const um = async (sql, v) => (await db.query(sql, v)).rows[0], H = 36e5, atras = (h) => new Date(Date.now() - h * H), MED = '30000000-0000-4000-8000-000000000002'; let n35 = 0;
    const internar = async (nome, h, unidade) => { n35++; const p = await um(`INSERT INTO patients (tenant_id, medical_record, name, birth_date, phone_whatsapp) VALUES ($1, $2, $3, '1950-02-02', $4) RETURNING id`, [T, `PT-UI-35${n35}`, nome, `+551198645350${n35}`]);
      const a = await um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, chair_id, start_at, end_at, source, created_by) VALUES ($1, $2, 'medicacao', 'infusao', 'realizado', $3, $4, '70000000-0000-4000-8000-000000000030', (SELECT id FROM rooms LIMIT 1), '42000000-0000-4000-8000-000000000001', $5, $5::timestamptz + interval '2 minutes', 'recepcao', 'ui') RETURNING id`, [T, `AG-UI35-${n35}`, p.id, MED, atras(h)]);
      const l = await um(`INSERT INTO beds (tenant_id, code, kind, unit) VALUES ($1, $2, (SELECT kind FROM beds LIMIT 1), $3) RETURNING id`, [T, `UI35-${n35}`, unidade]); await db.query(`INSERT INTO bed_reservations (tenant_id, bed_id, appointment_id, period, status) VALUES ($1, $2, $3, tstzrange($4, now() + interval '1 day'), 'ocupado')`, [T, l.id, a.id, atras(h)]); return p.id; };
    const p1 = await internar('Glicemia Ui Um', 30, 'Clínica Ui'), p2 = await internar('Glicemia Ui Dois', 30, 'Clínica Ui'), dia = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), MAST = '70000000-0000-4000-8000-000000000020';
    const cirurgia = async (pac, quando, n) => { const a = await um(`INSERT INTO appointments (tenant_id, protocol, type, subtype, status, patient_id, professional_id, procedure_id, room_id, start_at, end_at, source, created_by) VALUES ($1, $2, 'cirurgia', 'cirurgia', 'confirmado', $3, $4, $5, (SELECT r.id FROM rooms r JOIN branches b ON b.id = r.branch_id WHERE b.is_main LIMIT 1), $6, $6::timestamptz + interval '1 minute', 'recepcao', 'ui') RETURNING id`, [T, `AG-UI-35C${n}`, pac, MED, MAST, quando]); const s = await um(`INSERT INTO surgeries (tenant_id, appointment_id, estimated_room_minutes) VALUES ($1, $2, 180) RETURNING id`, [T, a.id]); return { id: s.id, ag: a.id }; };
    const item = async (nome, cat, qt) => { const i = await um(`INSERT INTO inventory_items (tenant_id, code, name, category, unit) VALUES ($1, $2, $3, $4::inventory_category, 'un') RETURNING id`, [T, `UI35-${nome}`, `Ui ${nome}`, cat]); if (qt) await db.query(`SELECT inventory_entrada($1, $2, 'L35', '2028-01-31'::date, (SELECT id FROM branches WHERE tenant_id = $3 AND is_main))`, [i.id, qt, T]); return i.id; };
    const fio = await item('Fio de sutura', 'insumo', 50), clipe = await item('Clipe', 'insumo', 1), c1 = await cirurgia(p1, atras(-22), 1); await cirurgia(p2, atras(-25 * 24), 2);
    const sel = async (s, v) => { await q.selectOption(s, v); }, escuta = (s) => q.evaluate((x) => document.activeElement?.closest(x) !== null, s);

    await abrirAba(q, 'glicemia'); await espera('#glcLista', /Nenhum internado com esquema/); await nada('#tab-glicemia', 'glicemia vazia');
    await q.click('#glcEsquema'); await q.waitForSelector('#glcForm form'); check('o foco vai para o formulário', await escuta('#glcForm')); await sel('#glcForm [name="paciente"]', p1); await sel('#glcForm [name="insulina"]', 'regular'); await sel('#glcForm [name="horas"]', '6'); await sel('#glcForm [name="medico"]', MED);
    for (const [k, [de, un]] of [['150', '2'], ['200', '4,5'], ['300', '8']].entries()) { await q.locator('#glcForm [name="de"]').nth(k).fill(de); await q.locator('#glcForm [name="un"]').nth(k).fill(un); } await nada('#glcForm', 'prescrever esquema'); await foto('glc-esquema'); await q.click('#glcForm .primary'); await espera('#glcLista', /200 a 299: 4,5 U/); check('esquema com as faixas na lista', /300 ou mais: 8 U/.test(await texto('#glcLista')));
    await q.click(`[data-glc-mede="${p1}"]`); await q.fill('#glcForm [name="valor"]', '215'); check('a dose da faixa aparece na hora', /pede 4,5 unidade/.test(await texto('#glcLeitura')) && await q.inputValue('#glcForm [name="dose"]') === '4,5'); await sel('#glcForm [name="momento"]', 'apos_refeicao'); check('depois da refeição o esquema não vale', /só vale/.test(await texto('#glcLeitura')) && await q.inputValue('#glcForm [name="dose"]') === '0'); await sel('#glcForm [name="momento"]', 'horario');
    await q.fill('#glcForm [name="conferente"]', 'Enfermeira Ui'); await nada('#glcForm', 'registrar glicemia'); await q.click('#glcForm .primary'); await espera('#glcLista', /215 mg\/dL/); await q.click('#glcNova'); await sel('#glcForm [name="paciente"]', p1); await q.fill('#glcForm [name="valor"]', '52'); check('hipoglicemia avisa antes de gravar e esconde a insulina', /Hipoglicemia grave/.test(await texto('#glcLeitura')) && await q.locator('#glcDose').isHidden()); await foto('glc-hipo');
    await q.click('#glcForm .primary'); await q.waitForSelector('#modal [name="conduta"]'); await nada('#modal', 'conduta na hipoglicemia'); await q.click('#modal button[value="cancel"], #modal button:not(#modalOk)'); await espera('#glcLista', /Hipoglicemia sem conduta/); check('sem a conduta, o alerta fica', /1com hipoglicemia/.test(await texto('#glcResumo')));
    await q.click('[data-glc-trata]'); await q.waitForSelector('#modal [name="conduta"]'); await modal({ conduta: 'glicose_ev', detalhe: '40 mL a 50%' }); await espera('#glcLista', /Medir de novo/); check('nova medida com o relógio de 15 minutos', /em 1[45] min/.test(await texto('#glcLista'))); await nada('#tab-glicemia', 'glicemia'); await foto('glc-claro');
    await q.click(`[data-glc-hist="${p1}"]`); await espera('#glcForm', /Glicose na veia/); check('histórico com dose, conferente e conduta', /4,5 U/.test(await texto('#glcForm')) && /Enfermeira Ui/.test(await texto('#glcForm'))); await nada('#glcForm', 'histórico da glicemia');

    await abrirAba(q, 'materialcirurgia'); await espera('#mtcLista', /Glicemia Ui Um/); await q.click('#mtcNova'); await sel('#mtcForm [name="proc"]', MAST); for (const i of [fio, clipe]) { await sel('#mtcItem', i); await q.click('#mtcMais'); }
    await q.fill(`[data-linha="${fio}"] [name="qtd"]`, '4'); await q.fill(`[data-linha="${clipe}"] [name="qtd"]`, '2'); await nada('#mtcForm', 'lista de material'); await foto('mtc-lista'); await q.click('#mtcForm .primary'); await espera('#mtcFaltas', /Ui Clipe \(precisa de \d+, tem 1/); check('a lista entra e mostra o que falta no estoque', /2 item\(ns\)/.test(await texto('#mtcListas')));
    await q.click(`[data-mtc="${c1.id}"]`); await q.waitForSelector(`#mtcForm [data-linha="${clipe}"]`); check('separação já vem com a lista e o aviso de saldo', await q.inputValue(`[data-linha="${fio}"] [name="qtd"]`) === '4' && /só 1/.test(await texto('#mtcForm'))); check('a tabela do formulário não tem filtro nem páginas', await q.locator('#mtcForm .tb-barra, #mtcForm input[type=search]').count() === 0 && !/Exportar CSV/.test(await texto('#mtcForm'))); await nada('#mtcForm', 'separar material'); await q.fill(`[data-linha="${clipe}"] [name="qtd"]`, '1'); await q.click('#mtcForm .primary'); await espera('#mtcLista', /Separado/);
    await db.query(`UPDATE appointments SET status = 'realizado', finished_at = now() WHERE id = $1`, [c1.ag]); await q.click('#mtcAtualizar'); await espera('#mtcLista', /A conferir/); await q.click(`[data-mtc="${c1.id}"]`); await q.waitForSelector(`[data-linha="${fio}"] [name="usado"]`); await q.fill(`[data-linha="${fio}"] [name="usado"]`, '2'); await q.fill(`[data-linha="${fio}"] [name="perdido"]`, '1'); await nada('#mtcForm', 'conferir material'); await foto('mtc-conferir'); await q.click('#mtcForm .primary'); await espera('#mtcLista', /Conferido/);
    await q.click(`[data-mtc="${c1.id}"]`); await espera('#mtcForm', /baixou mais 3/); await nada('#mtcForm', 'material conferido'); await q.uncheck('#mtcSo'); check('comparação com uma cirurgia conferida', /1 conferida/.test(await texto('#mtcComparacao')) && /Ui Fio/.test(await texto('#mtcComparacao'))); await nada('#tab-materialcirurgia', 'material por cirurgia'); await foto('mtc-claro');

    await abrirAba(q, 'prehabilitacao'); await espera('#prhFila', /Glicemia Ui Dois/); await nada('#tab-prehabilitacao', 'preparo antes da cirurgia'); await q.click(`[data-prh-abre="${p2}"]`); await q.waitForSelector('#prhForm form'); for (const [k, v] of Object.entries({ caminhada_m: '380', peso_kg: '70,5', exercicio_min: '150', proteina_g: '90', respiracao_vezes: '3', profissional: 'Fisio Ui' })) await q.fill(`#prhForm [name="${k}"]`, v);
    await sel('#prhForm [name="fuma"]', 'sim'); await nada('#prhForm', 'montar plano'); await foto('prh-plano'); await q.click('#prhForm .primary'); await espera('#prhAbertos', /150 min de exercício por semana/); check('plano aberto com os avisos', /não está no programa de tabagismo/.test(await texto('#prhAbertos')) && !/Glicemia Ui Dois/.test(await texto('#prhFila')));
    await q.click('[data-prh-cont]'); await q.waitForSelector('#prhForm [name="proteina_dias"]'); check('só pergunta as metas do plano', await q.locator('#prhForm [name="forca_vezes"]').count() === 0); await q.fill('#prhForm [name="exercicio_min"]', '60'); await q.fill('#prhForm [name="proteina_dias"]', '7'); await q.check('#prhForm [value="tontura"]'); check('sintoma abre a conduta', await q.locator('#prhConduta').isVisible()); await nada('#prhForm', 'registrar a semana'); await q.fill('#prhForm [name="conduta"]', 'Reduziu a caminhada'); await q.click('#prhForm .primary'); await espera('#prhAbertos', /Teve tontura/); await q.click('#prhAbertos summary'); check('contato com a adesão', /70%/.test(await texto('#prhAbertos'))); await foto('prh-claro'); await nada('#prhAbertos', 'acompanhamento');
    await q.click('#prhNovo'); await q.waitForSelector('#prhForm [name="proc"]'); await nada('#prhForm', 'plano para outro paciente'); await q.click('#prhForm [data-fecha]');
    await abrirAba(q, 'prontuario'); await q.fill('#ppProntuario', 'PT-UI-352'); await q.click('#ppBuscar'); await q.waitForSelector('#peIdent h3'); await q.click('#peAba-tratamento'); await q.waitForSelector('#pePrehab .pe-cartao'); check('o prontuário mostra o preparo', /fez 70% do plano/.test(await texto('#pePrehab'))); await nada('#pePrehab', 'preparo no prontuário');
    await abrirAba(q, 'prehabilitacao'); await espera('#prhAbertos', /PH-/); await q.click('[data-prh-fim]'); await q.waitForSelector('#modal [name="desfecho"]'); await nada('#modal', 'encerrar preparo'); await modal({ desfecho: 'operou', caminhada_m: '410' }); await espera('#prhFechados', /380 para 410 m/); check('encerrado com o ganho da caminhada', /\+30 m/.test(await texto('#prhFechados')));

    await q.evaluate(() => { document.documentElement.dataset.tema = 'escuro'; }); for (const t of ['glicemia', 'materialcirurgia', 'prehabilitacao']) { await abrirAba(q, t); await q.waitForTimeout(500); await nada(`#tab-${t}`, `${t} no tema escuro`); await foto(`${t}-escuro`); }
    await q.setViewportSize({ width: 390, height: 844 }); for (const t of ['glicemia', 'materialcirurgia', 'prehabilitacao']) { await abrirAba(q, t); await q.waitForTimeout(500); await lado(t); await foto(`${t}-celular`); }
    await abrirAba(q, 'glicemia'); await q.click(`[data-glc-esq="${p1}"]`); await q.waitForSelector('#glcForm form'); await lado('prescrever esquema'); await foto('glc-form-celular'); await abrirAba(q, 'materialcirurgia'); await q.click(`[data-mtc="${c1.id}"]`); await q.waitForSelector('#mtcForm form'); await lado('conferência'); await q.click('[data-mtc-ed]'); await lado('editar lista'); await foto('mtc-form-celular');
    await db.end(); check('nenhum erro de JavaScript', !erros.length, erros); await q.context().close();
    }
  } catch (e) {
    falhas++; console.log(`  ✘ o teste de tela parou: ${e.message.split('\n').slice(0, 4).join(' ')}`);
    if (process.env.UI_SHOT && paginaAtual) await paginaAtual.screenshot({ path: `${process.env.UI_SHOT}/parou.png`, fullPage: true }).catch(() => {});
  } finally {
    await b.close();
    try { process.kill(-srv.pid); } catch { srv.kill(); }
  }
  console.log(`\n${falhas ? '❌' : '✅'} ${ok} verificações de tela OK, ${falhas} falha(s)`);
  process.exit(falhas ? 1 : 0);
})();
