import { getUser, redis, KEYS, send, coordEmails, teamSig } from '../lib/auth.js';

// Simpan hanya jika versi di server masih sama dengan versi yang dimuat klien
// (mencegah perubahan anggota lain tertimpa), lalu buat backup harian pertama.
const SAVE_LUA = `
local v = tonumber(redis.call('GET', KEYS[1]) or '0')
if v ~= tonumber(ARGV[1]) then return {0, v} end
v = v + 1
redis.call('SET', KEYS[1], v)
redis.call('SET', KEYS[2], ARGV[2])
redis.call('SET', KEYS[3], ARGV[3])
redis.call('SET', KEYS[4], ARGV[2], 'EX', tonumber(ARGV[4]), 'NX')
return {1, v}
`;

const MAX_BYTES = 4_000_000;

export default async function handler(req, res) {
  const u = await getUser(req);
  if (u.error) return send(res, u.status, { error: u.error });

  if (req.method === 'GET') {
    const [ver, by] = await Promise.all([redis.get(KEYS.version), redis.get(KEYS.by)]);
    const version = Number(ver || 0);
    if (req.query.since !== undefined && Number(req.query.since) === version) {
      return send(res, 200, { version });
    }
    const state = await redis.get(KEYS.state);
    let cur = null;
    try { cur = state ? JSON.parse(state) : null; } catch { cur = null; }
    const owner = u.admin || coordEmails(cur).includes(u.email);
    return send(res, 200, { state: state ?? null, version, by: by || '', email: u.email, owner });
  }

  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const state = body.state;
    if (typeof state !== 'string' || state.length > MAX_BYTES) return send(res, 400, { error: 'Data tidak valid atau terlalu besar.' });
    let next;
    try { next = JSON.parse(state); } catch { return send(res, 400, { error: 'Data bukan JSON yang valid.' }); }
    if (!next || !Array.isArray(next.students) || !next.settings) return send(res, 400, { error: 'Struktur data tidak dikenali.' });

    // Izin menyimpan: admin, atau email yang terdaftar di "Anggota tim".
    // Saat data masih kosong / belum ada email anggota, pengguna pertama boleh menyimpan.
    const curRaw = await redis.get(KEYS.state);
    let cur = null;
    try { cur = curRaw ? JSON.parse(curRaw) : null; } catch { cur = null; }
    const teamEmails = ((cur && cur.team) || []).map(t => String(t.email || '').toLowerCase()).filter(Boolean);
    const allowed = !cur || u.admin || teamEmails.length === 0 || teamEmails.includes(u.email);
    if (!allowed) return send(res, 403, { denied: true, error: 'Email Anda belum terdaftar di Tim PIC.' });

    // Daftar PIC (email & peran) hanya boleh diubah oleh admin atau Koordinator.
    // Bila belum ada Koordinator beremail, perubahan pertama diizinkan.
    const coords = coordEmails(cur);
    const isCoord = u.admin || coords.includes(u.email) || coords.length === 0;
    if (cur && !isCoord && teamSig(cur) !== teamSig(next)) {
      return send(res, 403, { teamDenied: true, error: 'Hanya Koordinator yang dapat mengubah daftar PIC.' });
    }

    const today = new Date().toISOString().slice(0, 10);
    const r = await redis.eval(
      SAVE_LUA,
      [KEYS.version, KEYS.state, KEYS.by, KEYS.backup(today)],
      [String(Number(body.base || 0)), state, u.email, String(60 * 86400)],
    );
    const ok = Number(r[0]) === 1;
    const version = Number(r[1]);
    if (ok) return send(res, 200, { ok: true, version });

    const [latest, by] = await Promise.all([redis.get(KEYS.state), redis.get(KEYS.by)]);
    return send(res, 409, { conflict: true, version, state: latest, by: by || '' });
  }

  res.setHeader('Allow', 'GET, POST');
  return send(res, 405, { error: 'Metode tidak didukung.' });
}
