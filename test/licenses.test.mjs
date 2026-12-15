import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const TOKEN = 't'.repeat(40);
Object.assign(process.env, { APP_PASSWORD: 'test-password', SESSION_SECRET: 'test-secret', SCAN_TOKEN: TOKEN });
for (const k of Object.keys(process.env)) if (/_URL$/.test(k) && /^postgres/.test(process.env[k])) delete process.env[k];
delete process.env.VERCEL;
const home = process.cwd();
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'licenses-'));
const { bangkokToday, normalizeLicense, withDays } = await import('../api/_licenses.js');
const { sessionCookie } = await import('../api/_lib.js');
const handler = (await import('../api/licenses.js')).default;
before(() => process.chdir(dir));
after(async () => { process.chdir(home); await fs.rm(dir, { recursive: true, force: true }); });

async function call(method, { body, headers = {}, query = {} } = {}){
  const res = { setHeader(){}, status(c){ this.code = c; return this; }, json(o){ this.body = o; return this; } };
  await handler({ method, headers, query, body }, res);
  return res;
}
const cookie = { cookie: sessionCookie().split(';')[0] };
const bearer = { authorization: 'Bearer ' + TOKEN };
const license = { name: 'WP Rocket', expires: '2027-01-10' };

test('the reminder token reads only; everything else needs the team login', async () => {
  for (const m of ['GET','POST','DELETE']) assert.equal((await call(m, { body: { license }, query: { id: 'x' } })).code, 401);
  assert.equal((await call('GET', { headers: bearer })).code, 200);
  for (const m of ['POST','DELETE']) assert.equal((await call(m, { headers: bearer, body: { license }, query: { id: 'x' } })).code, 401);
});
test('starters appear once, can be edited and stay deleted', async () => {
  const names = async () => (await call('GET', { headers: cookie })).body.licenses.map(l => l.name);
  assert.equal((await names()).length, 4);
  const first = (await call('GET', { headers: cookie })).body.licenses.find(l => l.name === 'WP Rocket');
  assert.equal((await call('POST', { headers: cookie, body: { license: { ...first, expires: '2027-01-10' } } })).code, 200);
  assert.equal((await names()).length, 4);
  for (const l of (await call('GET', { headers: cookie })).body.licenses) await call('DELETE', { headers: cookie, query: { id: l.id } });
  assert.deepEqual(await names(), []);
});
test('bad input is refused', async () => {
  for (const bad of [{ name: '' }, { expires: '2027-02-30' }, { expires: 'soon' }, { url: 'javascript:alert(1)' }])
    assert.equal((await call('POST', { headers: cookie, body: { license: { ...license, ...bad } } })).code, 400);
  assert.equal((await call('POST', { headers: cookie, body: {} })).code, 400);
});
test('days left follow the Bangkok date, soonest first', () => {
  assert.equal(bangkokToday(new Date('2026-12-15T18:00:00Z')), '2026-12-16');
  const l = (name, expires) => normalizeLicense({ name, expires });
  const rows = withDays([l('never', 'never'), l('blank', ''), l('later', '2027-01-15'), l('past', '2026-12-14'), l('today', '2026-12-16')], '2026-12-16');
  assert.deepEqual(rows.map(r => [r.name, r.days]), [['past', -2], ['today', 0], ['later', 30], ['blank', null], ['never', null]]);
});
