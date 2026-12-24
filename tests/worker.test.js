// Tests the sync Worker with an in-memory stand-in for Cloudflare KV. Uses only the FAKE test data.
// Run: node tests/worker.test.js   (Node 22 or newer)
const fs = require('fs'), path = require('path');
const fake = JSON.parse(fs.readFileSync(path.join(__dirname, 'fake-test-data.json')));
const results = [];
const ok = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, extra]); };

class FakeKV {
  constructor() { this.m = new Map(); this.puts = 0; }
  async get(k, type) { const v = this.m.get(k); if (v === undefined) return null; return type === 'json' ? JSON.parse(v) : v; }
  async put(k, v) { this.puts++; this.m.set(k, v); }
}

(async () => {
  const mod = await import(path.join(__dirname, '..', 'worker', 'index.js'));
  const worker = mod.default;
  const env = { LOGBOOK: new FakeKV(), WRITE_KEY: 'w-secret-123', READ_KEY: 'r-secret-456' };
  const call = (method, p, { key, body, raw } = {}) => worker.fetch(new Request('https://w.example' + p, {
    method, headers: Object.assign({ 'Content-Type': 'application/json' }, key ? { Authorization: 'Bearer ' + key } : {}),
    body: raw !== undefined ? raw : (body ? JSON.stringify(body) : undefined)
  }), env);
  const payload = (data) => ({ app: 'pplx2-logbook', format: 1, sentAt: new Date().toISOString(), appVersion: '2.5.0', data });
  const good = payload(fake.data);
  const nSessions = Object.keys(fake.data.sessions).length;

  let r = await call('OPTIONS', '/sync');
  ok('preflight answers 204 with the GitHub Pages origin', r.status === 204 && r.headers.get('Access-Control-Allow-Origin') === 'https://angelo-barone.github.io' && /Authorization/.test(r.headers.get('Access-Control-Allow-Headers')));

  r = await call('POST', '/sync', { body: good });
  ok('send with no key is refused', r.status === 401);
  r = await call('POST', '/sync', { key: 'wrong', body: good });
  ok('send with wrong key is refused', r.status === 401);
  r = await call('POST', '/sync', { key: 'r-secret-456', body: good });
  ok('the read key cannot send', r.status === 401);
  ok('nothing stored after refused sends', env.LOGBOOK.puts === 0);

  r = await call('POST', '/sync', { key: 'w-secret-123', raw: '{not json' });
  ok('broken JSON is refused', r.status === 400);
  r = await call('POST', '/sync', { key: 'w-secret-123', body: { app: 'other', data: fake.data } });
  ok('wrong app is refused', r.status === 400);
  r = await call('POST', '/sync', { key: 'w-secret-123', body: { app: 'pplx2-logbook', data: { custom: {}, progress: {}, notes: {} } } });
  ok('missing collections are refused', r.status === 400);
  r = await call('POST', '/sync', { key: 'w-secret-123', raw: 'x'.repeat(4 * 1024 * 1024 + 5) });
  ok('oversize body is refused', r.status === 413);

  r = await call('POST', '/sync', { key: 'w-secret-123', body: good });
  let j = await r.json();
  ok('good send accepted', r.status === 200 && j.ok && j.summary.sessions === nSessions, JSON.stringify(j.summary));
  ok('good send answers with the origin header', r.headers.get('Access-Control-Allow-Origin') === 'https://angelo-barone.github.io');

  r = await call('GET', '/data');
  ok('read with no key is refused', r.status === 401);
  r = await call('GET', '/data', { key: 'w-secret-123' });
  ok('the send key cannot read', r.status === 401);
  r = await call('GET', '/data', { key: 'r-secret-456' });
  j = await r.json();
  ok('read returns exactly what was sent', r.status === 200 && JSON.stringify(j.data) === JSON.stringify(fake.data));
  r = await call('GET', '/status', { key: 'r-secret-456' });
  j = await r.json();
  ok('status has counts and no data', r.status === 200 && j.summary.sessions === nSessions && !('data' in j) && j.summary.lastSession > j.summary.firstSession, JSON.stringify(j.summary));

  // a wipe must not destroy the copy Claude can read
  const empty = JSON.parse(JSON.stringify(fake.data)); empty.sessions = {};
  r = await call('POST', '/sync', { key: 'w-secret-123', body: payload(empty) });
  j = await r.json();
  ok('send with fewer workouts is accepted and flagged', r.status === 200 && j.keptPrevious === true);
  r = await call('GET', '/data?copy=previous', { key: 'r-secret-456' });
  j = await r.json();
  ok('the bigger copy is kept as previous', r.status === 200 && Object.keys(j.data.sessions).length === nSessions);
  r = await call('GET', '/data', { key: 'r-secret-456' });
  j = await r.json();
  ok('latest is the new (smaller) copy', Object.keys(j.data.sessions).length === 0);

  r = await call('GET', '/nope', { key: 'r-secret-456' });
  ok('unknown path is 404', r.status === 404);
  const env2 = { LOGBOOK: new FakeKV(), WRITE_KEY: 'a', READ_KEY: 'b' };
  r = await worker.fetch(new Request('https://w.example/data', { headers: { Authorization: 'Bearer b' } }), env2);
  ok('read before anything was sent is 404', r.status === 404);
  const env3 = { LOGBOOK: new FakeKV() };
  r = await worker.fetch(new Request('https://w.example/sync', { method: 'POST', headers: { Authorization: 'Bearer ' }, body: JSON.stringify(good) }), env3);
  ok('with no keys configured nothing is accepted', r.status === 401);

  // keys made by /setup, no secrets typed anywhere
  const env4 = { LOGBOOK: new FakeKV() };
  const w4 = (method, p, key, body) => worker.fetch(new Request('https://logbook-sync.example.workers.dev' + p, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, key ? { Authorization: 'Bearer ' + key } : {}), body: body ? JSON.stringify(body) : undefined }), env4);
  r = await w4('POST', '/sync', '', good);
  ok('setup: before setup nothing is accepted', r.status === 401);
  r = await w4('GET', '/setup');
  j = await r.json();
  const wk = (j.syncCode || '').split('#')[1] || '';
  ok('setup: first visit makes a sync code and a read key', r.status === 200 && j.syncCode.startsWith('https://logbook-sync.example.workers.dev#') && /^[A-Za-z0-9_-]{40,}$/.test(wk) && /^[A-Za-z0-9_-]{40,}$/.test(j.readKey) && wk !== j.readKey, j.syncCode);
  r = await w4('GET', '/setup');
  ok('setup: second visit is closed and shows no keys', r.status === 410 && !JSON.stringify(await r.json()).includes(wk));
  r = await w4('POST', '/sync', wk, good);
  ok('setup: the new write key sends', r.status === 200);
  r = await w4('GET', '/data', wk);
  ok('setup: the write key cannot read', r.status === 401);
  const readKey = j.readKey;
  r = await w4('GET', '/status', j.readKey);
  const st = await r.json();
  ok('setup: the new read key reads', r.status === 200 && st.summary.sessions === nSessions);
  r = await w4('POST', '/sync', j.readKey, good);
  ok('setup: the read key cannot send', r.status === 401);
  r = await worker.fetch(new Request('https://w.example/setup'), env);
  ok('setup: closed when keys are set as secrets', r.status === 410);

  // the Hub's private connector (2.10.0)
  const w5 = (method, url, key, body) => worker.fetch(new Request(url, { method, headers: Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, key ? { Authorization: 'Bearer ' + key } : {}), body: body ? JSON.stringify(body) : undefined }), env4);
  const B = 'https://logbook-sync.example.workers.dev';
  r = await w5('POST', B + '/hublink', readKey);
  ok('hub: the read key cannot ask for the hub link', r.status === 401);
  r = await w5('POST', B + '/mcp/', '', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  ok('hub: before a link exists the address is 404, also with an empty key', r.status === 404);
  r = await w5('POST', B + '/hublink', wk); const link = (await r.json()).url;
  const link2 = (await (await w5('POST', B + '/hublink', wk)).json()).url;
  ok('hub: the phone gets a private link, the same one each time', /\/mcp\/[A-Za-z0-9_-]{40,}$/.test(link) && link === link2 && !link.includes(wk) && !link.includes(readKey));
  r = await w5('POST', link + 'x', '', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  ok('hub: a wrong link is 404', r.status === 404);
  r = await w5('POST', link, '', { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  j = await r.json();
  ok('hub: initialize answers with the asked version', r.status === 200 && j.id === 0 && j.result.protocolVersion === '2025-06-18' && !!j.result.capabilities.tools);
  r = await w5('POST', link, '', { jsonrpc: '2.0', method: 'notifications/initialized' });
  ok('hub: a notification is accepted with no body', r.status === 202 && (await r.text()) === '');
  j = await (await w5('POST', link, '', { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  ok('hub: two tools, both read only', j.result.tools.map(t => t.name).join() === 'get_workouts,get_program' && j.result.tools.every(t => t.annotations.readOnlyHint === true && !('run' in t) && t.inputSchema.type === 'object'));
  ok('hub: GET is refused politely', (await w5('GET', link)).status === 405);
  ok('hub: broken JSON is an error, not a crash', (await worker.fetch(new Request(link, { method: 'POST', body: '{no' }), env4)).status === 400);
  ok('hub: an unknown tool is an error', !!(await (await w5('POST', link, '', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'delete_all' } })).json()).error);
  const putsBefore = env4.LOGBOOK.puts;
  j = await (await w5('POST', link, '', { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_workouts', arguments: {} } })).json();
  const sum = JSON.parse(j.result.content[0].text);
  ok('hub: the tool returns a summary and writes nothing', sum.v === 1 && sum.ses.length > 0 && !('data' in sum) && env4.LOGBOOK.puts === putsBefore);
  const py = require('child_process').spawnSync(process.platform === 'win32' ? 'python' : 'python3', [path.join(__dirname, '..', 'tools', 'hub_gym.py')], { input: JSON.stringify(await (await w5('GET', B + '/data', readKey)).json()), encoding: 'utf8' });
  ok('hub: same numbers as tools/hub_gym.py', JSON.stringify(JSON.parse(py.stdout)) === JSON.stringify(sum), sum.ses.length + ' workouts, ' + sum.prs.length + ' lifts');

  // the program, as it is on the phone
  const callTool = async name => JSON.parse((await (await w5('POST', link, '', { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name, arguments: {} } })).json()).result.content[0].text);
  const edited = JSON.parse(JSON.stringify(fake.data));
  const ids = Object.keys(edited.custom), one = ids[0], gone = ids[1];
  Object.assign(edited.custom[one], { sets: 9, lo: 4, hi: 7, day: 'pull', order: 1, secret: 'PRIVATE extra field', note: 'PRIVATE note' });
  delete edited.custom[gone];
  edited.custom.c_mine = { name: 'My own machine', day: 'legs', gym: 'minto', sets: 2, lo: 8, hi: 12, order: 9999, grp: 'g_x', gname: 'X', rank: 2, fb: 30, createdAt: '2026-12-01T00:00:00Z' };
  edited.custom.c_bare = { name: 'Bare' };
  edited.notes = { [one]: { text: 'PRIVATE note' } }; edited.body = { '2026-12-01': { weight: 'PRIVATE weight' } }; edited.food = { '2026-12-01': { total: 'PRIVATE food' } };
  await w4('POST', '/sync', wk, payload(edited));
  const before = env4.LOGBOOK.puts, prog = await callTool('get_program'), by = Object.fromEntries(prog.exercises.map(e => [e.id, e]));
  ok('program: every exercise on the phone, none that was deleted', prog.count === Object.keys(edited.custom).length && prog.exercises.length === prog.count && !by[gone], prog.count + ' exercises');
  ok('program: his edits come through', by[one].sets === 9 && by[one].lo === 4 && by[one].hi === 7 && by[one].day === 'pull' && by.c_mine.name === 'My own machine' && by.c_mine.gym === 'minto' && by.c_mine.groupRank === 2 && by.c_mine.fullBody === 30);
  ok('program: in the order of the app', prog.exercises.filter(e => e.day === 'pull')[0].id === one && prog.exercises.filter(e => e.day === 'legs').pop().id === 'c_mine' && prog.exercises[prog.count - 1].id === 'c_bare');
  ok('program: no notes, body weight, food or unknown fields', !/PRIVATE/.test(JSON.stringify(prog)) && Object.keys(prog).join() === 'v,receivedAt,appVersion,count,exercises');
  ok('program: reading writes nothing', env4.LOGBOOK.puts === before);
  r = await w5('POST', link + 'x', '', { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_program', arguments: {} } });
  ok('program: a wrong link is 404', r.status === 404);
  r = await w5('POST', B + '/mcp/', '', { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_program', arguments: {} } });
  ok('program: no key is 404', r.status === 404);

  console.log(results.map(x => x.join('  ')).join('\n'));
  console.log(results.filter(x => x[0] === 'FAIL').length + ' failed of ' + results.length);
  process.exit(results.some(x => x[0] === 'FAIL') ? 1 : 0);
})();
