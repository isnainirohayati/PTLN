import { getUser, redis, KEYS, send, coordEmails, teamSig, isStaff, findStudent, reduceFor, mergeFrom, newStudent } from '../lib/auth.js';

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
const today = () => new Date().toISOString().slice(0, 10);

async function readAll() {
  const [ver, raw, by] = await Promise.all([redis.get(KEYS.version), redis.get(KEYS.state), redis.get(KEYS.by)]);
  let state = null;
  try { state = raw ? JSON.parse(raw) : null; } catch { state = null; }
  return { version: Number(ver || 0), raw, state, by: by || '' };
}

async function casSave(base, stateStr, email) {
  const r = await redis.eval(
    SAVE_LUA,
    [KEYS.version, KEYS.state, KEYS.by, KEYS.backup(today())],
    [String(base), stateStr, email, String(60 * 86400)],
  );
  return { ok: Number(r[0]) === 1, version: Number(r[1]) };
}

// Ubah data lengkap secara atomik (dipakai untuk siswa: daftar otomatis & simpan data sendiri).
async function updateWith(email, fn) {
  for (let i = 0; i < 6; i++) {
    const cur = await readAll();
    if (!cur.state) return null;
    const out = fn(cur.state);
    if (out === false) return { state: cur.state, version: cur.version };
    const r = await casSave(cur.version, JSON.stringify(cur.state), email);
    if (r.ok) return { state: cur.state, version: r.version };
  }
  throw new Error('Server sedang sibuk, coba lagi.');
}

export default async function handler(req, res) {
  const u = await getUser(req);
  if (u.error) return send(res, u.status, { error: u.error });

  let cur = await readAll();
  const staff = !cur.state ? u.admin : isStaff(u, cur.state);

  // ---------- SISWA ----------
  if (!staff) {
    if (!cur.state) return send(res, 200, { state: null, notReady: true, role: 'siswa', email: u.email, version: 0 });
    try {
      if (req.method === 'GET') {
        let s = findStudent(cur.state, u.email);
        if (!s) {
          const r = await updateWith(u.email, st => { if (findStudent(st, u.email)) return false; newStudent(st, u); });
          cur = { ...cur, state: r.state, version: r.version };
          s = findStudent(cur.state, u.email);
        }
        if (req.query.since !== undefined && Number(req.query.since) === cur.version) return send(res, 200, { version: cur.version });
        return send(res, 200, { state: JSON.stringify(reduceFor(cur.state, s.id)), version: cur.version, email: u.email, role: 'siswa', owner: false });
      }
      if (req.method === 'POST') {
        const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
        if (typeof body.state !== 'string' || body.state.length > MAX_BYTES) return send(res, 400, { error: 'Data tidak valid.' });
        let mine; try { mine = JSON.parse(body.state); } catch { return send(res, 400, { error: 'Data bukan JSON yang valid.' }); }
        let sid = null;
        const r = await updateWith(u.email, st => {
          const s = findStudent(st, u.email) || newStudent(st, u);
          sid = s.id;
          mergeFrom(st, sid, mine);
        });
        return send(res, 200, { ok: true, version: r.version, state: JSON.stringify(reduceFor(r.state, sid)), role: 'siswa' });
      }
    } catch (e) {
      return send(res, 503, { error: e.message || 'Gagal memproses data.' });
    }
    res.setHeader('Allow', 'GET, POST');
    return send(res, 405, { error: 'Metode tidak didukung.' });
  }

  // ---------- STAF (Tim PIC / admin) ----------
  if (req.method === 'GET') {
    const owner = u.admin || coordEmails(cur.state).includes(u.email);
    if (req.query.since !== undefined && Number(req.query.since) === cur.version) return send(res, 200, { version: cur.version });
    return send(res, 200, { state: cur.raw ?? null, version: cur.version, by: cur.by, email: u.email, owner, role: 'staff' });
  }

  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const state = body.state;
    if (typeof state !== 'string' || state.length > MAX_BYTES) return send(res, 400, { error: 'Data tidak valid atau terlalu besar.' });
    let next;
    try { next = JSON.parse(state); } catch { return send(res, 400, { error: 'Data bukan JSON yang valid.' }); }
    if (!next || !Array.isArray(next.students) || !next.settings || next.role === 'siswa') return send(res, 400, { error: 'Struktur data tidak dikenali.' });

    // Daftar PIC (email & peran) hanya boleh diubah oleh admin atau Koordinator.
    const coords = coordEmails(cur.state);
    const isCoord = u.admin || coords.includes(u.email) || coords.length === 0;
    if (cur.state && !isCoord && teamSig(cur.state) !== teamSig(next)) {
      return send(res, 403, { teamDenied: true, error: 'Hanya Koordinator yang dapat mengubah daftar PIC.' });
    }
    // Staf yang menyimpan harus tetap tercatat sebagai staf (cegah mengunci diri sendiri tanpa sengaja).
    if (!u.admin && !isStaff(u, next)) return send(res, 400, { error: 'Email Anda harus tetap terdaftar di Tim PIC.' });

    const r = await casSave(Number(body.base || 0), state, u.email);
    if (r.ok) return send(res, 200, { ok: true, version: r.version });
    const latest = await readAll();
    return send(res, 409, { conflict: true, version: latest.version, state: latest.raw, by: latest.by });
  }

  res.setHeader('Allow', 'GET, POST');
  return send(res, 405, { error: 'Metode tidak didukung.' });
}
