// App 2.11.0 and program version 8: muscle dropdowns, Upper and Lower, and an update that must
// not lose edits made on the phone. Run from the repo root:
// SITE=. NODE_PATH=$(npm root -g) node tests/version8.test.js
// Uses only tests/fake-test-data.json plus made up sets, and the frozen files program-v7.json and program-v8.json.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const SITE = path.resolve(process.env.SITE || '.');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'v8site-'));
fs.cpSync(SITE, TMP, { recursive: true, filter: s => !/[\\/](\.git|tests|private)([\\/]|$)/.test(s) });
const rd = f => JSON.parse(fs.readFileSync(path.join(__dirname, f)));
const fake = rd('fake-test-data.json'), v7 = rd('program-v7.json'), v8 = rd('program-v8.json');
const setProg = o => fs.writeFileSync(path.join(TMP, 'program.json'), JSON.stringify(o));
const clone = o => JSON.parse(JSON.stringify(o));
const results = [];
const ok = (n, c, x = '') => { results.push(!!c); console.log((c ? 'PASS  ' : 'FAIL  ') + n + (c || !x ? '' : '  -> ' + x)); };
const eq = (n, a, b) => ok(n, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a) + ' vs ' + JSON.stringify(b));
const PORT = +process.env.PORT || (20000 + Math.floor(Math.random() * 20000)), URL_ = `http://localhost:${PORT}/`;
let srv;
const killSrv = () => { try { if (srv) srv.kill(); } catch (e) {} };

// Exercises added in the app, never in a program file before version 8.
const PHONE_ONLY = {
  c_mwtxdcj0: { name: 'Lat Raises', day: 'push', gym: 'minto', muscle: 'Shoulders', sets: 2, lo: 8, hi: 12, load: 'upper' },
  c_mx283fxf: { name: 'Seated Shoulder Press (plate loaded)', day: 'push', gym: 'montpetit', muscle: 'Shoulders', sets: 2, lo: 8, hi: 12, load: 'upper' },
  c_mwvgcqxr: { name: 'Cable Rows', day: 'pull', gym: 'montpetit', muscle: 'Back', sets: 2, lo: 8, hi: 10, load: 'upper' },
  c_mwvgj73c: { name: 'Seated Row Machine - XL2-1200', day: 'pull', gym: 'montpetit', muscle: 'Back', sets: 2, lo: 8, hi: 12, load: 'upper' },
  c_mx3qbcg8: { name: 'Abdominal (AP-3200)', day: 'pull', gym: 'minto', sets: 3, lo: 8, hi: 12, load: 'upper' },
  c_mx5ga79u: { name: 'Seated Calf Raises - Cybex', day: 'legs', gym: 'both', muscle: 'Calves', sets: 3, lo: 8, hi: 12, load: 'lower' }
};
const EDIT = { name: 'Seated Shoulder Press: XL2-700', gym: 'montpetit' };

// A phone on version 7 with those edits and made up sets logged on every edited exercise.
function phoneData() {
  const custom = {}, G = {};
  v7.groups.forEach(g => g.members.forEach((m, i) => { G[m] = { grp: g.id, gname: g.name, rank: i + 1 }; }));
  const n = { push: 0, pull: 0, legs: 0 };
  const put = (id, e) => {
    const d = Object.assign({ gym: 'both', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' }, e, G[id]);
    delete d.id; d.order = (++n[d.day]) * 10;
    const f = v7.fullBody.indexOf(id); if (f >= 0) d.fb = (f + 1) * 10;
    custom[id] = d;
  };
  v7.exercises.forEach(e => put(e.id, clone(e)));
  Object.keys(PHONE_ONLY).forEach(id => put(id, clone(PHONE_ONLY[id])));
  Object.assign(custom.p_shoulder, EDIT);
  const d = clone(fake.data), ids = Object.keys(PHONE_ONLY).concat(['p_shoulder', 'p_chestpress']);
  d.custom = custom; d.meta = { v2: { done: true } };
  ids.forEach((id, i) => {
    const key = '2026-10-2' + i + '_' + custom[id].day, sets = [1, 2, 3].map(k => ({ weight: 20 + i, reps: 8 + k, rpe: 8 }));
    d.sessions[key] = { date: key.slice(0, 10), day: custom[id].day, gym: 'minto', log: { [id]: sets }, names: { [id]: custom[id].name } };
    d.progress[id] = { sets, date: key.slice(0, 10), seed: false, name: custom[id].name };
    d.notes[id] = { text: 'FAKE note ' + i };
  });
  d.body = { '2026-10-20': { weight: 100 } }; d.food = { '2026-10-20': { entries: [10], total: 10 } }; d.goals = { nutrition: { protein: 111, floor: 99 } };
  return d;
}

(async () => {
  srv = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', TMP], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errs = [];
  const store = p => p.evaluate(() => JSON.parse(localStorage.getItem('pplx2:data:v1') || '{}'));
  const settle = p => p.waitForFunction(() => document.getElementById('sync').textContent === 'All saved', null, { timeout: 15000 });
  const open = async (p, g) => { await p.goto(URL_); await p.click(`#gymPick button[data-gym="${g}"]`); await p.waitForTimeout(500); };
  const day = async (p, d) => { await p.click('#nav button[data-tab="today"]'); await p.click(`#daySeg button[data-day="${d}"]`); await p.waitForTimeout(80); };
  const heads = p => p.$$eval('.exlist .mname', e => e.map(x => x.textContent));
  const names = p => p.$$eval('.exlist .exname', e => e.map(x => x.textContent));
  const shown = p => p.$$eval('.exlist .exname', e => e.filter(x => x.offsetParent).map(x => x.textContent));
  const sect = (p, m) => p.locator('.msec', { has: p.locator(`.mname:text-is("${m}")`) });
  const rest = s => { const c = clone(s); delete c.custom; return JSON.stringify(c); };
  const history = async p => { await p.click('#nav button[data-tab="history"]'); await p.waitForTimeout(300); return p.$$eval('#history .hcard', c => c.map(x => x.textContent)); };
  const newPhone = async (data, applied) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 850 }, serviceWorkers: 'block' });
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL_ + 'manifest.webmanifest');
    await p.evaluate(([d, a]) => { localStorage.setItem('pplx2:data:v1', JSON.stringify(d)); localStorage.setItem('pplx2:programApplied', String(a)); }, [data, applied]);
    return p;
  };
  const apply = async p => { await p.click('#programBanner'); await p.click('#programYes'); await settle(p); };

  // ---- A: the update keeps every phone edit and all history ----
  setProg(v7);
  const start = phoneData();
  const page = await newPhone(start, 7);
  await open(page, 'minto');
  ok('A0: a phone on version 7 is offered nothing', !(await page.isVisible('#programBanner')));
  const hist0 = await history(page);
  setProg(v8); await open(page, 'minto');
  const before = await store(page);
  ok('A1: version 8 is offered, and nothing changes before Apply', (await page.isVisible('#programBanner')) && JSON.stringify(before) === JSON.stringify(start));
  await page.click('#programBanner');
  const sec = await page.textContent('#programSection');
  ok('A1: the update screen lists the Chest Press change', sec.includes('Chest Press Machine: sets 3 to 2; warm-up sets 0 to 1; tip text changed'), sec);
  ok('A1: it lists both new lists, and not Full Body, which did not change', sec.includes('Upper list, in this order') && sec.includes('Lower list, in this order') && !sec.includes('Full Body list, in this order'));
  ok('A1: nothing is new, removed or renamed', !sec.includes('New exercises') && !sec.includes('Removed') && !sec.includes('→') && !sec.includes('gym:'), sec);
  await page.click('#programYes'); await settle(page);
  const after = await store(page);
  eq('A2: all 50 exercises are still there', Object.keys(after.custom).sort(), Object.keys(before.custom).sort());
  ok('A2: everything except the exercise list is identical (sessions, notes, progress, body, food, goals)', rest(before) === rest(after));
  // the only fields allowed to differ, exercise by exercise
  const want = {}, w = (id, o) => { want[id] = Object.assign(want[id] || {}, o); };
  ['p_incline', 'c_mu0fanxt', 'c_mu6a0yyd', 'c_mw9osbjk'].forEach(i => w(i, { muscle: 'Upper Chest' }));
  ['pl_pulldown', 'c_mwgzonul'].forEach(i => w(i, { muscle: 'Lats' }));
  ['c_mw02qgc9', 'c_mu21v74p', 'c_mubm1edn', 'c_mv18thxb', 'c_mwmgqk1l', 'c_mwvgcqxr', 'c_mwvgj73c'].forEach(i => w(i, { muscle: 'Rows' }));
  w('c_mx3qbcg8', { muscle: 'Core' });
  w('p_chestpress', { sets: 2, warmup: 1, cue: '2 sets to failure, foot pedals' });
  w('c_mwvgcqxr', { grp: 'g_row', gname: 'Closed Grip Row', rank: 6 }); w('c_mwvgj73c', { grp: 'g_row', gname: 'Closed Grip Row', rank: 7 });
  w('c_mx283fxf', { grp: 'g_shoulder', gname: 'Seated Shoulder Press', rank: 5 });
  w('p_latraise', { grp: 'g_latraise', gname: 'Lateral Raise', rank: 1 }); w('c_mwtxdcj0', { grp: 'g_latraise', gname: 'Lateral Raise', rank: 2 });
  v8.upper.forEach((i, k) => w(i, { ub: (k + 1) * 10 })); v8.lower.forEach((i, k) => w(i, { lb: (k + 1) * 10 }));
  const bad = [];
  Object.keys(before.custom).forEach(id => {
    const a = before.custom[id], b = after.custom[id];
    new Set(Object.keys(a).concat(Object.keys(b))).forEach(f => {
      if (f === 'order' || f === 'updatedAt') return;
      const exp = want[id] && f in want[id] ? want[id][f] : a[f];
      if (JSON.stringify(b[f]) !== JSON.stringify(exp)) bad.push(id + '.' + f + '=' + b[f]);
    });
  });
  ok('A3: only the planned fields changed, on every exercise', !bad.length, bad.join(', '));
  ok('A3: p_shoulder keeps the name and Montpetit tag from the phone', after.custom.p_shoulder.name === EDIT.name && after.custom.p_shoulder.gym === EDIT.gym);
  Object.keys(PHONE_ONLY).forEach(id => {
    const k = ['name', 'day', 'gym', 'sets', 'lo', 'hi', 'load'], a = after.custom[id];
    ok('A4: ' + PHONE_ONLY[id].name + ' keeps its name, gym, sets, reps and logged sets', a && k.every(f => a[f] === PHONE_ONLY[id][f]) &&
      JSON.stringify(after.progress[id]) === JSON.stringify(start.progress[id]) && Object.values(after.sessions).some(s => s.log[id]));
  });
  const hist1 = await history(page);
  eq('A5: History shows the same workouts and sets (except Working volume on Chest Press, see A6)',
    hist1.filter(x => !x.includes('Chest Press Machine')), hist0.filter(x => !x.includes('Chest Press Machine')));
  const cut = l => l.filter(x => x.includes('Chest Press Machine')).map(x => x.split('Working volume')[0]);
  eq('A6: old Chest Press workouts still list every set', cut(hist1), cut(hist0));
  await open(page, 'minto');
  ok('A7: after a reload nothing is offered again', !(await page.isVisible('#programBanner')) && JSON.stringify(await store(page)) === JSON.stringify(after));
  const guard = await newPhone(start, 6); setProg(v7); await open(guard, 'minto'); await apply(guard);
  ok('A8: the check can fail: a file without the phone edits does overwrite the shoulder press', (await store(guard)).custom.p_shoulder.name === 'Seated Shoulder Press');
  await guard.context().close(); setProg(v8);

  // ---- B: dropdown sections ----
  await open(page, 'minto'); await day(page, 'push');
  eq('B1: Push sections', await heads(page), ['Upper Chest', 'Chest', 'Shoulders', 'Triceps', 'Core']);
  eq('B1: every section starts closed', await shown(page), []);
  eq('B2: Chest holds chest press, flat press and chest fly', await sect(page, 'Chest').locator('.exname').allTextContents(), ['Chest Press Machine', 'Flat Press', 'Chest Fly Machine']);
  await sect(page, 'Chest').locator('.mhead').click();
  eq('B2: a tap opens one section', await shown(page), ['Chest Press Machine', 'Flat Press', 'Chest Fly Machine']);
  await sect(page, 'Chest').locator('.mhead').click();
  eq('B2: a second tap closes it', await shown(page), []);
  await day(page, 'pull');
  eq('B3: Pull sections at Minto', await heads(page), ['Lats', 'Rows', 'Rear Delts', 'Biceps', 'Forearms', 'Core']);
  await day(page, 'legs');
  eq('B3: Legs sections', await heads(page), ['Squat Movements', 'Quads', 'Hamstrings', 'Hips', 'Calves']);
  await day(page, 'push');
  await sect(page, 'Chest').locator('.mhead').click();
  await page.click('.exhead:has(.exname:text-is("Chest Fly Machine"))');
  for (let i = 0; i < 2; i++) { await page.click('.setrow.active .logbtn, .setrow.active button:has-text("Log")'); await page.waitForTimeout(80); }
  await settle(page);
  ok('B4: finishing the last exercise of Chest opens Shoulders on its first card', (await page.locator('.ex.open .exname').textContent()) === 'Seated Shoulder Press XL2-700' && (await sect(page, 'Shoulders').locator('.mhead').getAttribute('aria-expanded')) === 'true');
  eq('B4: the header counts what is done', await sect(page, 'Chest').locator('.mmeta').textContent(), '1 of 3 done');
  await sect(page, 'Shoulders').locator('.mhead').click();
  ok('B5: closing the section with the open exercise closes both', !(await page.$('.ex.open')) && (await sect(page, 'Shoulders').locator('.mhead').getAttribute('aria-expanded')) === 'false');
  await page.click('#nav button[data-tab="plan"]');
  const pl = await page.textContent('#plan');
  ok('B6: Plan shows the Upper, Lower and Full Body lists', ['Upper · not part', 'Lower · not part', 'Full Body · not part'].every(x => pl.includes(x)));

  // ---- C: Upper, Lower, the week ----
  await day(page, 'upper');
  eq('C1: Upper at Minto', await names(page), ['Incline Bench Press', 'Chest Press Machine', 'Lat Pulldown', 'Seated Row: AP 2500', 'Seated Shoulder Press XL2-700', 'Lat Raises', 'Rear Delt Reverse Fly', 'Cable Bicep Curl', 'Cable Tricep Pushdown']);
  await day(page, 'lower');
  eq('C1: Lower at Minto', await names(page), ['Hack Squat', 'Leg Extension', 'Seated Leg Curl', 'Hip Abductor', 'Hip Adductor', 'Calf Extension']);
  await sect(page, 'Quads').locator('.mhead').click(); await page.click('.exhead:has(.exname:text-is("Leg Extension"))');
  const foot = await page.textContent('.ex.open');
  ok('C2: Delete, Move and Add are hidden on Lower, Edit stays', !foot.includes('Delete exercise') && !foot.includes('Move up') && !(await page.$('.addbtn')) && foot.includes('Edit name'));
  await page.click('.setrow.active .logbtn, .setrow.active button:has-text("Log")'); await settle(page);
  const s2 = await store(page), today = await page.evaluate(() => state.date);
  ok('C3: a Lower workout is its own session on the same exercise', s2.sessions[today + '_lower'].day === 'lower' && !!s2.sessions[today + '_lower'].log.lg_legext && !s2.sessions[today + '_legs']);
  ok('C3: History names it Lower', (await history(page)).some(x => x.startsWith('Lower')));
  await day(page, 'fullbody');
  ok('C4: Full Body stays a flat list, 10 cards at Minto with Lat Raises', (await heads(page)).length === 0 && (await shown(page)).length === 10 && (await shown(page)).includes('Lat Raises'), (await shown(page)).join(' | '));
  await open(page, 'montpetit'); await day(page, 'upper');
  ok('C5: Upper at Montpetit has 9 cards, the phone\'s own shoulder press and the cable raise', (await names(page)).length === 9 && (await names(page)).includes(EDIT.name) && (await names(page)).includes('Cable Lateral Raise'), (await names(page)).join(' | '));
  await day(page, 'pull');
  await sect(page, 'Rows').locator('.mhead').click(); await sect(page, 'Rows').locator('.exhead').click();
  eq('C6: the row card at Montpetit offers four machines', await page.$$eval('#msel option', o => o.map(x => x.value)), ['c_mv18thxb', 'c_mwmgqk1l', 'c_mwvgcqxr', 'c_mwvgj73c']);
  eq('C7: the week, Monday first', await page.evaluate(() => ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16', '2027-01-17'].map(scheduledDay)), ['push', 'pull', 'legs', 'rest', 'push', 'pull', 'legs']);

  // ---- D: deleting a machine hands on every list place it held ----
  await open(page, 'minto'); await day(page, 'pull');
  await sect(page, 'Rows').locator('.mhead').click(); await page.click('.exhead:has(.exname:text-is("Seated Row: AP 2500"))');
  await page.click('.ex.open .del'); await page.click('.ex.open .del'); await settle(page);
  const s3 = await store(page);
  ok('D1: its Upper and Full Body places pass to the next machine', !s3.custom.c_mw02qgc9 && s3.custom.c_mu21v74p.ub === 40 && s3.custom.c_mu21v74p.fb === 60 && s3.custom.c_mu21v74p.lb == null);
  await page.context().close();

  // ---- E: a bad list refuses the whole file ----
  const p2 = await newPhone(start, 7);
  for (const [what, edit, msg] of [
    ['an unknown exercise in Upper', f => f.upper.push('nope'), 'Upper list names nope'],
    ['a repeat in Lower', f => f.lower.push('lg_calf'), 'Lower list has lg_calf twice'],
    ['two machines of one group in Upper', f => f.upper.push('c_mu21v74p'), 'Upper list has two machines of the same group'],
    ['a list that is not a list', f => { f.lower = 'lg_calf'; }, 'Lower list is not a list']]) {
    const f = clone(v8); edit(f); setProg(f); await open(p2, 'minto');
    const banner = await p2.isVisible('#programBanner'); await p2.click('#nav button[data-tab="plan"]');
    ok('E1: refuses ' + what, !banner && (await p2.textContent('#programSection')).includes(msg) && JSON.stringify(await store(p2)) === JSON.stringify(start));
  }

  // ---- F: going back. Version 7's values plus the phone edits, sent as a higher version ----
  setProg(v8); await open(p2, 'minto'); await apply(p2);
  const back = clone(v7); back.version = 9; back.upper = []; back.lower = [];
  Object.assign(back.exercises.find(e => e.id === 'p_shoulder'), EDIT);
  back.exercises.find(e => e.id === 'p_chestpress').warmup = 0;
  ['c_mwvgcqxr', 'c_mwvgj73c'].forEach(id => back.exercises.push({ id, muscle: 'Back' }));
  setProg(back); await open(p2, 'minto'); await apply(p2);
  const undone = await store(p2);
  const strip = c => { const o = {}; Object.keys(c).sort().forEach(id => { const d = clone(c[id]); delete d.updatedAt; delete d.order; if (!d.warmup) delete d.warmup; if (id === 'c_mx3qbcg8') delete d.muscle; o[id] = Object.fromEntries(Object.entries(d).sort()); }); return o; };
  eq('F1: the undo file brings back the version 7 program with the phone edits', strip(undone.custom), strip(start.custom));
  ok('F1: and still leaves all history alone', rest(undone) === rest(start));

  ok('no page errors', errs.length === 0, errs.join(' | '));
  await browser.close(); killSrv();
  const f = results.filter(x => !x).length;
  console.log(`\n${f} failed of ${results.length}`);
  process.exit(f ? 1 : 0);
})().catch(e => { console.log('CRASH', e); killSrv(); process.exit(1); });
