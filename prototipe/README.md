# Secret & Cloud Cost Leak Guardian (prototipe)

Simulasi sistem multi agen yang mendeteksi API key bocor dan lonjakan biaya cloud,
lalu membagi penanganan insiden lewat lelang Contract Net. Responder bisa belajar
strategi tawaran dengan Q-Learning atau SARSA. Semua data di sini simulasi.

## Cara membuka demo

1. Pastikan `index.html`, `sim.js`, dan `app.js` ada di folder yang sama.
2. Dobel klik `index.html`. Halaman terbuka di browser (Chrome, Edge, atau Firefox).
3. Tekan **Jalankan** untuk memulai simulasi, **Langkah** untuk maju satu menit,
   dan **Ulang** untuk mengulang dari awal.
4. Pilih **Responder belajar = Q-Learning / SARSA** untuk melihat responder yang sudah
   dilatih 300 episode (latihannya berjalan otomatis sekitar 1–2 detik).
5. Tombol **Jalankan eksperimen** di bawah menghitung eksperimen A, B, C, dan E.

Tidak perlu memasang apa pun dan tidak perlu internet.

## Menjalankan semua eksperimen (untuk laporan dan slide)

Perlu Node.js 18 atau lebih baru.

```
node eksperimen.js
```

Hasilnya tersimpan di folder `hasil/` (sekitar 20 detik):

| File | Isi |
|---|---|
| `A_mode_lelang.csv` | Terpusat vs CNP first-price vs CNP Vickrey |
| `B_ambang.csv` | Ambang lonjakan biaya 10–150% |
| `C_responder.csv` | Jumlah responder 1–8 |
| `D_laju_insiden.csv` | Laju insiden 4–30 per jam, terpusat vs CNP |
| `E_pembelajaran.csv` | Markup tetap vs Q-Learning vs SARSA, 3 kali latihan |
| `E_kurva_belajar.csv` | Kurva belajar per episode (untuk grafik di slide) |
| `kebijakan_*.json` | Q-table dan markup terbaik per state hasil latihan |

## Isi file

- `index.html` : tampilan halaman dan penjelasan
- `sim.js` : logika simulasi dan agen (Scanner, Billing Monitor, Coordinator, Responder),
  termasuk Q-Learning/SARSA (`learnStep`, `train`, `evalLearned`)
- `app.js` : menggambar diagram agen, pesan, daftar insiden, dan grafik eksperimen
- `eksperimen.js` : menjalankan semua eksperimen tanpa browser dan menulis CSV

## Rancangan pembelajaran

- State (8): tingkat beban antrean (0–3) × cocok/tidak dengan keahlian
- Aksi (6): markup tawaran 0%, 10%, 20%, 30%, 50%, 70%
- Imbalan: bayaran − biaya sebenarnya jika menang lelang, 0 jika kalah
- α = 0,1, γ = 0,5, ε-greedy turun dari 1 ke 0,05, 300 episode × 720 menit
