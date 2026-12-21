{
const $ = id => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KIND = {
  alert: ['ALERT', '#d6336c'], cfp: ['CFP', '#1240e0'], bid: ['PROPOSE', '#7a8bb8'], refuse: ['REFUSE', '#495057'],
  accept: ['ACCEPT', '#e8590c'], reject: ['REJECT', '#adb5bd'], req: ['REQUEST izin', '#0b7d72'], appr: ['AGREE', '#20c997'],
  deny: ['REFUSE izin', '#fa5252'], done: ['INFORM selesai', '#2b8a3e'], verify: ['cek ulang', '#d6336c'],
  status: ['STATUS (terpusat)', '#c5cbe0'], assign: ['ASSIGN (terpusat)', '#e8590c']
};
const STATUS = { baru: 'baru', izin: 'menunggu izin', siap: 'siap dilelang', antre: 'antre', proses: 'ditangani', verif: 'cek ulang', selesai: 'selesai', palsu: 'alarm palsu', replan: 're-plan', ditolak: 'ditangani pemilik' };
let sim, timer = null, dots = [], logLines = [], lastAward = null, stepMs = 300;

const dotSvg = document.createElementNS(NS, 'svg');
dotSvg.setAttribute('id', 'dots');
dotSvg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3';
$('stage').appendChild(dotSvg);
$('legend').innerHTML = Object.entries(KIND).filter(([k]) => !['verify'].includes(k)).map(([k, v]) => `<span style="--c:${v[1]}">${v[0]}</span>`).join('');

function cfg() {
  return { seed: Math.max(1, +$('seed').value || 7), nResp: +$('nResp').value, rate: +$('rate').value, auction: $('auction').value,
    mode: $('mode').value, thr: +$('thr').value / 100, approval: $('approval').value, learn: $('learn').value };
}
function labels() {
  $('nRespV').textContent = $('nResp').value; $('rateV').textContent = $('rate').value; $('thrV').textContent = $('thr').value + '%';
  $('auction').disabled = $('mode').value === 'central';
  $('learn').disabled = $('mode').value === 'central';
}

let learned = null; // { key, Q } hasil latihan terakhir, dipakai ulang selama konfigurasi sama
function reset() {
  const c = cfg();
  if (c.mode === 'central') c.learn = 'none';
  if (c.learn !== 'none') {
    const key = [c.learn, c.auction, c.nResp, c.rate, c.thr].join('|');
    if (!learned || learned.key !== key) learned = { key, Q: SLG.train(Object.assign({}, c, { gamma: 0.5 }), 300, 720, 1000).Q };
    Object.assign(c, { Q: JSON.parse(JSON.stringify(learned.Q)), eps: 0, alpha: 0, gamma: 0.5 });
  }
  sim = new SLG.Sim(c);
  dots = []; dotSvg.innerHTML = ''; logLines = []; lastAward = null;
  $('cmode').textContent = sim.c.mode === 'central' ? 'terpusat' : (sim.c.auction === 'first' ? 'CNP · first-price' : 'CNP · Vickrey') +
    (sim.c.learn === 'ql' ? ' · Q-Learning' : sim.c.learn === 'sarsa' ? ' · SARSA' : '');
  $('resps').innerHTML = sim.resp.map(r => `<div class="node resp" id="n-${r.id}"></div>`).join('');
  layout(); render();
}

function layout() {
  const st = $('stage'), mob = st.clientWidth < 560, n = sim.resp.length;
  sim.resp.forEach((r, i) => {
    const el = $('n-' + r.id);
    if (mob) {
      const rows = Math.ceil(n / 2);
      el.style.left = (i % 2 ? 51 : 2) + '%';
      el.style.top = (45 + Math.floor(i / 2) * (46 / rows)) + '%';
    } else {
      el.style.left = '';
      el.style.top = (2 + i * (90 / n)) + '%';
    }
  });
  drawWires();
}
function center(id) {
  const el = $('n-' + id), s = $('stage').getBoundingClientRect();
  if (!el) return null;
  const b = el.getBoundingClientRect();
  return [b.left - s.left + b.width / 2, b.top - s.top + b.height / 2];
}
function drawWires() {
  const w = $('wires'); w.innerHTML = '';
  const pairs = [['scan', 'coord'], ['bill', 'coord'], ['coord', 'human'], ...sim.resp.map(r => ['coord', r.id])];
  for (const [a, b] of pairs) {
    const p = center(a), q = center(b);
    if (!p || !q) continue;
    const l = document.createElementNS(NS, 'line');
    l.setAttribute('x1', p[0]); l.setAttribute('y1', p[1]); l.setAttribute('x2', q[0]); l.setAttribute('y2', q[1]);
    l.setAttribute('stroke', 'currentColor'); l.setAttribute('stroke-opacity', '.18'); l.setAttribute('stroke-width', '2');
    w.appendChild(l);
  }
}
const ro = new ResizeObserver(() => sim && layout());
ro.observe($('stage'));

function spawn(evs) {
  if (stepMs < 60) return;
  const now = performance.now(), dur = Math.min(900, stepMs * 0.95);
  let k = 0;
  for (const e of evs) {
    if (e.type !== 'msg') continue;
    const tos = e.to === '*' ? sim.resp.map(r => r.id) : [e.to];
    for (const to of tos) {
      if (dots.length > 160) return;
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('r', e.kind === 'status' ? 3 : 5.5);
      c.setAttribute('fill', KIND[e.kind][1]);
      dotSvg.appendChild(c);
      // pesan balasan (bid) berangkat sedikit setelah CFP
      const lag = ['bid', 'refuse'].includes(e.kind) ? dur * 0.35 : ['accept', 'reject', 'assign'].includes(e.kind) ? dur * 0.6 : 0;
      dots.push({ c, from: e.from, to, t0: now + lag + (k++ % 3) * 10, dur: dur * 0.55 });
    }
  }
}
function anim(now) {
  dots = dots.filter(d => {
    const p = (now - d.t0) / d.dur;
    if (p >= 1) { d.c.remove(); return false; }
    const a = center(d.from), b = center(d.to);
    if (!a || !b) { d.c.remove(); return false; }
    const q = Math.max(0, p);
    d.c.setAttribute('cx', a[0] + (b[0] - a[0]) * q);
    d.c.setAttribute('cy', a[1] + (b[1] - a[1]) * q);
    d.c.setAttribute('opacity', p < 0 ? 0 : 1);
    return true;
  });
  requestAnimationFrame(anim);
}
requestAnimationFrame(anim);

function tick() {
  const evs = sim.step();
  for (const e of evs) if (e.type === 'log') logLines.unshift(e);
  if (logLines.length > 250) logLines.length = 250;
  const aw = sim.inc.filter(i => i.bids && i.bids.length && i.resp).pop();
  if (aw) lastAward = aw;
  spawn(evs);
  for (const id of ['scan', 'bill']) if (evs.some(e => e.type === 'msg' && e.from === id && e.kind === 'alert')) flash(id);
  render();
}
function flash(id) { const el = $('n-' + id); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 500); }

function play(on) {
  clearInterval(timer); timer = null;
  if (on) timer = setInterval(tick, stepMs);
  $('play').textContent = on ? 'Jeda' : 'Jalankan';
}

const money = v => '$' + (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : v.toFixed(0));
function render() {
  const s = sim, sm = s.summary();
  const h = Math.floor(s.t / 60), mm = String(s.t % 60).padStart(2, '0');
  $('clock').textContent = `Menit ${s.t} (${h}j ${mm}m)`;
  $('kpi').innerHTML = [
    [money(sm.loss), 'kerugian biaya'], [sm.resolved, 'insiden tertangani'], [sm.mttr ? sm.mttr.toFixed(1) + ' mnt' : '–', 'rata-rata waktu tangani'],
    [sm.fp, 'alarm palsu'], [sm.msgs.toLocaleString('id-ID'), 'pesan terkirim'], [sm.replan, 're-plan'],
    [Math.round(sm.eff * 100) + '%', 'alokasi optimal']
  ].map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('');

  // Scanner: commit terbaru
  $('commits').innerHTML = s.commits.slice(-5).reverse().map(c =>
    `<div class="cm ${c.leak ? (c.fake ? 'fake' : 'leak') : ''}">${esc(c.author)}@${esc(c.proj)}: ${esc(c.file)}${c.leak ? ' · ' + esc(c.leak) + (c.fake ? ' (contoh)' : c.hidden ? ' (tersamar)' : '') : ''}</div>`).join('') || '<div class="cm">menunggu commit…</div>';

  // Billing: rasio biaya per proyek
  const maxR = Math.max(1.6, s.c.thr * 1.6);
  $('pbars').innerHTML = s.proj.map(p => {
    const r = Math.max(0, (p.cost - p.base) / p.base);
    return `<i class="${r > s.c.thr ? 'hot' : ''}" style="height:${Math.min(100, (1 + r) / (1 + maxR) * 100)}%" title="${esc(p.id)}: $${p.cost.toFixed(2)}/mnt"></i>`;
  }).join('') + `<div class="thr" style="bottom:${(1 + s.c.thr) / (1 + maxR) * 100}%"></div>`;
  $('plabels').innerHTML = s.proj.map(p => `<span>${esc(p.id.split('-')[0])}</span>`).join('');

  // Coordinator: lelang terakhir
  if (lastAward) {
    const a = lastAward, win = a.resp;
    $('cnow').innerHTML = `<div>${s.c.mode === 'central' ? 'Penugasan' : 'Lelang'} #${a.id} · ${esc(a.proj)}</div>` +
      a.bids.map(b => `<div class="${b.id === win ? 'w' : ''}">${b.id} ${s.c.mode === 'central' ? 'biaya' : 'tawar'} ${b.bid.toFixed(1)}${s.c.mode === 'cnp' && (s.c.auction === 'first' || s.c.learn !== 'none') ? ` (asli ${b.cost.toFixed(1)})` : ''}${b.id === win ? ' ★' : ''}</div>`).join('') +
      (s.c.mode === 'cnp' ? `<div>bayar: ${(a.pay || 0).toFixed(1)} (${s.c.auction === 'first' ? 'harga sendiri' : 'harga ke-2'})</div>` : '');
  }

  // Human approval
  const wait = s.inc.filter(i => i.status === 'izin');
  $('hnow').innerHTML = wait.length ? wait.slice(0, 3).map(i => `<div>#${i.id} ${esc(i.proj)} ${s.c.approval === 'auto' ? `· disetujui menit ${i.apprAt}` : '· menunggu klik Anda'}</div>`).join('') + (wait.length > 3 ? `<div>+${wait.length - 3} lagi</div>` : '')
    : `<div>Tidak ada permintaan. Disetujui: ${s.m.approvals}, ditolak: ${s.m.rejected}</div>`;

  // Responder
  for (const r of s.resp) {
    const cur = r.cur ? s.I(r.cur) : null;
    const full = r.q.length + (r.cur ? 1 : 0) >= s.c.maxQueue + 1;
    $('n-' + r.id).innerHTML = `<h3>${r.id} <em>keahlian secret ${r.sk.secret} · cloud ${r.sk.cloud}${s.c.mode === 'cnp' && s.c.learn !== 'none' ? ` · markup belajar ${Math.round(SLG.MARKUPS[r.lastA] * 100)}%` : s.c.auction === 'first' && s.c.mode === 'cnp' ? ` · markup ${Math.round(r.markup * 100)}%` : ''}</em></h3>` +
      `<div class="chips">${cur ? `<span class="chip cur">#${cur.id} ${tag(cur)}</span>` : '<span class="chip">idle</span>'}${r.q.map(id => `<span class="chip">#${id}</span>`).join('')}${full ? '<span class="chip" style="color:var(--acc)">penuh</span>' : ''}<span class="sk">selesai ${r.done}</span></div>` +
      `<div class="prog"><i style="width:${cur ? Math.min(100, r.prog / cur.work * 100) : 0}%"></i></div>`;
  }

  // Daftar insiden
  const open = s.inc.filter(i => s.open(i)), closed = s.inc.filter(i => !s.open(i)).slice(-12).reverse();
  $('incCount').textContent = `${open.length} terbuka · ${s.inc.length} total`;
  $('incs').innerHTML = [...open.slice().reverse(), ...closed].map(i => {
    const btn = i.status === 'izin' && s.c.approval === 'manual' ? `<div class="act"><button data-ok="${i.id}" class="pri">Setujui</button><button data-no="${i.id}">Tolak</button></div>` : '';
    const proj = s.proj.find(p => p.id === i.proj);
    return `<div class="inc"><div class="top"><b>#${i.id} ${tag(i)}</b><span class="st ${i.status}">${STATUS[i.status]}</span></div>
      <div class="meta">${esc(i.proj)} (${proj.env}${proj.shared ? ', kredensial bersama' : ''}) · dari ${esc(i.by)}${i.parent ? ' · lanjutan #' + i.parent : ''} · prio ${i.prio}${i.resp ? ' · ' + i.resp : ''}${i.tEnd ? ' · ' + (i.tEnd - i.t0) + ' mnt' : ''}</div>${btn}</div>`;
  }).join('') || '<div class="inc meta">Belum ada insiden. Tekan Jalankan.</div>';

  // Log
  $('log').innerHTML = logLines.slice(0, 120).map(l => `<div class="${l.cls}">[${l.t}] <b>${esc(l.who)}</b> ${esc(l.text)}</div>`).join('');

  // Grafik kerugian
  $('lossNow').textContent = money(s.m.loss);
  chart();
}
function tag(i) {
  if (i.kind === 'related') return 'token terkait';
  if (i.kind === 'idle') return 'instance idle';
  if (i.kind === 'fp') return i.as === 'idle' ? 'lonjakan?' : 'key?';
  return i.sec ? i.sec.k : 'key bocor';
}

function chart() {
  const svg = $('chart'), W = svg.clientWidth || 600, H = svg.clientHeight || 220, d = sim.lossHist;
  const max = Math.max(50, d[d.length - 1]) * 1.1, n = Math.max(60, d.length - 1), pl = 46, pb = 22;
  const x = i => pl + (W - pl - 10) * i / n, y = v => (H - pb) - (H - pb - 10) * v / max;
  const step = Math.max(1, Math.floor(d.length / 400));
  let path = '';
  for (let i = 0; i < d.length; i += step) path += (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(d[i]).toFixed(1);
  const ticks = [0, max / 2 / 1.1, max / 1.1];
  svg.innerHTML = ticks.map(v => `<line x1="${pl}" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" stroke-opacity=".12"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="currentColor" opacity=".6">${money(v)}</text>`).join('') +
    `<text x="${W - 10}" y="${H - 4}" text-anchor="end" font-size="12" fill="currentColor" opacity=".6">menit ${sim.t}</text>` +
    `<path d="${path}" fill="none" stroke="#e8590c" stroke-width="2.5"/>`;
}
const cro = new ResizeObserver(() => sim && chart());
cro.observe($('chart'));

// Interaksi
$('play').onclick = () => play(!timer);
$('stepb').onclick = () => { play(false); tick(); };
$('reset').onclick = () => { play(false); reset(); };
$('speed').onchange = () => { stepMs = +$('speed').value; if (timer) play(true); };
for (const id of ['mode', 'auction', 'learn', 'nResp', 'rate', 'thr', 'approval', 'seed']) {
  $(id).addEventListener('input', labels);
  $(id).addEventListener('change', () => { const was = !!timer; play(false); reset(); if (was) play(true); });
}
$('incs').onclick = e => {
  const ok = e.target.dataset.ok, no = e.target.dataset.no;
  if (!ok && !no) return;
  sim.ev = [];
  sim.approve(+(ok || no), !!ok);
  for (const ev of sim.ev) if (ev.type === 'log') logLines.unshift(ev);
  spawn(sim.ev); sim.ev = [];
  render();
};

// Eksperimen batch
function bars(title, rows, fmt, low) {
  const max = Math.max(...rows.map(r => r[1]), 1e-9);
  const best = low ? Math.min(...rows.map(r => r[1])) : Math.max(...rows.map(r => r[1]));
  return `<div class="panel"><h3>${title}</h3>${rows.map(([l, v]) => `<div class="hb"><span>${l}</span><span class="t"><i class="${v === best ? 'a' : ''}" style="width:${v / max * 100}%"></i></span><span class="v">${fmt(v)}</span></div>`).join('')}</div>`;
}
$('runExp').onclick = () => {
  const b = cfg(), seeds = [1, 2, 3, 4, 5], T = 720;
  $('expNote').textContent = 'Menghitung…';
  setTimeout(() => {
    const base = { nResp: b.nResp, rate: b.rate, thr: b.thr };
    const V = [['Terpusat', { mode: 'central' }], ['CNP first-price', { mode: 'cnp', auction: 'first' }], ['CNP Vickrey', { mode: 'cnp', auction: 'vickrey' }]]
      .map(([l, o]) => [l, SLG.runBatch(Object.assign({}, base, o), T, seeds)]);
    const thrs = [0.1, 0.2, 0.35, 0.6, 1, 1.5].map(t => [Math.round(t * 100) + '%', SLG.runBatch(Object.assign({}, base, { mode: 'cnp', auction: 'vickrey', thr: t }), T, seeds)]);
    const ns = [1, 2, 3, 4, 6, 8].map(n => [n + ' responder', SLG.runBatch(Object.assign({}, base, { mode: 'cnp', auction: 'vickrey', nResp: n }), T, seeds)]);
    const pick = (arr, k) => arr.map(([l, r]) => [l, r[k]]);
    $('exp').innerHTML =
      `<h3 style="margin:18px 0 8px">A. Mode alokasi dan jenis lelang <span class="note">(${b.nResp} responder, ${b.rate} insiden/jam, ambang ${Math.round(b.thr * 100)}%)</span></h3><div class="cmp">` +
      bars('Kerugian biaya', pick(V, 'loss'), money, 1) + bars('Waktu sampai tertangani', pick(V, 'mttr'), v => v.toFixed(1) + ' mnt', 1) +
      bars('Jumlah pesan', pick(V, 'msgs'), v => Math.round(v).toLocaleString('id-ID'), 1) + bars('Alokasi optimal', pick(V, 'eff'), v => Math.round(v * 100) + '%', 0) +
      bars('Total pembayaran lelang', pick(V.slice(1), 'pay'), v => v.toFixed(0), 1) + `</div>` +
      `<h3 style="margin:18px 0 8px">B. Ambang lonjakan biaya <span class="note">(CNP Vickrey)</span></h3><div class="cmp">` +
      bars('Alarm palsu', pick(thrs, 'fp'), v => v.toFixed(1), 1) + bars('Kerugian biaya', pick(thrs, 'loss'), money, 1) + bars('Terlewat sampai audit', pick(thrs, 'audit'), v => v.toFixed(1), 1) + `</div>` +
      `<h3 style="margin:18px 0 8px">C. Jumlah responder <span class="note">(CNP Vickrey)</span></h3><div class="cmp">` +
      bars('Kerugian biaya', pick(ns, 'loss'), money, 1) + bars('Waktu sampai tertangani', pick(ns, 'mttr'), v => v.toFixed(1) + ' mnt', 1) + bars('Jumlah pesan', pick(ns, 'msgs'), v => Math.round(v).toLocaleString('id-ID'), 1) + `</div>` +
      expLearn(base) +
      `<p class="note">Bar oranye = nilai terbaik. Rata-rata 5 seed × 720 menit. Karena seed dunia sama, setiap konfigurasi menghadapi rangkaian insiden yang identik.</p>`;
    $('expNote').textContent = 'Selesai.';
  }, 30);
};

function expLearn(base) {
  const T = 720, seeds = [1, 2, 3, 4, 5], rows = [];
  for (const auc of ['first', 'vickrey']) {
    const name = auc === 'first' ? 'First-price' : 'Vickrey';
    rows.push([name + ' tetap', SLG.runBatch(Object.assign({}, base, { mode: 'cnp', auction: auc }), T, seeds)]);
    for (const L of ['ql', 'sarsa']) {
      const b = Object.assign({}, base, { mode: 'cnp', auction: auc, learn: L, gamma: 0.5, alpha: 0.1 });
      const tr = SLG.train(b, 300, T, 1000);
      rows.push([name + (L === 'ql' ? ' + Q-Learning' : ' + SARSA'), SLG.evalLearned(b, tr.Q, T, seeds)]);
    }
  }
  const pick = k => rows.map(([l, r]) => [l, r[k]]);
  return `<h3 style="margin:18px 0 8px">E. Responder yang belajar menawar <span class="note">(300 episode latihan, lalu diuji tanpa eksplorasi)</span></h3><div class="cmp">` +
    bars('Rata-rata markup tawaran', pick('markup'), v => Math.round(v * 100) + '%', 1) + bars('Alokasi optimal', pick('eff'), v => Math.round(v * 100) + '%', 0) +
    bars('Total pembayaran lelang', pick('pay'), v => v.toFixed(0), 1) + bars('Kerugian biaya', pick('loss'), money, 1) + `</div>`;
}

labels();
reset();
}
