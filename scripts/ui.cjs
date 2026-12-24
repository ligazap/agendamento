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
const roda = (n) => !process.env.UI_SO || process.env.UI_SO.split(',').includes(String(n));

async function subirServidor() {
  const srv = spawn('npx', ['tsx', '--env-file-if-exists=.env', 'src/server.ts'], {
    env: { ...process.env, PORT: String(PORTA), RATE_LIMIT_PER_MIN: '100000' }, stdio: ['ignore', 'ignore', 'pipe'], detached: true,
  });
  let erro = ''; srv.stderr.on('data', (d) => { erro += d; });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${URL}/health`)).ok) return srv; } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`o servidor não subiu na porta ${PORTA}: ${erro.slice(-500)}`);
}

async function entrar(b, opcoes) {
  const ctx = await b.newContext({ ...opcoes, bypassCSP: true });   // o axe é injetado na página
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
    check('o prontuário não acha o paciente', (await p.locator('#nvPacRes .pick').count()) === 0);
    check('consulta sem o filtro "Tipo de consulta"', await p.locator('#nvProcWrap').isHidden());
    await p.selectOption('#nvTipo', 'exame'); await p.waitForTimeout(400);
    check('exame mostra o campo Exame', await p.locator('#nvProcWrap').isVisible());
    await p.selectOption('#nvTipo', 'consulta'); await p.waitForTimeout(400);
    check('o médico é um campo de texto (a lista fica escondida)', (await p.locator('#nvProfTxt').isVisible()) && (await p.locator('#nvProf').isHidden()));
    check('Encaixe e Jornada são botões com ícone', (await p.locator('.aa-extra summary.aa-icobtn svg').count()) === 2);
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
      const valor = await el.inputValue();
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
      check(`diálogo de #${id}: a lista aparece por cima e preenche o prontuário sem fechar`, (await c.inputValue()) === MARIA.pr && (await p.locator('dialog[open]').count()) === 1, await c.inputValue());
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
    const telas = await p.$$eval('#tabs button[data-tab]', (x) => [...new Set(x.map((b) => b.dataset.tab))]);
    await p.addScriptTag({ path: AXE });
    const probl = { claro: {}, escuro: {} }, dupTela = {};
    for (const tema of ['claro', 'escuro']) {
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
    check('tema claro: nenhuma tela com problema de acessibilidade (WCAG 2.1 AA)', !Object.keys(probl.claro).length, probl.claro);
    check('tema escuro: nenhuma tela com problema de contraste', !Object.keys(probl.escuro).length, probl.escuro);
    check('nenhum id repetido depois de abrir cada tela', !Object.keys(dupTela).length, dupTela);

    }
    if (roda(7)) {
    secao('7. Celular (iPhone 13)');
    const cel = await entrar(b, { ...devices['iPhone 13'] });
    await abrirGrade(cel.p);
    const larg = await cel.p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    check('a página cabe na largura da tela', larg[0] <= larg[1], larg);
    check('a grade vira blocos', (await cel.p.$eval('.aa-gd-t tbody tr', (t) => getComputedStyle(t).display).catch(() => '')) === 'grid');
    const menu = cel.p.locator('.aa-menu summary').first();
    if (await menu.count()) { await menu.click(); await cel.p.waitForTimeout(300); check('o menu Ações abre', (await cel.p.locator('.aa-menu[open]').count()) === 1); }
    check('nenhum erro no console (celular)', cel.erros.length === 0, cel.erros);
    }
  } catch (e) {
    falhas++; console.log(`  ✘ o teste de tela parou: ${e.message.split('\n')[0]}`);
    if (process.env.UI_SHOT && paginaAtual) await paginaAtual.screenshot({ path: `${process.env.UI_SHOT}/parou.png`, fullPage: true }).catch(() => {});
  } finally {
    await b.close();
    try { process.kill(-srv.pid); } catch { srv.kill(); }
  }
  console.log(`\n${falhas ? '❌' : '✅'} ${ok} verificações de tela OK, ${falhas} falha(s)`);
  process.exit(falhas ? 1 : 0);
})();
