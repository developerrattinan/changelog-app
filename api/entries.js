import { db, handle, isAuthed, normalize } from './_lib.js';

// GET    /api/entries            → all entries
// POST   /api/entries  {entry}   → create or update one entry
// POST   /api/entries  {entries} → import many (create or update by id)
// DELETE /api/entries?id=…       → delete one entry
export default handle(async (req, res) => {
  if (!isAuthed(req)) return res.status(401).json({ error: 'Login required' });
  const store = await db();

  if (req.method === 'GET') return res.status(200).json({ entries: await store.list() });

  if (req.method === 'POST'){
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const raw = Array.isArray(body.entries) ? body.entries : body.entry ? [body.entry] : [];
    if (raw.length > 2000) return res.status(400).json({ error: 'Too many entries in one import (max 2000)' });
    const rows = raw.map(normalize).filter(Boolean);
    if (!rows.length) return res.status(400).json({ error: 'Date (YYYY-MM-DD) and topic are required' });
    await store.upsertMany(rows);
    return res.status(200).json({ saved: rows.length, entries: rows, skipped: raw.length - rows.length });
  }

  if (req.method === 'DELETE'){
    const id = String(req.query.id || '');
    if (!id) return res.status(400).json({ error: 'Missing id' });
    await store.remove(id);
    return res.status(200).json({ deleted: id });
  }

  res.setHeader('Allow', 'GET, POST, DELETE');
  return res.status(405).json({ error: 'Method not allowed' });
});
