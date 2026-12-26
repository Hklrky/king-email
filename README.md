# Email Sementara (temp mail) di Cloudflare

Pengunjung membuka web, langsung mendapat alamat, dan email yang masuk muncul sendiri di halaman.

| File | Isi |
|---|---|
| `worker.js` | Versi satu file, siap tempel di dashboard Cloudflare |
| `schema.sql` | Tabel database D1 |
| `src/index.js`, `src/page.html` | Kode sumber: server dan tampilan |
| `wrangler.toml` | Konfigurasi untuk pemasangan lewat terminal |
| `test.mjs` | Uji otomatis lokal |

## Yang dibutuhkan

- Akun Cloudflare (paket gratis cukup untuk mulai).
- Domain sendiri yang nameserver-nya sudah diarahkan ke Cloudflare. Alamat `workers.dev` tidak bisa menerima email.
- **Jangan pakai domain yang emailnya sudah aktif** (cPanel, Google Workspace, dan sejenisnya). Email Routing mengambil alih MX record domain itu.

## Cara A: lewat dashboard, tanpa terminal

1. **Database.** Buka *D1 SQL database* > *Create Database*, beri nama `temp-email`. Buka tab *Console*, tempel isi `schema.sql`, lalu *Execute*.
2. **Worker.** Buka *Workers & Pages* > *Create application* > *Start with Hello World!*, beri nama `temp-email`, lalu *Deploy*. Klik *Edit code* (`</>`), hapus semua isinya, tempel seluruh isi `worker.js`, lalu *Deploy*.
3. **Sambungkan database.** Di Worker itu, buka tab *Bindings* > *Add binding* > *D1 database*. *Variable name* harus `DB`, databasenya `temp-email`.
4. **Variabel.** Buka *Settings* > *Variables and Secrets*, tambahkan (tipe Text):
   - `DOMAINS` = `domainkamu.com` (lebih dari satu dipisah koma: `satu.com,dua.com`)
   - `TTL_HOURS` = `24` (umur alamat dalam jam)
5. **Pembersihan otomatis.** Buka *Settings* > *Triggers* > *Cron Triggers*, tambahkan `0 * * * *`.
6. **Email Routing.** Buka *Compute* > *Email Service* > *Email Routing* > *Onboard Domain*, pilih domainmu, lalu *Done*.
7. **Arahkan email ke Worker.** Masih di *Email Routing*, buka tab *Routing Rules*, aktifkan *Catch-all rule*, set *Action* ke *Send to a Worker*, pilih `temp-email`, lalu *Save*.
8. **Coba.** Buka alamat `workers.dev` milik Worker, salin alamat email yang muncul, lalu kirim email ke sana dari Gmail.

Mau alamat web sendiri, misalnya `mail.domainkamu.com`? Tambahkan di *Settings* > *Domains & Routes* > *Add* > *Custom domain*.

## Cara B: lewat terminal (Node.js 22 ke atas)

Lakukan dulu langkah A.6 (*Onboard Domain*), lalu:

```sh
npm install
npx wrangler login
npx wrangler d1 create temp-email
```

Buka `wrangler.toml`: isi `database_id` dari hasil perintah terakhir dan ganti semua `domainkamu.com`. Lalu:

```sh
npm run db:remote
npm run deploy
```

`deploy` sekaligus memasang aturan catch-all (dari baris `addresses`) dan cron.

## Mengubah

- **Tampilan dan teks:** `src/page.html`. Warna ada di bagian `:root`.
- **Batas:** `MAX_MESSAGES` dan `MAX_SIZE` di awal `src/index.js`.
- **Nama terlarang:** `RESERVED` di `src/index.js`. Jangan hapus `admin`, `administrator`, `hostmaster`, `postmaster`, dan `webmaster`: siapa pun yang memegang alamat itu bisa menerbitkan sertifikat SSL untuk domainmu.
- Setelah mengubah: `npm run deploy`, atau `npm run build` lalu tempel ulang `worker.js` di dashboard.

Uji di komputer: `npm run db:local`, `npm run dev`, lalu `npm test` di terminal lain.

## Kalau tidak jalan

| Gejala | Penyebab yang paling mungkin |
|---|---|
| "Server bermasalah" | Binding bukan bernama `DB`, `DOMAINS` belum diisi, atau `schema.sql` belum dijalankan |
| Email tidak masuk, web normal | Catch-all belum aktif atau belum mengarah ke Worker. DNS baru bisa butuh 5–15 menit, kadang sampai 24 jam |
| Pengirim dapat balasan "Address not found" | Alamatnya sudah kedaluwarsa atau belum pernah dibuat di web |
| Pengirim dapat "Message too large" | Email di atas 1 MB |
| *Onboard Domain* gagal, error 2008 | Domain masih punya MX record dari penyedia email lain |

Log langsung: `npx wrangler tail`, atau tab *Logs* di halaman Worker.

## Cara kerjanya

- Setiap alamat punya token rahasia yang disimpan di browser pembuatnya. Tanpa token itu, orang lain tidak bisa membaca isinya walau tahu alamatnya.
- Alamat yang tidak terdaftar langsung ditolak, jadi spam acak tidak memenuhi database.
- Script di dalam email tidak dijalankan.
- Lampiran tidak disimpan. Hanya namanya yang ditampilkan.
- Setelah kedaluwarsa, alamat dan emailnya dihapus, dan alamat itu bisa diambil orang lain. Jangan dipakai untuk akun penting.
- Alamat pribadimu di domain yang sama (misalnya `aku@domainkamu.com`) tetap bisa dipakai: buat routing rule khusus, aturan khusus didahulukan dari catch-all. Tambahkan juga namanya ke `RESERVED`.
