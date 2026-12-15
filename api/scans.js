import { handle, isAuthed, sameText } from './_lib.js';
import { diffScans, normalizeScan, scanStore } from './_scans.js';

// GET  /api/scans          → latest scan + list of runs + changes since the run before (team login)
// GET  /api/scans?at=…     → the same for one earlier run
// POST /api/scans  {scan}  → store one run (Authorization: Bearer SCAN_TOKEN; this token can do nothing else)
export default handle(async (req, res) => {
  if (req.method === 'GET'){
    if (!isAuthed(req)) return res.status(401).json({ error: 'Login required' });
    const store = await scanStore();
    const scans = await store.dates();
    if (!scans.length) return res.status(200).json({ scans, scan: null, previous_at: null, changes: [] });
    const i = req.query.at ? scans.indexOf(String(req.query.at)) : 0;
    if (i < 0) return res.status(404).json({ error: 'ไม่พบผลสแกนรอบนี้' });
    const previous_at = scans[i + 1] ?? null;
    const [scan, prev] = await Promise.all([store.get(scans[i]), previous_at ? store.get(previous_at) : null]);
    return res.status(200).json({ scans, scan, previous_at, changes: diffScans(prev, scan) });
  }

  if (req.method === 'POST'){
    const token = (process.env.SCAN_TOKEN || '').trim();
    if (!token) return res.status(500).json({ error: 'SCAN_TOKEN is missing in this deployment. Add it for Production, then Redeploy.' });
    if (token.length < 32) return res.status(500).json({ error: 'SCAN_TOKEN is too short (at least 32 characters). Edit its value, then Redeploy.' });
    const sent = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!sameText(sent, token)) return res.status(401).json({ error: 'Invalid scan token' });
    const scan = normalizeScan(typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body);
    if (!scan) return res.status(400).json({ error: 'Invalid scan data' });
    await (await scanStore()).save(scan);
    return res.status(200).json({ saved: scan.scanned_at, plugins: scan.plugins.length });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'Method not allowed' });
});
