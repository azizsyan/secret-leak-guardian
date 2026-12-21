# Secret & Cloud Cost Leak Guardian: cara kerja file

Sistem multi agen yang mendeteksi **API key yang bocor** di commit dan **lonjakan biaya cloud**
(misalnya VM/GPU yang lupa dimatikan), lalu membagi penanganan insiden ke beberapa agen responder
lewat lelang **Contract Net**. Responder bisa belajar strategi menawar dengan **Q-Learning** atau **SARSA**.
Semua data adalah simulasi (sintetis), tidak terhubung ke layanan cloud sungguhan.

## Isi folder

| File | Isi |
|---|---|
| `01_Proposal_Secret_Leak_Guardian.docx` | Proposal tugas |
| `02_AI AGENT DESIGN.txt` | Worksheet AI Agent Design |
| `prototipe/index.html` | Halaman demo (tombol, panel, diagram agen) |
| `prototipe/sim.js` | Mesin simulasi: semua agen dan pembelajarannya ("otak") |
| `prototipe/app.js` | Menggambar simulasi di halaman: diagram, pesan, insiden, grafik ("wajah") |
| `prototipe/eksperimen.js` | Menjalankan semua eksperimen A–E tanpa browser dan menulis CSV |
| `prototipe/hasil/` | Hasil eksperimen (CSV + Q-table JSON) |

## Cara menjalankan

**Demo di browser** (tanpa instal apa pun, tanpa internet):
1. Buka folder `prototipe`, lalu dobel klik `index.html`.
2. **Jalankan** untuk memulai, **Langkah** untuk maju satu menit, **Ulang** untuk mengulang dari awal.
3. Ubah pengaturan (mode lelang, ambang, jumlah responder, responder belajar) lalu tekan Ulang.
4. **Jalankan eksperimen** menampilkan grafik perbandingan di bawah halaman.

**Semua eksperimen** (butuh Node.js 18+):
```
cd prototipe
node eksperimen.js
```
Butuh sekitar 20 detik. Hasilnya menimpa file di `prototipe/hasil/`, dan simulasinya deterministik
(seed tetap), jadi angkanya selalu sama.

## Hubungan antar file

```
index.html ──memuat──► sim.js  (logika, tanpa tampilan)
           └─memuat──► app.js  (memanggil sim.step() tiap tick, lalu menggambar hasilnya)

eksperimen.js ──require──► sim.js  (simulasi yang sama, dijalankan ratusan kali di Node)
              └─menulis──► hasil/*.csv, hasil/*.json
```

`sim.js` bisa dipakai di dua tempat: di browser ia menjadi `window.SLG`, di Node menjadi `module.exports`.
Jadi demo dan eksperimen memakai logika yang persis sama.

## Alur satu tick (1 tick = 1 menit simulasi)

Fungsi `step()` di `sim.js` menjalankan enam tahap berurutan:

1. **`world()` (lingkungan).** Secara acak muncul sumber masalah: key bocor di sebuah commit,
   atau instance VM/GPU yang lupa dimatikan. Biaya tiap proyek dihitung (baseline + noise + kebocoran).
2. **`scanner()` (Scanner Agent).** Memeriksa commit baru. Kalau ada pola key (`AKIA`, `sk-proj-`,
   `postgres://`, `"private_key"`), ia membuat insiden dan mengirim *alert* ke Coordinator.
   Secret yang tersamar bisa lolos, dan contoh key palsu bisa memicu alarm palsu.
3. **`billing()` (Billing Monitor Agent).** Kalau biaya proyek melebihi baseline + ambang
   (default 35%) dua menit berturut-turut, ia membuat insiden. Ada juga *audit harian*
   yang menangkap sumber yang terlewat lebih dari 4 jam.
4. **`coordinator()` (Coordinator Agent).** Insiden yang menyentuh production atau kredensial bersama
   harus mendapat **izin manusia** dulu (`approve()`). Setelah itu insiden diberikan ke responder:
   - **Terpusat** (`assignCentral()`): Coordinator meminta status semua responder lalu memilih
     yang biayanya paling kecil. Hasilnya optimal, tapi pesannya banyak.
   - **Contract Net** (`auction()`): Coordinator menyiarkan CFP, setiap responder yang tidak penuh
     mengirim tawaran (biaya = sisa antrean + lama kerja, ditambah markup), dan tawaran terendah menang.
     - *First-price*: pemenang dibayar sesuai tawarannya sendiri.
     - *Vickrey*: pemenang dibayar sebesar tawaran kedua, sehingga menawar jujur adalah strategi terbaik.
5. **`responders()` (Responder Agent).** Mengerjakan antrean: menonaktifkan key dan membuat PR rotasi,
   atau menghentikan instance dan membuat snapshot. Setiap responder punya keahlian berbeda
   (secret vs cloud), jadi kecepatannya berbeda.
6. **`verify()` (evaluasi dan re-plan).** Billing mengecek ulang. Kalau biaya kembali normal, insiden
   selesai. Kalau ternyata ada token lain yang masih dipakai, terjadi **re-plan**: dibuat insiden baru
   dengan prioritas 4 lalu dilelang ulang.

## Pembelajaran responder (Q-Learning / SARSA)

Ada di `state()`, `pick()`, dan `learnStep()` di `sim.js`, dan dilatih oleh `train()`.

- **State (8):** tingkat beban antrean (0–3) × cocok/tidak dengan keahlian
- **Aksi (6):** markup tawaran 0%, 10%, 20%, 30%, 50%, 70%
- **Imbalan:** bayaran − biaya sebenarnya kalau menang lelang, 0 kalau kalah
- **Pilihan aksi:** ε-greedy, ε turun dari 1 ke 0,05; α = 0,1; γ = 0,5; 300 episode × 720 menit
- **Bedanya:** Q-Learning memakai `max Q(s', ·)` (off-policy), SARSA memakai `Q(s', a')`
  dari aksi yang benar-benar diambil (on-policy). Cuma satu baris ini yang berbeda di `learnStep()`.

## Eksperimen dan hasilnya

| Eksperimen | Yang diubah | Temuan utama |
|---|---|---|
| A | Terpusat vs CNP first-price vs CNP Vickrey | Vickrey sama optimalnya dengan terpusat, tapi pesannya ±44% lebih sedikit |
| B | Ambang biaya 10–150% | Ambang rendah memperbanyak alarm palsu, ambang tinggi memperbesar kerugian |
| C | Jumlah responder 1–8 | Kerugian turun tajam sampai 4 responder, setelah itu jenuh |
| D | Laju insiden 4–30/jam | CNP lebih hemat pesan, kecuali saat beban sangat tinggi |
| E | Markup tetap vs Q-Learning vs SARSA | Di first-price, belajar menurunkan markup (40% → ±16%). Di Vickrey, belajar tidak membantu |

Arti kolom CSV: `kerugian` = total biaya bocor ($), `mttr` = rata-rata menit sampai tertangani,
`pesan` = jumlah pesan antar agen, `alokasi_optimal` = persen insiden yang jatuh ke responder termurah,
`alarm_palsu` = jumlah alarm palsu, `bayar` = total pembayaran lelang, `markup` = rata-rata markup tawaran.

## Saran urutan membaca kode

1. `step()` di `sim.js`, untuk melihat urutan besarnya
2. `auction()` untuk mekanisme Contract Net
3. `learnStep()` untuk Q-Learning / SARSA
4. `app.js` kalau ingin mengubah tampilan
5. `eksperimen.js` kalau ingin menambah eksperimen baru

## Ketentuan tugas (Minggu-12: Tugas Multi Agen, Project Based)

Merancang dan mengimplementasikan sistem/simulasi/prototipe multi agen yang berisi definisi
permasalahan, mekanisme interaksi antar agen, serta eksperimen dan analisa parameter.
Presentasi progres di minggu ke-14 dan final di minggu ke-16.
