// Finish workout button and the Hub link (2.10.0). Uses only the FAKE backup and the real Worker code with a stand-in store.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const BACKUP = path.join(__dirname, 'fake-test-data.json');
const results = [];
const ok = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, extra]); if (!cond) console.log('FAILNOW', name, extra); };
const PORT = 20000 + Math.floor(Math.random() * 20000), URL_ = `http://localhost:${PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', process.env.SITE || '.'], { stdio: 'ignore' });
  const worker = (await import(path.join(__dirname, '..', 'worker', 'index.js'))).default;
  const kv = new Map(), WKEY = 'writekey-0123456789abcdef';
  const env = { WRITE_KEY: WKEY, READ_KEY: 'readkey-0123456789abcdefg', ALLOWED_ORIGIN: 'http://localhost:' + PORT,
    LOGBOOK: { async get(k, t) { const v = kv.get(k); return v === undefined ? null : t === 'json' ? JSON.parse(v) : v; }, async put(k, v) { kv.set(k, v); } } };
  let down = false, delay = 0;
  const wsrv = http.createServer(async (req, res) => {
    const c = []; for await (const x of req) c.push(x);
    if (down) { req.socket.destroy(); return; }
    if (delay) await sleep(delay);
    const r = await worker.fetch(new Request('http://localhost:' + wsrv.address().port + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(c) }), env);
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; }); res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise(r => wsrv.listen(0, r));
  const CODE = 'http://localhost:' + wsrv.address().port + '#' + WKEY;
  const latest = () => kv.has('latest') ? JSON.parse(kv.get('latest')).data : null;
  await sleep(700);

  const browser = await chromium.launch(), errs = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage(); page.setDefaultTimeout(8000); page.on('pageerror', e => errs.push(e.message));
  const settle = () => page.waitForFunction(() => document.getElementById('sync').textContent === 'All saved', null, { timeout: 15000 });
  const pick = () => page.click('#gymPick button[data-gym="minto"]');
  const tab = t => page.click(`#nav button[data-tab="${t}"]`);
  const fin = () => page.textContent('#finish');
  const seen = (re, ms = 9000) => page.waitForFunction(s => new RegExp(s).test(document.getElementById('finish').textContent), re.source, { timeout: ms }).then(() => true, () => false);
  const setN = async (w, r) => {
    await page.fill('.ex.open .setrow.active input[aria-label="Weight in pounds"]', String(w));
    await page.fill('.ex.open .setrow.active input[aria-label="Repetitions"]', String(r));
    const eight = page.locator('.ex.open .setrow.active .rpegrid button:text-is("8")');
    if (await eight.count()) await eight.click(); // warm-up sets have no intensity
    await page.click('.ex.open .setrow.active .logbtn');
  };
  const openNext = () => page.evaluate(() => { state.open = nextUndone(null) || visibleFor(state.day).find(x => !isExDone(x)).id; render(); });
  const count = k => Object.values(latest().sessions[k].log).flat().filter(Boolean).length;
  const myKey = () => page.evaluate(() => sessionId(state.date, state.day));

  await page.goto(URL_); await pick(); await settle();
  await tab('plan'); await page.setInputFiles('#restoreFile', BACKUP); await page.waitForSelector('#restoreYes');
  await Promise.all([page.waitForNavigation(), page.click('#restoreYes')]); await pick(); await settle();
  await page.click('#daySeg button[data-day="push"]');
  ok('no button before anything is logged', !(await page.isVisible('#finish')));

  await page.click('.exhead:has(.exname:text-is("Chest Press Machine"))');
  await setN(100, 8); await settle();
  ok('the button appears after the first set', (await page.textContent('#finishBtn')) === 'Finish workout');
  await page.click('#finishBtn');
  ok('with the copy off it says so, and that the sets are safe', await seen(/saved on this phone.*copy to Claude is off/));
  await page.click('#finish button'); ok('and leads to Plan', await page.isVisible('#syncCodeIn'));
  await page.fill('#syncCodeIn', CODE); await page.click('#syncSave');
  await page.waitForFunction(() => localStorage.getItem('pplx2:syncLast')); await tab('today');

  // the real thing: log a set and press straight away, before the usual 4 second wait
  await setN(105, 7);
  ok('logging more brings the button back', await page.isVisible('#finishBtn'));
  const t0 = Date.now(); await page.click('#finishBtn');
  ok('it says the workout was sent', await seen(/finished and sent to your hub. 2 sets/), (Date.now() - t0) + ' ms');
  const key = await myKey(), s = latest().sessions[key];
  ok('the server has the very last set', s && s.log.p_chestpress.filter(Boolean).length === 2 && s.log.p_chestpress[1].weight === 105);
  ok('the workout keeps its old shape, nothing added', Object.keys(s).sort().join() === 'date,day,gym,log,names,updatedAt');
  ok('the rest timer stops', !(await page.isVisible('#restBar')));
  await page.reload(); await pick(); await settle(); await page.click('#daySeg button[data-day="push"]');
  ok('still shows as finished after reopening', await seen(/sent to your hub/));
  await page.click('#daySeg button[data-day="pull"]');
  ok('another day has its own button, hidden while empty', !(await page.isVisible('#finish')));
  await page.click('#daySeg button[data-day="push"]');

  // a slow older copy on its way must not count as the finished one
  await openNext();
  delay = 1500; await page.evaluate(() => { syncPush(true); }); await setN(110, 6); await page.click('#finishBtn');
  ok('waits for its own copy, not an older one', await seen(/sent to your hub. 3 sets/, 12000) && count(key) === 3);
  delay = 0;

  // no server: saved, honest, then goes by itself
  down = true; await setN(95, 10); await page.click('#finishBtn');
  ok('with no connection it says not yet, sets are safe', await seen(/saved on this phone.*not reached your hub yet/) && (await page.textContent('#sync')) === 'All saved');
  down = false; await page.evaluate(() => window.dispatchEvent(new Event('online')));
  ok('and goes by itself once the signal is back, no press needed', await seen(/sent to your hub. 4 sets/) && count(key) === 4);

  // the hub link
  await tab('plan'); await page.click('#hubLink'); await page.waitForSelector('#hubLinkUrl');
  const link = await page.inputValue('#hubLinkUrl');
  const r = await (await fetch(link, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_workouts', arguments: {} } }) })).json();
  const row = JSON.parse(r.result.content[0].text).ses.find(x => x[0] + '_' + x[1] === key);
  ok('the hub link shows the finished workout with its volume', row && row[4] === 4 && row[3] === 100 * 8 + 105 * 7 + 110 * 6 + 95 * 10, JSON.stringify(row));
  ok('the link does not hold the phone key', !link.includes(WKEY));
  ok('the page is no wider than the phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.SHOTS) { await tab('today'); await page.locator('#finish').scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.SHOTS + '/sent.png' }); await page.click('#daySeg button[data-day="pull"]'); await page.locator('.exhead').first().click(); await setN(60, 10); await page.click('#restSkip'); await page.locator('#finish').scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.SHOTS + '/open.png' }); }
  ok('no page errors', !errs.length, errs.join(' | '));

  await browser.close(); srv.kill(); wsrv.close(); wsrv.closeAllConnections();
  console.log(results.map(x => x.join('  ')).join('\n'));
  console.log(results.filter(x => x[0] === 'FAIL').length + ' failed of ' + results.length);
  process.exit(results.some(x => x[0] === 'FAIL') ? 1 : 0);
})().catch(e => { console.log('CRASH', e.stack); process.exit(2); });
