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

export function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
}
