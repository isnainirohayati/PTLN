import { OAuth2Client } from 'google-auth-library';
import { Redis } from '@upstash/redis';

export const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
export const DOMAIN = (process.env.ALLOWED_DOMAIN || '').trim().toLowerCase();
export const ADMINS = (process.env.ADMIN_EMAILS || '')
  .toLowerCase().split(',').map(s => s.trim()).filter(Boolean);

const oauth = new OAuth2Client(CLIENT_ID);

// Data disimpan apa adanya (string JSON), tanpa deserialisasi otomatis.
export const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
  automaticDeserialization: false,
});

export const KEYS = {
  state: 'ptln:state',
  version: 'ptln:version',
  by: 'ptln:by',
  backup: d => `ptln:backup:${d}`,
};

/**
 * Memverifikasi token login Google dari header Authorization.
 * Mengembalikan { email, name, admin } atau { error, status }.
 */
export async function getUser(req) {
  if (!CLIENT_ID) return { status: 500, error: 'GOOGLE_CLIENT_ID belum diisi di Vercel.' };
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) return { status: 401, error: 'Belum login.' };
  let p;
  try {
    const ticket = await oauth.verifyIdToken({ idToken: token, audience: CLIENT_ID });
    p = ticket.getPayload();
  } catch (e) {
    return { status: 401, error: 'Sesi login berakhir, silakan masuk lagi.' };
  }
  if (!p || !p.email || !p.email_verified) return { status: 401, error: 'Email Google belum terverifikasi.' };
  const email = p.email.toLowerCase();
  const admin = ADMINS.includes(email);
  // Klaim "hd" memastikan akun dikelola oleh Google Workspace sekolah.
  if (DOMAIN && (p.hd || '').toLowerCase() !== DOMAIN && !admin) {
    return { status: 403, error: `Akun ${email} bukan akun Google Workspace @${DOMAIN}.` };
  }
  return { email, name: p.name || email, admin };
}

/** Email koordinator yang terdaftar di menu Tim PIC (data aplikasi). */
export function coordEmails(state) {
  return ((state && state.team) || [])
    .filter(t => t && t.peran === 'Koordinator' && t.email)
    .map(t => String(t.email).trim().toLowerCase());
}

/** Ringkasan email + peran untuk mendeteksi perubahan daftar PIC. */
export function teamSig(state) {
  return JSON.stringify(((state && state.team) || [])
    .map(t => [String(t.email || '').trim().toLowerCase(), t.peran || ''])
    .filter(x => x[0]).sort());
}

export async function loadState() {
  const raw = await redis.get(KEYS.state);
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

/** Staf = admin atau email yang terdaftar di Tim PIC. Selain itu dianggap siswa. */
export function isStaff(u, state) {
  if (u.admin) return true;
  return ((state && state.team) || []).some(t => String(t.email || '').trim().toLowerCase() === u.email);
}

export function findStudent(state, email) {
  return ((state && state.students) || []).find(s => String(s.email || '').trim().toLowerCase() === email);
}

/** Data yang boleh dilihat siswa: hanya miliknya + info umum (beasiswa, kampus, aturan). */
export function reduceFor(state, sid) {
  const own = x => x && x.sid === sid;
  const settings = { ...(state.settings || {}) };
  delete settings.tpl;
  const g = state.garuda || {};
  return {
    v: state.v,
    settings,
    team: (state.team || []).map(t => ({ id: t.id, nama: t.nama, peran: t.peran })),
    unis: state.unis || [],
    students: (state.students || []).filter(s => s.id === sid),
    tests: (state.tests || []).filter(own),
    apps: (state.apps || []).filter(own),
    schol: state.schol || [],
    tasks: [],
    agenda: (state.agenda || []).filter(a => a.untuk === 'Semua siswa' || a.sid === sid),
    docs: { [sid]: (state.docs || {})[sid] || {} },
    notes: [],
    visa: (state.visa || []).filter(own),
    garuda: { ...g, rec: { [sid]: (g.rec || {})[sid] || {} } },
    role: 'siswa',
  };
}

const STU_FIELDS = ['nama', 'kelas', 'negara', 'jurusan', 'hp', 'ortu', 'hpOrtu', 'prestasi', 'organisasi', 'pasporExp', 'rencana', 'rapor'];

/** Gabungkan perubahan siswa ke data lengkap: hanya profil, tes, kampus target, dokumen, visa & Garuda miliknya. */
export function mergeFrom(state, sid, mine) {
  const me = (state.students || []).find(s => s.id === sid);
  const sent = ((mine && mine.students) || []).find(s => s.id === sid) || {};
  STU_FIELDS.forEach(k => { if (sent[k] !== undefined) me[k] = sent[k]; });
  const take = key => {
    const others = (state[key] || []).filter(x => x.sid !== sid);
    const mineList = ((mine && mine[key]) || []).filter(x => x && typeof x === 'object').map(x => ({ ...x, sid }));
    state[key] = others.concat(mineList);
  };
  ['tests', 'apps', 'visa'].forEach(take);
  state.docs = state.docs || {};
  if (mine && mine.docs && mine.docs[sid]) state.docs[sid] = mine.docs[sid];
  state.garuda = state.garuda || { rec: {} };
  state.garuda.rec = state.garuda.rec || {};
  if (mine && mine.garuda && mine.garuda.rec && mine.garuda.rec[sid]) state.garuda.rec[sid] = mine.garuda.rec[sid];
  return state;
}

/** Akun baru yang belum terdaftar otomatis dibuatkan data siswa. */
export function newStudent(state, u) {
  const id = 's' + Math.random().toString(36).slice(2, 9);
  const s = {
    id, nama: u.name || u.email.split('@')[0], email: u.email, kelas: '', angkatan: (state.settings || {}).angkatan || '',
    negara: 'Lainnya', jurusan: '', pic: '', tahap: 'Eksplorasi', rapor: [0, 0, 0, 0, 0], hp: '', ortu: '', hpOrtu: '',
    prestasi: '', organisasi: '', pasporExp: '', rencana: '', daftar: new Date().toISOString().slice(0, 10), verif: false,
  };
  state.students = (state.students || []).concat(s);
  state.docs = state.docs || {};
  state.docs[id] = {};
  return s;
}

export function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
}
