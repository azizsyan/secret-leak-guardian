/* Menjalankan semua eksperimen (A–E) tanpa browser dan menyimpan hasilnya ke folder hasil/.
   Cara pakai:  node eksperimen.js        (perlu Node.js 18 atau lebih baru)
   Semua angka berasal dari simulasi data sintetis. */
const fs = require('fs');
const path = require('path');
const SLG = require('./sim.js');

const T = 720;                 // menit per run (12 jam)
const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1); // 30 seed uji, sama untuk semua konfigurasi
const BASE = { nResp: 4, rate: 8, thr: 0.35, mode: 'cnp', auction: 'vickrey' };
const OUT = path.join(__dirname, 'hasil');
fs.mkdirSync(OUT, { recursive: true });

const COLS = ['loss', 'mttr', 'resolved', 'fp', 'msgs', 'eff', 'pay', 'audit', 'replan', 'markup', 'profit'];
function save(name, rows) {
  const head = ['konfigurasi', ...COLS].join(',');
  const body = rows.map(([l, r]) => [l, ...COLS.map(k => (+r[k]).toFixed(3))].join(','));
  fs.writeFileSync(path.join(OUT, name), [head, ...body].join('\n') + '\n');
  console.log('\n== ' + name);
  console.table(rows.map(([l, r]) => ({ konfigurasi: l, kerugian: r.loss.toFixed(0), mttr: r.mttr.toFixed(1), pesan: Math.round(r.msgs),
    alokasi_optimal: (r.eff * 100).toFixed(0) + '%', alarm_palsu: r.fp.toFixed(1), bayar: r.pay.toFixed(0), markup: (r.markup * 100).toFixed(0) + '%' })));
}
const run = o => SLG.runBatch(Object.assign({}, BASE, o), T, SEEDS);

// A. Mode alokasi dan jenis lelang
save('A_mode_lelang.csv', [
  ['Terpusat', run({ mode: 'central' })],
  ['CNP first-price', run({ auction: 'first' })],
  ['CNP Vickrey', run({ auction: 'vickrey' })]
]);
// B. Ambang lonjakan biaya
save('B_ambang.csv', [0.1, 0.2, 0.35, 0.6, 1, 1.5].map(t => [Math.round(t * 100) + '%', run({ thr: t })]));
// C. Jumlah responder
save('C_responder.csv', [1, 2, 3, 4, 6, 8].map(n => [n + ' responder', run({ nResp: n })]));
// D. Laju insiden: terpusat vs CNP
const D = [];
for (const r of [4, 8, 16, 30]) {
  D.push([r + '/jam terpusat', run({ rate: r, mode: 'central' })]);
  D.push([r + '/jam CNP Vickrey', run({ rate: r })]);
}
save('D_laju_insiden.csv', D);

// E. Responder belajar menawar (Q-Learning vs SARSA), 3 kali latihan dengan seed latihan berbeda
const E = [], curves = [];
const TRAIN_SEEDS = [1000, 5000, 9000], EPISODES = 300;
for (const auc of ['first', 'vickrey']) {
  const name = auc === 'first' ? 'First-price' : 'Vickrey';
  E.push([name + ' tetap', run({ auction: auc })]);
  for (const L of ['ql', 'sarsa']) {
    const cfg = Object.assign({}, BASE, { auction: auc, learn: L, alpha: 0.1, gamma: 0.5 });
    const acc = {};
    TRAIN_SEEDS.forEach((ts, k) => {
      const tr = SLG.train(cfg, EPISODES, T, ts);
      const r = SLG.evalLearned(cfg, tr.Q, T, SEEDS);
      for (const key in r) acc[key] = (acc[key] || 0) + r[key] / TRAIN_SEEDS.length;
      E.push([`${name} + ${L === 'ql' ? 'Q-Learning' : 'SARSA'} (latihan ${k + 1})`, r]);
      tr.curve.forEach(c => curves.push([auc, L, k + 1, c.ep, c.eps.toFixed(3), c.markup.toFixed(4), c.eff.toFixed(4), c.profit.toFixed(2)].join(',')));
      if (k === 0) fs.writeFileSync(path.join(OUT, `kebijakan_${auc}_${L}.json`), JSON.stringify({ markups: SLG.MARKUPS, policy: SLG.policy(tr.Q), Q: tr.Q }, null, 1));
    });
    E.push([`${name} + ${L === 'ql' ? 'Q-Learning' : 'SARSA'} (rata-rata)`, acc]);
  }
}
save('E_pembelajaran.csv', E);
fs.writeFileSync(path.join(OUT, 'E_kurva_belajar.csv'), 'lelang,algoritma,latihan,episode,epsilon,markup,alokasi_optimal,keuntungan\n' + curves.join('\n') + '\n');
console.log('\nSemua hasil tersimpan di folder', OUT);
