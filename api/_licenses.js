// License expiry dates entered by the team: validation, days left, storage. License keys are never stored.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { databaseUrl } from './_lib.js';

const SITES = ['TH','EN','TH+EN'];
/** Rows created once, when the list is first used. */
const STARTERS = ['WP Rocket', 'Yoast SEO Premium', 'WPForms Pro', 'Chaty Pro']
  .map(name => ({ id: 'start-' + name.toLowerCase().replace(/\W+/g, '-'), name, site: 'TH+EN', expires: '', url: '', owner: '', note: '' }));

const realDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;

/** Clean one license. expires: 'YYYY-MM-DD', 'never', or '' (not entered yet). Throws a message for the user. */
export function normalizeLicense(o){
  const t = (k, max = 200) => String(o?.[k] ?? '').trim().slice(0, max);
  const r = { id: t('id', 64), name: t('name'), site: t('site'), expires: t('expires'), url: t('url', 500), owner: t('owner'), note: t('note', 1000) };
  if (!r.name) throw new Error('ต้องใส่ชื่อ plugin หรือธีม');
  if (r.expires && r.expires !== 'never' && !realDate(r.expires)) throw new Error('วันหมดอายุไม่ถูกต้อง');
  if (r.url && !/^https?:\/\/\S+$/i.test(r.url)) throw new Error('ลิงก์ต่ออายุต้องขึ้นต้นด้วย https://');
  if (!SITES.includes(r.site)) r.site = 'TH+EN';
  if (!/^[\w-]{1,64}$/.test(r.id)) r.id = crypto.randomUUID();
  return r;
}

export const bangkokToday = (now = new Date()) => new Date(now.getTime() + 7 * 36e5).toISOString().slice(0, 10);

/** Adds days left (null when there is no date) and puts the soonest first. */
export function withDays(rows, today = bangkokToday()){
  const days = e => realDate(e) ? Math.round((Date.parse(e) - Date.parse(today)) / 864e5) : null;
  const order = r => r.days ?? (r.expires === 'never' ? Infinity : 1e9);
  return rows.map(r => ({ ...r, days: days(r.expires) })).sort((a, b) => (order(a) === order(b) ? a.name.localeCompare(b.name) : order(a) - order(b)));
}

let neonStore;
async function neonLicenses(){
  if (neonStore) return neonStore;
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(databaseUrl());
  const [{ found }] = await sql`SELECT to_regclass('plugin_licenses') IS NOT NULL AS found`;
  const save = r => sql`INSERT INTO plugin_licenses (id,name,site,expires,url,owner,note)
    VALUES (${r.id},${r.name},${r.site},${r.expires},${r.url},${r.owner},${r.note})
    ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, site=EXCLUDED.site, expires=EXCLUDED.expires, url=EXCLUDED.url,
      owner=EXCLUDED.owner, note=EXCLUDED.note, updated_at=now()`;
  if (!found){
    await sql`CREATE TABLE IF NOT EXISTS plugin_licenses (id text PRIMARY KEY, name text NOT NULL, site text NOT NULL,
      expires text NOT NULL DEFAULT '', url text NOT NULL DEFAULT '', owner text NOT NULL DEFAULT '', note text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now())`;
    for (const r of STARTERS) await sql`INSERT INTO plugin_licenses (id,name,site) VALUES (${r.id},${r.name},${r.site}) ON CONFLICT (id) DO NOTHING`;
  }
  neonStore = {
    list: () => sql`SELECT id,name,site,expires,url,owner,note FROM plugin_licenses`,
    save, remove: id => sql`DELETE FROM plugin_licenses WHERE id = ${id}`,
  };
  return neonStore;
}

function fileLicenses(){
  const file = path.join(process.cwd(), '.dev-licenses.json');
  const read = async () => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return STARTERS; } };
  const write = rows => fs.writeFile(file, JSON.stringify(rows, null, 2));
  return {
    list: read,
    save: async r => write([...(await read()).filter(x => x.id !== r.id), r]),
    remove: async id => write((await read()).filter(x => x.id !== id)),
  };
}

export async function licenseStore(){
  if (databaseUrl()) return neonLicenses();
  if (process.env.VERCEL) throw new Error('No Postgres connection string found (DATABASE_URL). Connect Neon to this project in Vercel → Storage, then Redeploy.');
  return fileLicenses();
}
