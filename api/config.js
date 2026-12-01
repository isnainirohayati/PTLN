import { CLIENT_ID, DOMAIN, send } from '../lib/auth.js';

// Konfigurasi publik untuk tombol login (bukan rahasia).
export default function handler(req, res) {
  send(res, 200, { clientId: CLIENT_ID, domain: DOMAIN });
}
