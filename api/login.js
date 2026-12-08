import { checkPassword, clearCookie, handle, isAuthed, sessionCookie } from './_lib.js';

// GET    /api/login            → { authed: true|false }
// POST   /api/login {password} → sets session cookie
// DELETE /api/login            → logs out
export default handle(async (req, res) => {
  if (req.method === 'GET') return res.status(200).json({ authed: isAuthed(req) });

  if (req.method === 'POST'){
    if (!process.env.APP_PASSWORD) return res.status(500).json({ error: 'APP_PASSWORD is not set on the server' });
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (!checkPassword(body.password)){
      await new Promise(r => setTimeout(r, 600)); // slow down guessing
      return res.status(401).json({ error: 'รหัสผ่านไม่ถูกต้อง' });
    }
    res.setHeader('Set-Cookie', sessionCookie());
    return res.status(200).json({ authed: true });
  }

  if (req.method === 'DELETE'){
    res.setHeader('Set-Cookie', clearCookie());
    return res.status(200).json({ authed: false });
  }

  res.setHeader('Allow', 'GET, POST, DELETE');
  return res.status(405).json({ error: 'Method not allowed' });
});
