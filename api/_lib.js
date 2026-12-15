// Shared helpers for the API functions. Files starting with "_" are not exposed as endpoints on Vercel.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const COLS = ['id','date','site','type','topic','details','plugin','version_from','version_to','urls','owner','status'];
const SITES = ['TH','EN','TH+EN'];
const TYPES = ['Plugin update','Core/Theme update','Content edit','SEO','Design/CSS','Bug fix','Security','Other'];
const STATUSES = ['Done','Pending','Rolled back'];
const MAX_LEN = { details: 5000, urls: 3000 };

/** Clean and validate one entry coming from the browser. Returns null if unusable. */
export function normalize(o){
  if (!o || typeof o !== 'object') return null;
  const r = {};
  for (const c of COLS) r[c] = String(o[c] ?? '').trim().slice(0, MAX_LEN[c] || 300);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !r.topic) return null;
  if (!r.id || !/^[\w-]{1,64}$/.test(r.id)) r.id = Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
  if (!SITES.includes(r.site)) r.site = 'TH';
  if (!TYPES.includes(r.type)) r.type = 'Other';
  if (!STATUSES.includes(r.status)) r.status = 'Done';
  r.urls = r.urls.split(/\s+/).filter(Boolean).join('\n');
  return r;
}

/* ---------------- Auth: shared password + signed cookie ---------------- */
const COOKIE = 'cl_session';
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days
const secret = () => process.env.SESSION_SECRET || process.env.APP_PASSWORD || '';
const sign = v => crypto.createHmac('sha256', secret()).update(v).digest('base64url');
export const sameText = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

export function checkPassword(pw){
  const real = process.env.APP_PASSWORD;
  return !!real && typeof pw === 'string' && sameText(pw, real);
}
export function sessionCookie(){
  const exp = String(Math.floor(Date.now() / 1000) + MAX_AGE);
  const secure = process.env.VERCEL ? '; Secure' : '';
  return `${COOKIE}=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
export function isAuthed(req){
  if (!process.env.APP_PASSWORD) return false;
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  return sameText(sig, sign(exp));
}

/* ---------------- Storage: Neon Postgres, or a local JSON file for development ---------------- */
/** Find the Postgres connection string, whatever prefix the Vercel ↔ Neon integration used
 *  (DATABASE_URL, POSTGRES_URL, STORAGE_URL, STORAGE_DATABASE_URL, …). Pooled URLs are preferred. */
export function databaseUrl(){
  const env = process.env;
  for (const k of ['DATABASE_URL', 'POSTGRES_URL']) if (env[k]) return env[k];
  const keys = Object.keys(env).filter(k => /_URL$/.test(k) && /^postgres(ql)?:\/\//.test(env[k] || ''));
  const pooled = keys.filter(k => !/UNPOOLED|NON_POOLING|NO_SSL/.test(k));
  const pick = (pooled.length ? pooled : keys).sort((a, b) => a.length - b.length)[0];
  return pick ? env[pick] : '';
}

let neonStore;
async function neonDb(){
  if (neonStore) return neonStore;
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(databaseUrl());
  await sql`CREATE TABLE IF NOT EXISTS entries (
    id text PRIMARY KEY, date text NOT NULL, site text NOT NULL, type text NOT NULL,
    topic text NOT NULL, details text NOT NULL DEFAULT '', plugin text NOT NULL DEFAULT '',
    version_from text NOT NULL DEFAULT '', version_to text NOT NULL DEFAULT '', urls text NOT NULL DEFAULT '',
    owner text NOT NULL DEFAULT '', status text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`;
  const upsert = r => sql`
    INSERT INTO entries (id,date,site,type,topic,details,plugin,version_from,version_to,urls,owner,status)
    VALUES (${r.id},${r.date},${r.site},${r.type},${r.topic},${r.details},${r.plugin},${r.version_from},${r.version_to},${r.urls},${r.owner},${r.status})
    ON CONFLICT (id) DO UPDATE SET date=EXCLUDED.date, site=EXCLUDED.site, type=EXCLUDED.type, topic=EXCLUDED.topic,
      details=EXCLUDED.details, plugin=EXCLUDED.plugin, version_from=EXCLUDED.version_from, version_to=EXCLUDED.version_to,
      urls=EXCLUDED.urls, owner=EXCLUDED.owner, status=EXCLUDED.status, updated_at=now()`;
  neonStore = {
    list: () => sql`SELECT id,date,site,type,topic,details,plugin,version_from,version_to,urls,owner,status FROM entries ORDER BY date, created_at`,
    upsertMany: rows => rows.length ? sql.transaction(rows.map(upsert)) : null,
    remove: id => sql`DELETE FROM entries WHERE id = ${id}`,
  };
  return neonStore;
}

function fileDb(){
  const file = path.join(process.cwd(), '.dev-data.json');
  const read = async () => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return []; } };
  const write = rows => fs.writeFile(file, JSON.stringify(rows, null, 2));
  return {
    list: async () => (await read()).sort((a, b) => a.date.localeCompare(b.date)),
    upsertMany: async rows => { const all = await read(); for (const r of rows){ const i = all.findIndex(x => x.id === r.id); if (i >= 0) all[i] = r; else all.push(r); } await write(all); },
    remove: async id => write((await read()).filter(x => x.id !== id)),
  };
}

export async function db(){
  if (databaseUrl()) return neonDb();
  if (process.env.VERCEL) throw new Error('No Postgres connection string found (DATABASE_URL). Connect Neon to this project in Vercel → Storage, then Redeploy.');
  return fileDb();
}

/** Wrap a handler: JSON errors, no caching. */
export const handle = fn => async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { await fn(req, res); }
  catch (e){ console.error(e); res.status(500).json({ error: e.message || 'Server error' }); }
};
