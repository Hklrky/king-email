// Uji lokal. Jalankan dulu `npm run db:local` dan `npm run dev`, lalu `npm test` di terminal lain.
import assert from 'node:assert/strict';

const base = process.env.BASE ?? 'http://localhost:8787';
const call = async (method, path, token, body) => {
  const response = await fetch(base + '/api' + path, { method, headers: { Authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) });
  return { status: response.status, ...(await response.json()) };
};
const send = (to, raw) => fetch(`${base}/cdn-cgi/handler/email?from=toko@contoh.com&to=${to}`, { method: 'POST', body: raw });
const mail = (to) => ['From: Toko Contoh <toko@contoh.com>', `To: ${to}`, 'Subject: =?UTF-8?B?S29kZSBrYW11IOKckw==?=', 'Message-ID: <1@contoh.com>',
  'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=x', '',
  '--x', 'Content-Type: text/html; charset=utf-8', '', '<h1>482913</h1><script>top.document.title="JEBOL"</script><a href="https://example.com">Verifikasi</a>',
  '--x', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename="nota.pdf"', 'Content-Transfer-Encoding: base64', '', 'SGFsbw==', '--x--', ''].join('\r\n');

const name = 'uji' + Date.now();
const a = await call('POST', '/inbox', '', { name });
const b = await call('POST', '/inbox', '', {});
assert.equal(a.status, 201);
assert.match(b.address, /^[a-z]+\.[a-z]+\d{4}@/);
assert.equal((await call('POST', '/inbox', '', { name })).status, 409, 'alamat aktif tidak bisa direbut');
for (const bad of ['admin', 'Postmaster', 'ab', 'a..b', '.abc', 'a b c', 'x'.repeat(31)]) {
  assert.equal((await call('POST', '/inbox', '', { name: bad })).status, 400, bad);
}
assert.equal((await call('POST', '/inbox', '', { domain: 'orang-lain.com' })).status, 400);

await send(a.address.toUpperCase(), mail(a.address));
const { messages } = await call('GET', '/messages', a.token);
assert.equal(messages.length, 1);
assert.equal(messages[0].subject, 'Kode kamu ✓');
assert.equal(messages[0].sender, 'Toko Contoh <toko@contoh.com>');
const path = '/messages/' + messages[0].id;
const full = await call('GET', path, a.token);
assert.match(full.html, /482913/);
assert.equal(full.attachments, 'nota.pdf');

assert.equal((await call('GET', path, b.token)).status, 404, 'orang lain tidak bisa membaca');
await call('DELETE', path, b.token);
assert.equal((await call('GET', path, a.token)).status, 200, 'orang lain tidak bisa menghapus');
assert.equal((await call('GET', '/messages', '')).status, 401);
assert.equal((await send('tidak.ada@' + a.address.split('@')[1], mail('x'))).ok, false, 'alamat tak terdaftar ditolak');

assert.equal((await call('DELETE', '/inbox', a.token)).status, 200);
assert.equal((await call('GET', '/messages', a.token)).status, 401);
const again = await call('POST', '/inbox', '', { name });
assert.equal((await call('GET', '/messages', again.token)).messages.length, 0, 'pemilik baru mulai dari kotak kosong');
await call('DELETE', '/inbox', again.token);
await call('DELETE', '/inbox', b.token);
console.log('Semua uji lolos');
