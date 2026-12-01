import { getUser, redis, KEYS, send, coordEmails, loadState } from '../lib/auth.js';

// Daftar & isi backup harian. Hanya untuk email di ADMIN_EMAILS.
export default async function handler(req, res) {
  const u = await getUser(req);
  if (u.error) return send(res, u.status, { error: u.error });
  if (!u.admin && !coordEmails(await loadState()).includes(u.email)) return send(res, 403, { error: 'Hanya Koordinator yang dapat membuka backup server.' });

  const date = req.query.date;
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return send(res, 400, { error: 'Format tanggal salah.' });
    const state = await redis.get(KEYS.backup(date));
    return send(res, state ? 200 : 404, { state: state ?? null });
  }

  const dates = [];
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, { match: 'ptln:backup:*', count: 200 });
    keys.forEach(k => dates.push(String(k).replace('ptln:backup:', '')));
    cursor = String(next);
  } while (cursor !== '0');
  return send(res, 200, { dates });
}
