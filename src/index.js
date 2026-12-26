import PostalMime from 'postal-mime';
import page from './page.html';

const MAX_MESSAGES = 50;
// shortcut: email di atas 1 MB ditolak karena jatah CPU Workers Free hanya 10 ms, naikkan kalau pakai Workers Paid
const MAX_SIZE = 1024 * 1024;

// Pemilik alamat ini bisa menerbitkan sertifikat SSL untuk domainmu, jadi jangan pernah dibagikan ke pengunjung.
const RESERVED = ['admin', 'administrator', 'hostmaster', 'postmaster', 'webmaster', 'abuse', 'security', 'root'];

const WORDS = ['kopi', 'senja', 'hujan', 'bambu', 'layang', 'kerupuk', 'ombak', 'melati', 'angkot', 'sawah', 'kelapa', 'rantau',
  'pisang', 'gerobak', 'bintang', 'kunyit', 'perahu', 'jambu', 'lentera', 'sambal', 'kancil', 'beruang', 'cendol', 'pasar'];

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const random = (max) => crypto.getRandomValues(new Uint32Array(1))[0] % max;
const domainsOf = (env) => env.DOMAINS.toLowerCase().split(',').map((d) => d.trim()).filter(Boolean);

function renderPage(env) {
  const nonce = crypto.randomUUID();
  const options = domainsOf(env).map((d) => `<option>${d}</option>`).join('');
  const html = page.replace('{{NONCE}}', nonce).replace('{{DOMAINS}}', options);
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // Isi email tampil di iframe srcdoc yang ikut mewarisi CSP ini, jadi script di dalam email tidak jalan.
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src https: data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function createInbox(request, env) {
  const body = await request.json().catch(() => null);
  const domains = domainsOf(env);
  const domain = body?.domain ?? domains[0];
  const name = body?.name
    ? String(body.name).trim().toLowerCase()
    : `${WORDS[random(WORDS.length)]}.${WORDS[random(WORDS.length)]}${1000 + random(9000)}`;

  if (!domains.includes(domain)) return json({ error: 'Domain tidak tersedia.' }, 400);
  if (name.length < 3 || name.length > 30 || !/^[a-z0-9]+([._-][a-z0-9]+)*$/.test(name)) {
    return json({ error: 'Nama harus 3–30 karakter: huruf, angka, titik, strip, atau garis bawah di tengah.' }, 400);
  }
  if (RESERVED.includes(name)) return json({ error: 'Nama itu tidak bisa dipakai. Coba nama lain.' }, 400);

  const now = Date.now();
  const inbox = { address: `${name}@${domain}`, token: crypto.randomUUID(), expires: now + (Number(env.TTL_HOURS) || 24) * 3600e3 };
  const [, inserted] = await env.DB.batch([
    // Pemilik baru tidak boleh melihat email pemilik lama yang belum sempat dibersihkan cron.
    env.DB.prepare('DELETE FROM inboxes WHERE address = ? AND expires <= ?').bind(inbox.address, now),
    env.DB.prepare('INSERT INTO inboxes (address, token, expires) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING address')
      .bind(inbox.address, inbox.token, inbox.expires),
  ]);
  if (!inserted.results.length) return json({ error: 'Alamat itu sedang dipakai orang lain. Coba nama lain.' }, 409);
  return json(inbox, 201);
}

async function api(request, env, path) {
  const route = `${request.method} ${path.replace(/\/\d+$/, '/:id')}`;
  if (route === 'POST /api/inbox') return createInbox(request, env);

  const token = request.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
  const inbox = await env.DB.prepare('SELECT address, expires FROM inboxes WHERE token = ? AND expires > ?').bind(token, Date.now()).first();
  if (!inbox) return json({ error: 'Alamat sudah kedaluwarsa. Buat alamat baru.' }, 401);
  const id = Number(path.split('/').pop());

  switch (route) {
    case 'DELETE /api/inbox':
      await env.DB.prepare('DELETE FROM inboxes WHERE address = ?').bind(inbox.address).run();
      return json({ ok: true });
    case 'GET /api/messages': {
      const { results } = await env.DB.prepare('SELECT id, sender, subject, received FROM messages WHERE address = ? ORDER BY id DESC')
        .bind(inbox.address).all();
      return json({ ...inbox, messages: results });
    }
    case 'GET /api/messages/:id': {
      const message = await env.DB.prepare('SELECT * FROM messages WHERE id = ? AND address = ?').bind(id, inbox.address).first();
      return message ? json(message) : json({ error: 'Email tidak ditemukan.' }, 404);
    }
    case 'DELETE /api/messages/:id':
      await env.DB.prepare('DELETE FROM messages WHERE id = ? AND address = ?').bind(id, inbox.address).run();
      return json({ ok: true });
  }
  return json({ error: 'Tidak ditemukan.' }, 404);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    try {
      if (pathname.startsWith('/api/')) return await api(request, env, pathname);
      if (pathname === '/') return renderPage(env);
      return new Response('Tidak ditemukan', { status: 404 });
    } catch (error) {
      console.error(error);
      return json({ error: 'Server bermasalah. Pemilik situs: cek variabel DOMAINS, binding DB, dan log Worker.' }, 500);
    }
  },

  async email(message, env) {
    const address = message.to.toLowerCase();
    const inbox = await env.DB.prepare(
      'SELECT (SELECT COUNT(*) FROM messages WHERE address = i.address) AS total FROM inboxes i WHERE address = ? AND expires > ?',
    ).bind(address, Date.now()).first();
    if (!inbox) return message.setReject('Address not found');
    if (inbox.total >= MAX_MESSAGES) return message.setReject('Mailbox full');
    if (message.rawSize > MAX_SIZE) return message.setReject('Message too large');

    const mail = await PostalMime.parse(message.raw);
    const sender = mail.from?.address || message.from;
    const from = mail.from?.name ? `${mail.from.name} <${sender}>` : sender;
    await env.DB.prepare('INSERT INTO messages (address, sender, subject, text, html, attachments, received) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(
        address,
        from.slice(0, 300),
        (mail.subject || '(tanpa subjek)').slice(0, 500),
        // Satu baris D1 maksimal 2 MB, jadi isi yang sangat panjang dipotong.
        (mail.text || '').slice(0, 100_000),
        (mail.html || '').slice(0, 400_000),
        mail.attachments.map((a) => a.filename || 'tanpa nama').join(', ').slice(0, 1000),
        Date.now(),
      ).run();
  },

  async scheduled(_event, env) {
    await env.DB.prepare('DELETE FROM inboxes WHERE expires <= ?').bind(Date.now()).run();
  },
};
