import { handle, isAuthed, sameText } from './_lib.js';
import { licenseStore, normalizeLicense, withDays } from './_licenses.js';

/** The computer that sends reminder emails reads the list with SCAN_TOKEN. It cannot change anything here. */
const isReminderJob = req => {
  const token = (process.env.SCAN_TOKEN || '').trim();
  return token.length >= 32 && sameText((req.headers.authorization || '').replace(/^Bearer /, ''), token);
};

// GET    /api/licenses             → all licenses with days left (team login, or SCAN_TOKEN read-only)
// POST   /api/licenses  {license}  → create or update one (team login)
// DELETE /api/licenses?id=…        → delete one (team login)
export default handle(async (req, res) => {
  if (!isAuthed(req) && !(req.method === 'GET' && isReminderJob(req))) return res.status(401).json({ error: 'Login required' });
  const store = await licenseStore();

  if (req.method === 'GET') return res.status(200).json({ licenses: withDays(await store.list()) });

  if (req.method === 'POST'){
    let license;
    try { license = normalizeLicense((typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body)?.license); }
    catch (e){ return res.status(400).json({ error: e.message }); }
    await store.save(license);
    return res.status(200).json({ license });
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
