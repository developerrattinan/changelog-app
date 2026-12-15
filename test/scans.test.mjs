import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const TOKEN = 't'.repeat(40);
process.env.APP_PASSWORD = 'test-password';
process.env.SESSION_SECRET = 'test-secret';
process.env.SCAN_TOKEN = TOKEN;
for (const k of Object.keys(process.env)) if (/_URL$/.test(k) && /^postgres/.test(process.env[k])) delete process.env[k];
delete process.env.VERCEL;

const home = process.cwd();
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'scans-'));
const { diffScans, normalizeScan } = await import('../api/_scans.js');
const { sessionCookie } = await import('../api/_lib.js');
const handler = (await import('../api/scans.js')).default;
before(() => process.chdir(dir));
after(async () => { process.chdir(home); await fs.rm(dir, { recursive: true, force: true }); });

const plugin = (name, o = {}) => ({ plugin: name, category: 'SEO', status: 'Both - same', th_installed: 'Yes', en_installed: 'Yes', th_version: '1', en_version: '1', detected_by: 'REST', note: '', ...o });
const scan = (at, o = {}) => ({ scanned_at: at, plugins: [plugin('A')], page_matrix: [], schema: [], issues: [], ...o });

async function call(method, { body, headers = {}, query = {} } = {}){
  const res = { headers: {}, setHeader(k, v){ this.headers[k] = v; }, status(c){ this.code = c; return this; }, json(o){ this.body = o; return this; } };
  await handler({ method, headers, query, body }, res);
  return res;
}
const bearer = { authorization: 'Bearer ' + TOKEN };
const cookie = { cookie: sessionCookie().split(';')[0] };

test('reading needs the team login; the scan token cannot read', async () => {
  assert.equal((await call('GET')).code, 401);
  assert.equal((await call('GET', { headers: bearer })).code, 401);
});
test('writing needs the scan token; the login cookie cannot write', async () => {
  const body = scan('2026-12-08T09:58:00Z');
  assert.equal((await call('POST', { body })).code, 401);
  assert.equal((await call('POST', { body, headers: cookie })).code, 401);
  assert.equal((await call('POST', { body, headers: { authorization: 'Bearer wrong' } })).code, 401);
});
test('a missing or short SCAN_TOKEN on the server refuses every write', async () => {
  for (const [t, reason] of [['', /missing/], ['short', /too short/]]){
    process.env.SCAN_TOKEN = t;
    const r = await call('POST', { body: scan('2026-12-08T09:58:00Z'), headers: { authorization: 'Bearer ' + t } });
    assert.equal(r.code, 500);
    assert.match(r.body.error, reason);
  }
  process.env.SCAN_TOKEN = TOKEN;
});
test('empty store returns no scan', async () => {
  const r = await call('GET', { headers: cookie });
  assert.equal(r.code, 200);
  assert.deepEqual([r.body.scans, r.body.scan], [[], null]);
});
test('bad payloads are refused', async () => {
  for (const body of [{}, scan('yesterday'), scan('2026-13-45T00:00:00Z'), scan('2026-12-08T09:58:00Z', { plugins: [] })])
    assert.equal((await call('POST', { body, headers: bearer })).code, 400);
});
test('scans are stored, resending replaces, history is selectable', async () => {
  const a = '2026-12-08T09:58:00Z', b = '2026-12-14T01:21:13Z';
  await call('POST', { body: scan(b, { plugins: [plugin('A', { th_version: '2' }), plugin('B')] }), headers: bearer });
  await call('POST', { body: scan(a), headers: bearer });
  assert.equal((await call('POST', { body: scan(a), headers: bearer })).code, 200);
  const latest = (await call('GET', { headers: cookie })).body;
  assert.deepEqual(latest.scans, [b, a]);
  assert.equal(latest.scan.scanned_at, b);
  assert.equal(latest.previous_at, a);
  assert.deepEqual(latest.changes.map(c => c.kind), ['version', 'added']);
  const old = (await call('GET', { headers: cookie, query: { at: a } })).body;
  assert.equal(old.scan.scanned_at, a);
  assert.equal(old.previous_at, null);
  assert.equal((await call('GET', { headers: cookie, query: { at: '2020-01-01T00:00:00Z' } })).code, 404);
});
test('diff ignores note-only edits and pages that failed to load', () => {
  const m = loaded => [{ group: 'plugin', item: 'A', site: 'TH', page_type: 'Home', loaded }];
  const s = th_schema => [{ page_type: 'Home', th_schema, en_schema: 'X' }];
  const prev = scan('a', { page_matrix: m('1'), schema: s('X') });
  assert.deepEqual(diffScans(prev, scan('b', { plugins: [plugin('A', { note: 'new' })], page_matrix: m(''), schema: s('(fetch failed)') })), []);
  assert.deepEqual(diffScans(prev, scan('b', { plugins: [], page_matrix: m('0'), schema: s('Y') })).map(c => c.kind), ['removed', 'page', 'schema']);
  assert.deepEqual(diffScans(null, prev), []);
});
test('WordPress versions are kept and compared; unknown ones are not a change', () => {
  const s = (at, wordpress) => normalizeScan(scan(at, { wordpress }));
  const a = s('2026-12-08T09:58:00Z', { th: '', en: '7.0.7' }), b = s('2026-12-15T09:00:00Z', { th: '7.2', en: '7.2' });
  assert.deepEqual(b.wordpress, { th: '7.2', en: '7.2' });
  assert.deepEqual(diffScans(a, b), [{ kind: 'version', name: 'WordPress', site: 'EN', from: '7.0.7', to: '7.2' }]);
  assert.deepEqual(s('2026-12-08T09:58:00Z', { th: '<b>', en: null }).wordpress, { th: '', en: '' });
  const old = scan('2026-12-01T00:00:00Z'); // stored before this field existed
  assert.deepEqual(normalizeScan(old).wordpress, { th: '', en: '' });
  assert.deepEqual(diffScans(old, b), []);
});
test('normalize keeps known columns only', () => {
  const r = normalizeScan(scan('2026-12-08T09:58:00Z', { plugins: [{ ...plugin('A'), evil: 'x' }] }));
  assert.equal('evil' in r.plugins[0], false);
});
