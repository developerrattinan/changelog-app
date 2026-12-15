// Plugin scan results: validation, comparison between runs, storage.
import fs from 'node:fs/promises';
import path from 'node:path';
import { databaseUrl } from './_lib.js';

const TABLES = {
  plugins: ['plugin','category','status','th_installed','en_installed','th_version','en_version','detected_by','note'],
  page_matrix: ['group','item','site','page_type','loaded'],
  schema: ['page_type','th_schema','en_schema','th_url','en_url'],
  issues: ['rank','priority','area','issue','action'],
};
const MAX_ROWS = 2000;
const MAX_LEN = 2000;

/** Clean one uploaded scan. Returns null if unusable. */
export function normalizeScan(o){
  if (!o || typeof o !== 'object') return null;
  const at = String(o.scanned_at ?? '');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(at) || Number.isNaN(Date.parse(at))) return null;
  const ver = v => /^\d[\d.]{0,19}$/.test(String(v ?? '')) ? String(v) : ''; // '' = not found by the scan
  const r = { scanned_at: at, wordpress: { th: ver(o.wordpress?.th), en: ver(o.wordpress?.en) } };
  for (const [name, cols] of Object.entries(TABLES)){
    const rows = o[name];
    if (!Array.isArray(rows) || rows.length > MAX_ROWS) return null;
    r[name] = rows.map(x => Object.fromEntries(cols.map(c => [c, String(x?.[c] ?? '').slice(0, MAX_LEN)])));
  }
  return r.plugins.some(p => p.plugin) ? r : null;
}

/** What changed from prev to cur. Notes are ignored, and so are pages that could not be loaded in either run. */
export function diffScans(prev, cur){
  if (!prev || !cur) return [];
  const out = [];
  const index = (rows, key) => new Map(rows.map(r => [key(r), r]));

  for (const [site, k] of [['TH','th'],['EN','en']]){
    const a = prev.wordpress?.[k], b = cur.wordpress?.[k];
    if (a && b && a !== b) out.push({ kind: 'version', name: 'WordPress', site, from: a, to: b });
  }

  const before = index(prev.plugins, r => r.plugin), now = index(cur.plugins, r => r.plugin);
  for (const [name, b] of now){
    const a = before.get(name);
    if (!a){ out.push({ kind: 'added', name, to: b.status }); continue; }
    for (const [site, col] of [['TH','th_version'],['EN','en_version']])
      if (a[col] !== b[col]) out.push({ kind: 'version', name, site, from: a[col], to: b[col] });
    if (a.status !== b.status) out.push({ kind: 'status', name, from: a.status, to: b.status });
  }
  for (const [name, a] of before) if (!now.has(name)) out.push({ kind: 'removed', name, from: a.status });

  const mk = r => [r.group, r.item, r.site, r.page_type].join('|');
  const cells = index(prev.page_matrix, mk);
  for (const b of cur.page_matrix){
    const a = cells.get(mk(b));
    if (a && a.loaded !== '' && b.loaded !== '' && a.loaded !== b.loaded)
      out.push({ kind: 'page', name: b.item, site: b.site, page: b.page_type, from: a.loaded, to: b.loaded });
  }
  const pages = index(prev.schema, r => r.page_type);
  for (const b of cur.schema){
    const a = pages.get(b.page_type);
    if (!a) continue;
    for (const [site, col] of [['TH','th_schema'],['EN','en_schema']])
      if (a[col] !== b[col] && !(a[col] + b[col]).includes('fetch failed'))
        out.push({ kind: 'schema', name: b.page_type, site, from: a[col], to: b[col] });
  }
  return out;
}

/* ---------------- Storage: Neon Postgres, or a local JSON file for development ---------------- */
let neonStore;
async function neonScans(){
  if (neonStore) return neonStore;
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(databaseUrl());
  await sql`CREATE TABLE IF NOT EXISTS plugin_scans (
    scanned_at text PRIMARY KEY, data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`;
  neonStore = {
    dates: async () => (await sql`SELECT scanned_at FROM plugin_scans ORDER BY scanned_at DESC`).map(r => r.scanned_at),
    get: async at => (await sql`SELECT data FROM plugin_scans WHERE scanned_at = ${at}`)[0]?.data ?? null,
    save: scan => sql`INSERT INTO plugin_scans (scanned_at, data) VALUES (${scan.scanned_at}, ${JSON.stringify(scan)}::jsonb)
      ON CONFLICT (scanned_at) DO UPDATE SET data = EXCLUDED.data`,
  };
  return neonStore;
}

function fileScans(){
  const file = path.join(process.cwd(), '.dev-scans.json');
  const read = async () => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return {}; } };
  return {
    dates: async () => Object.keys(await read()).sort().reverse(),
    get: async at => (await read())[at] ?? null,
    save: async scan => { const all = await read(); all[scan.scanned_at] = scan; await fs.writeFile(file, JSON.stringify(all)); },
  };
}

export async function scanStore(){
  if (databaseUrl()) return neonScans();
  if (process.env.VERCEL) throw new Error('No Postgres connection string found (DATABASE_URL). Connect Neon to this project in Vercel → Storage, then Redeploy.');
  return fileScans();
}
