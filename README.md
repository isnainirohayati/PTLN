# PTLN SMA PRADITA DIRGANTARA: panduan deploy ke Vercel

Aplikasi tim PTLN (persiapan studi luar negeri) yang bisa dipakai bersama tanpa akun Claude.
Tim login dengan **akun Google sekolah**, data tersimpan di database **Upstash Redis** yang dipasang lewat Vercel.

```
index.html             halaman aplikasi
api/state.js           memuat & menyimpan data tim (cek login + izin + anti-tertimpa)
api/backups.js         daftar & pemulihan backup harian (khusus admin)
api/config.js          konfigurasi tombol login Google
lib/auth.js            verifikasi login Google + koneksi database
manifest.webmanifest   agar bisa dipasang di layar HP seperti aplikasi
```

Perkiraan waktu: 30–45 menit. Yang dibutuhkan: akun GitHub, akun Vercel, dan akses ke Google Cloud Console dengan akun Google sekolah.

---

## Langkah 1: Unggah kode ke GitHub

1. Masuk ke github.com, lalu klik **New repository**. Beri nama `ptln-pradita` dan pilih **Private**, lalu klik **Create repository**.
2. Klik **uploading an existing file**. Seret **seluruh isi folder ini**, termasuk folder `api` dan `lib`, lalu klik **Commit changes**.

## Langkah 2: Buat proyek di Vercel

1. Masuk ke vercel.com (bisa memakai akun GitHub), lalu pilih **Add New… → Project**.
2. Pilih repository `ptln-pradita`, lalu klik **Import**.
3. Biarkan **Framework Preset** berisi **Other**, lalu klik **Deploy**.
4. Catat alamat aplikasinya, misalnya `https://ptln-pradita.vercel.app`.

Saat pertama dibuka, aplikasi akan menampilkan "Belum dikonfigurasi". Itu normal, karena langkah 3–5 belum dikerjakan.

## Langkah 3: Pasang database (Upstash Redis)

1. Di proyek Vercel, buka tab **Storage** (atau **Marketplace**), lalu cari **Upstash** → **Redis**.
2. Buat database, pilih region terdekat (mis. Singapore), lalu **hubungkan ke proyek** `ptln-pradita`.
3. Vercel otomatis menambahkan environment variable `KV_REST_API_URL` dan `KV_REST_API_TOKEN`. Kode ini juga menerima nama `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`.

## Langkah 4: Buat OAuth Client ID Google

Lakukan dengan akun Google sekolah (sebaiknya akun admin Workspace).

1. Buka console.cloud.google.com, lalu buat project baru, mis. `PTLN Pradita`.
2. Buka **APIs & Services → OAuth consent screen**:
   - User type: **Internal** (hanya akun di domain sekolah yang bisa login).
   - Isi nama aplikasi `PTLN SMA PRADITA DIRGANTARA` dan email kontak, lalu simpan.
3. Buka **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**.
   - **Authorized JavaScript origins**: isi alamat Vercel dari langkah 2, mis. `https://ptln-pradita.vercel.app`. Tambahkan juga domain kustom bila nanti dipakai.
   - Redirect URI tidak perlu diisi.
4. Salin **Client ID**, yang berakhiran `.apps.googleusercontent.com`.

## Langkah 5: Isi environment variable di Vercel

Buka **Project → Settings → Environment Variables**, lalu tambahkan:

| Nama | Isi | Contoh |
|---|---|---|
| `GOOGLE_CLIENT_ID` | Client ID dari langkah 4 | `1234-abc.apps.googleusercontent.com` |
| `ALLOWED_DOMAIN` | Domain email sekolah (tanpa @) | `praditadirgantara.sch.id` |
| `ADMIN_EMAILS` | Email koordinator/admin, pisahkan dengan koma | `koordinator@praditadirgantara.sch.id` |

Setelah itu buka tab **Deployments**, klik **⋯** pada deployment terbaru, lalu pilih **Redeploy**. Langkah ini wajib agar variabel baru terbaca.

## Langkah 6: Pertama kali dipakai

1. Buka alamat aplikasi, lalu **Masuk dengan Google** memakai akun koordinator.
2. Pilih cara memulai:
   - **Pulihkan dari backup (.json)**: memindahkan data yang sudah diisi di versi Claude. Di versi Claude, buka **Pengaturan → Unduh backup (.json)**, lalu unggah file tersebut di sini.
   - **Mulai dengan data kosong**: untuk langsung memakai data asli.
   - **Pakai contoh data**: untuk latihan.
3. Buka **menu **Tim PIC****, lalu isi **email akun Google sekolah** setiap anggota. Hanya email yang terdaftar (dan `ADMIN_EMAILS`) yang dapat **menyimpan** perubahan. Akun sekolah lain hanya bisa melihat.
4. Bagikan alamat aplikasi ke tim.

## Memasang di HP seperti aplikasi

- **Android (Chrome):** buka alamat aplikasi, lalu pilih menu ⋮ → **Install app** atau **Add to Home screen**.
- **iPhone (Safari):** buka alamat aplikasi, lalu pilih tombol Share → **Add to Home Screen**.

## Akun siswa & akun guru

- **Tim PIC (guru):** email yang terdaftar di menu **Tim PIC** (dan `ADMIN_EMAILS`). Melihat dan mengelola seluruh data.
- **Siswa:** setiap akun Google sekolah lain yang login **otomatis terdaftar sebagai siswa**. Siswa hanya melihat menu siswa (Beranda, Profil Saya, Hasil Tes Saya, Target Kampus, Beasiswa Cocok, Beasiswa Garuda, Beasiswa Lain, Dokumen Saya, Agenda) dan hanya data miliknya sendiri. Server tidak pernah mengirim data siswa lain, tugas tim, catatan konsultasi, atau pengaturan ke akun siswa.
- Siswa baru muncul di Dashboard guru sebagai **"siswa baru mendaftar sendiri"** untuk diverifikasi dan diberi PIC pendamping.
- Agenda hanya terlihat oleh siswa bila kolom **Ditampilkan ke** diisi **Semua siswa**.

## Keamanan & data

- **Login dibatasi:** hanya akun Google Workspace di `ALLOWED_DOMAIN` yang bisa login. Server memeriksa klaim `hd` pada token Google, tidak hanya akhiran email.
- **Izin menyimpan:** perubahan hanya diterima dari email di **Tim PIC** atau `ADMIN_EMAILS`.
- **Anti-tertimpa:** bila dua orang menyimpan bersamaan, yang kedua diberi tahu dan diminta mengulang. Data yang sudah tersimpan tidak tertimpa.
- **Sinkron otomatis:** aplikasi memeriksa perubahan dari anggota lain setiap 20 detik.
- **Backup harian otomatis:** tersimpan 60 hari di database. Admin dapat memulihkannya lewat **Pengaturan → Backup harian di server**. Tetap lakukan **Unduh backup (.json)** berkala sebagai salinan di luar server.
- **Sesi login** berlaku sekitar 1 jam. Setelah itu aplikasi meminta login ulang, dan perubahan yang belum tersimpan akan disimpan setelah login.

## Biaya

- **Vercel:** paket Hobby (gratis) di Syarat Layanan Vercel dibatasi untuk penggunaan pribadi/non-komersial. Untuk aplikasi internal sekolah, pertimbangkan paket **Pro** atau konfirmasi ke Vercel terlebih dahulu.
- **Upstash Redis:** tersedia kuota gratis. Data aplikasi ini kecil (puluhan–ratusan KB), tetapi cek batas paket terbaru di halaman Upstash.

## Mengubah aplikasi di kemudian hari

Ganti `index.html` di GitHub (**Add file → Upload files**, timpa file lama). Vercel otomatis men-deploy ulang, dan data di database tidak terpengaruh.
