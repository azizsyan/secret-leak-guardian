/* Secret & Cloud Cost Leak Guardian — mesin simulasi multi-agen.
   1 tick = 1 menit simulasi. Semua data sintetis, tidak ada layanan cloud sungguhan.
   Dapat dipakai di browser (window.SLG) maupun Node (module.exports). */
(function (G) {
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(r) { return Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r()); }

  const PROJECTS = [
    { id: 'web-toko', env: 'prod', shared: true, base: 3.2 },
    { id: 'ml-training', env: 'dev', shared: false, base: 1.4 },
    { id: 'api-tugas-akhir', env: 'dev', shared: false, base: 0.6 },
    { id: 'data-pipeline', env: 'prod', shared: true, base: 2.4 },
    { id: 'chatbot-kampus', env: 'dev', shared: true, base: 0.9 },
    { id: 'lab-notebook', env: 'dev', shared: false, base: 1.1 }
  ];
  const SECRETS = [
    { k: 'AWS access key', pat: 'AKIA', work: 5 },
    { k: 'OpenAI API key', pat: 'sk-proj-', work: 3 },
    { k: 'DB credential', pat: 'postgres://', work: 6 },
    { k: 'GCP service account', pat: '"private_key"', work: 5 }
  ];
  const FILES = ['config.py', '.env', 'app/settings.js', 'notebook.ipynb', 'docker-compose.yml', 'README.md', 'src/db.ts', 'train.py'];
  const AUTHORS = ['dinda', 'raka', 'sari', 'bima', 'ayu', 'fajar'];
  // Pilihan markup tawaran untuk responder yang belajar (aksi RL)
  const MARKUPS = [0, 0.1, 0.2, 0.3, 0.5, 0.7];
  const N_STATE = 8; // 4 tingkat beban antrean x 2 (cocok/tidak dengan keahlian)

  class Sim {
    constructor(cfg) {
      this.c = Object.assign({ seed: 7, nResp: 4, rate: 8, auction: 'vickrey', mode: 'cnp', thr: 0.35, approval: 'auto', maxQueue: 2,
        learn: 'none', alpha: 0.1, gamma: 0.9, eps: 0.1, Q: null }, cfg || {});
      this.w = rng(this.c.seed);            // dunia: kejadian, noise biaya
      this.x = rng(this.c.seed * 7919 + 3); // keputusan sampingan
      this.lr = rng(this.c.seed * 104729 + 11); // eksplorasi agen yang belajar
      const rr = rng(this.c.seed * 31 + 5); // profil responder (sama di semua mode)
      this.resp = [];
      for (let i = 0; i < this.c.nResp; i++) {
        this.resp.push({ id: 'R' + (i + 1), sk: { secret: +(0.6 + rr() * 0.9).toFixed(2), cloud: +(0.6 + rr() * 0.9).toFixed(2) },
          markup: +(0.1 + rr() * 0.6).toFixed(2), q: [], cur: null, prog: 0, done: 0, earn: 0, busyTicks: 0 });
      }
      // Q-table per responder; bisa dioper dari luar supaya pembelajaran berlanjut antar episode
      if (this.c.learn !== 'none') {
        this.Q = this.c.Q || {};
        for (const r of this.resp) {
          if (!this.Q[r.id]) this.Q[r.id] = Array.from({ length: N_STATE }, () => MARKUPS.map(() => 0));
          r.pend = null; r.lastA = 0;
        }
      }
      this.L = { profit: 0, bids: 0, mkSum: 0 };
      this.proj = PROJECTS.map(p => Object.assign({}, p, { cost: p.base, over: 0, spike: 0, spikeAmt: 0 }));
      this.t = 0; this.inc = []; this.src = []; this.nid = 1; this.nsrc = 1;
      this.m = { msgs: 0, loss: 0, fp: 0, resolved: 0, ttr: [], replan: 0, awards: 0, effOk: 0, pay: 0, approvals: 0, audit: 0, rejected: 0, noBid: 0 };
      this.lossHist = [0]; this.ev = []; this.commits = [];
    }

    // ---------- util ----------
    log(who, text, cls) { this.ev.push({ type: 'log', t: this.t, who, text, cls: cls || '' }); }
    msg(from, to, kind, n) { this.m.msgs += (n || 1); this.ev.push({ type: 'msg', from, to, kind }); }
    R(id) { return this.resp.find(r => r.id === id); }
    I(id) { return this.inc.find(i => i.id === id); }
    skillFor(inc) { return inc.skill === 'cloud' ? 'cloud' : 'secret'; }
    load(r) { // sisa pekerjaan (menit) agen ini
      let w = 0;
      if (r.cur) { const c = this.I(r.cur); w += Math.max(0, c.work - r.prog) / r.sk[this.skillFor(c)]; }
      for (const id of r.q) { const c = this.I(id); w += c.work / r.sk[this.skillFor(c)]; }
      return w;
    }
    trueCost(r, inc) { return this.load(r) + inc.work / r.sk[this.skillFor(inc)]; }
    full(r) { return r.q.length + (r.cur ? 1 : 0) >= this.c.maxQueue + 1; }
    srcRate(s) {
      if (!s.active) return 0;
      if (s.kind === 'idle') return s.rate;
      if (this.t < s.exploitAt || !s.exploitable) return 0;
      return Math.min(25, 1.5 + 0.6 * (this.t - s.exploitAt));
    }
    open(inc) { return !['selesai', 'palsu', 'replan'].includes(inc.status); }

    // ---------- 1. Lingkungan ----------
    world() {
      const w = this.w;
      if (w() < this.c.rate / 60) {
        const p = this.proj[Math.floor(w() * this.proj.length)];
        const s = { id: this.nsrc++, proj: p.id, start: this.t, active: true, detected: false };
        if (w() < 0.55) {
          const sec = SECRETS[Math.floor(w() * SECRETS.length)];
          Object.assign(s, { kind: 'leak', sec, exploitAt: this.t + 3 + Math.floor(w() * 10), exploitable: w() < 0.8,
            related: w() < 0.3, hidden: w() < 0.12, delay: 3 + Math.floor(w() * 10) });
          const author = AUTHORS[Math.floor(w() * AUTHORS.length)], file = FILES[Math.floor(w() * FILES.length)];
          this.commits.push({ t: this.t, proj: p.id, author, file, leak: sec.pat, hidden: s.hidden, src: s.id });
        } else {
          Object.assign(s, { kind: 'idle', rate: +(0.3 + w() * 2.2).toFixed(2), gpu: w() < 0.6, delay: 3 + Math.floor(w() * 10), related: false });
          this.log('Dunia', `instance ${s.gpu ? 'GPU' : 'VM'} di ${p.id} lupa dimatikan ($${s.rate.toFixed(2)}/menit)`, 'world');
        }
        this.src.push(s);
      }
      // commit biasa (latar) dan kemungkinan contoh key palsu
      if (w() < 0.5) {
        const p = this.proj[Math.floor(w() * this.proj.length)];
        const fake = w() < 0.03;
        this.commits.push({ t: this.t, proj: p.id, author: AUTHORS[Math.floor(w() * AUTHORS.length)], file: FILES[Math.floor(w() * FILES.length)], leak: fake ? 'AKIAIOSFODNN7EXAMPLE' : null, fake });
      }
      if (this.commits.length > 40) this.commits.splice(0, this.commits.length - 40);
      // biaya per proyek
      for (const p of this.proj) {
        if (p.spike > 0) p.spike--; else if (w() < 0.004) { p.spike = 10 + Math.floor(w() * 30); p.spikeAmt = p.base * (0.4 + w() * 0.8); }
        const noise = gauss(w) * 0.12 * p.base;
        let c = p.base + noise + (p.spike > 0 ? p.spikeAmt : 0);
        for (const s of this.src) if (s.proj === p.id) c += this.srcRate(s);
        p.cost = Math.max(0, c);
      }
      let lossNow = 0;
      for (const s of this.src) lossNow += this.srcRate(s);
      this.m.loss += lossNow;
      this.lossHist.push(this.m.loss);
    }

    // ---------- 2. Agen pendeteksi ----------
    newIncident(o) {
      const p = this.proj.find(q => q.id === o.proj);
      const inc = Object.assign({ id: this.nid++, t0: this.t, status: 'baru', resp: null, bids: [] }, o);
      const kind = inc.kind === 'fp' ? inc.as : inc.kind;
      inc.skill = kind === 'idle' ? 'cloud' : 'secret';
      inc.work = inc.kind === 'related' ? 6 : inc.kind === 'fp' ? 2 : kind === 'idle' ? 3 : inc.sec.work;
      inc.prio = inc.kind === 'related' ? 4 : kind === 'leak' ? (inc.exploited ? 3 : 2) : 1;
      inc.needAppr = (kind === 'leak' || inc.kind === 'related') ? p.shared : p.env === 'prod';
      const s = this.src.find(z => z.id === inc.src);
      inc.delay = s ? s.delay : 3 + Math.floor(this.x() * 10);
      this.inc.push(inc);
      return inc;
    }
    scanner() {
      for (const cm of this.commits) {
        if (cm.scanned) continue;
        cm.scanned = true;
        if (!cm.leak) continue;
        if (cm.hidden) { this.log('Scanner', `commit ${cm.author}@${cm.proj}/${cm.file} lolos (secret tersamar)`, 'miss'); continue; }
        const s = cm.src ? this.src.find(z => z.id === cm.src) : null;
        if (s) s.detected = true;
        const inc = this.newIncident(s ? { kind: 'leak', proj: cm.proj, src: s.id, sec: s.sec, by: 'Scanner', occur: s.start, exploited: this.t >= s.exploitAt && s.exploitable }
          : { kind: 'fp', as: 'leak', proj: cm.proj, src: null, sec: SECRETS[0], by: 'Scanner', occur: this.t });
        this.log('Scanner', `pola ${cm.leak} di ${cm.proj}/${cm.file} → insiden #${inc.id}`, 'alert');
        this.msg('scan', 'coord', 'alert');
      }
    }
    billing() {
      for (const p of this.proj) {
        const ratio = (p.cost - p.base) / p.base;
        p.over = ratio > this.c.thr ? p.over + 1 : 0;
        if (p.over < 2 || this.t < (p.mute || 0)) continue;
        if (this.inc.some(i => i.proj === p.id && this.open(i))) continue;
        const s = this.src.find(z => z.proj === p.id && z.active && !z.detected && this.srcRate(z) > 0);
        let inc;
        if (s) {
          s.detected = true;
          inc = this.newIncident({ kind: s.kind, proj: p.id, src: s.id, sec: s.sec, by: 'Billing', occur: s.start, exploited: s.kind === 'leak' });
        } else {
          inc = this.newIncident({ kind: 'fp', as: 'idle', proj: p.id, src: null, by: 'Billing', occur: this.t });
        }
        p.over = 0;
        this.log('Billing', `biaya ${p.id} +${Math.round(ratio * 100)}% di atas baseline → insiden #${inc.id}`, 'alert');
        this.msg('bill', 'coord', 'alert');
      }
      // audit harian: sumber yang tidak terdeteksi > 240 menit
      for (const s of this.src) {
        if (s.active && !s.detected && this.t - s.start >= 240) {
          s.detected = true; this.m.audit++;
          const inc = this.newIncident({ kind: s.kind, proj: s.proj, src: s.id, sec: s.sec, by: 'Audit', occur: s.start, exploited: s.kind === 'leak' && this.t >= s.exploitAt });
          this.log('Audit', `audit harian menemukan ${s.kind === 'idle' ? 'instance idle' : 'key bocor'} di ${s.proj} (terlewat 4 jam) → #${inc.id}`, 'miss');
          this.msg('bill', 'coord', 'alert');
        }
      }
    }

    // ---------- 3. Human approval ----------
    approve(id, yes) {
      const inc = this.I(id);
      if (!inc || inc.status !== 'izin') return;
      this.msg('human', 'coord', yes ? 'appr' : 'deny');
      if (yes) { inc.status = 'siap'; this.m.approvals++; this.log('Manusia', `menyetujui tindakan insiden #${id}`, 'human'); }
      else {
        inc.status = 'ditolak'; inc.ownerAt = this.t + 45; this.m.rejected++;
        this.log('Manusia', `menolak tindakan otomatis #${id}; pemilik menangani manual (±45 menit)`, 'human');
      }
    }

    // ---------- 4. Coordinator: CNP atau terpusat ----------
    coordinator() {
      for (const inc of this.inc) {
        if (inc.status === 'baru') {
          if (inc.needAppr) {
            inc.status = 'izin'; inc.apprAt = this.t + inc.delay;
            this.msg('coord', 'human', 'req');
            this.log('Coordinator', `#${inc.id} menyentuh ${this.proj.find(p => p.id === inc.proj).env === 'prod' ? 'production' : 'kredensial bersama'}: minta izin manusia`, 'human');
          } else inc.status = 'siap';
        }
        if (inc.status === 'izin' && this.c.approval === 'auto' && this.t >= inc.apprAt) this.approve(inc.id, true);
        if (inc.status === 'ditolak' && this.t >= inc.ownerAt) {
          const s = this.src.find(z => z.id === inc.src);
          if (s) { s.active = false; this.m.ttr.push(this.t - s.start); this.m.resolved++; }
          else this.m.fp++;
          inc.status = inc.src ? 'selesai' : 'palsu'; inc.tEnd = this.t;
          this.log('Pemilik', `#${inc.id} ditangani manual oleh pemilik proyek`, 'human');
        }
      }
      if (this.c.mode === 'central') {
        for (const r of this.resp) this.msg(r.id, 'coord', 'status');
      }
      const ready = this.inc.filter(i => i.status === 'siap').sort((a, b) => b.prio - a.prio || a.id - b.id);
      for (const inc of ready) {
        if (this.c.mode === 'central') this.assignCentral(inc); else this.auction(inc);
      }
    }
    assignCentral(inc) {
      const avail = this.resp.filter(r => !this.full(r));
      if (!avail.length) { this.m.noBid++; return; }
      const costs = avail.map(r => ({ r, c: this.trueCost(r, inc) })).sort((a, b) => a.c - b.c);
      const best = costs[0];
      inc.bids = costs.map(b => ({ id: b.r.id, bid: +b.c.toFixed(1), cost: +b.c.toFixed(1) }));
      this.give(inc, best.r, 0);
      this.m.effOk++;
      this.msg('coord', best.r.id, 'assign');
      this.log('Coordinator', `[terpusat] #${inc.id} → ${best.r.id} (biaya ${best.c.toFixed(1)} menit, dari status semua agen)`, 'award');
    }
    // ---------- Pembelajaran responder (Q-Learning / SARSA) ----------
    state(r, inc) {
      const lv = Math.min(3, Math.floor(this.load(r) / 4));
      const good = r.sk[this.skillFor(inc)] >= 1 ? 1 : 0;
      return lv * 2 + good;
    }
    pick(q) { // epsilon-greedy
      if (this.lr() < this.c.eps) return Math.floor(this.lr() * MARKUPS.length);
      let b = 0; for (let a = 1; a < q.length; a++) if (q[a] > q[b]) b = a;
      return b;
    }
    // dipanggil setiap kali responder akan menawar: tutup transisi sebelumnya lalu pilih aksi baru
    learnStep(r, s2) {
      const Q = this.Q[r.id], a2 = this.pick(Q[s2]);
      if (r.pend) {
        const { s, a, rew } = r.pend, c = this.c;
        const next = c.learn === 'sarsa' ? Q[s2][a2] : Math.max(...Q[s2]);
        Q[s][a] += c.alpha * (rew + c.gamma * next - Q[s][a]);
      }
      r.pend = { s: s2, a: a2, rew: 0 };
      r.lastA = a2;
      return MARKUPS[a2];
    }

    auction(inc) {
      const n = this.resp.length;
      this.msg('coord', '*', 'cfp', n);
      const props = [];
      for (const r of this.resp) {
        if (this.full(r)) { this.msg(r.id, 'coord', 'refuse'); continue; } // perbaikan bug: agen penuh menolak
        const cost = this.trueCost(r, inc);
        let mk;
        if (this.c.learn !== 'none') mk = this.learnStep(r, this.state(r, inc));
        else mk = this.c.auction === 'first' ? r.markup : 0;
        const bid = cost * (1 + mk);
        this.L.bids++; this.L.mkSum += mk;
        props.push({ r, cost, bid });
        this.msg(r.id, 'coord', 'bid');
      }
      inc.bids = props.map(p => ({ id: p.r.id, bid: +p.bid.toFixed(1), cost: +p.cost.toFixed(1) }));
      if (!props.length) { this.m.noBid++; this.log('Coordinator', `CFP #${inc.id}: semua responder penuh, lelang diulang menit berikutnya`, 'miss'); return; }
      props.sort((a, b) => a.bid - b.bid);
      const win = props[0];
      const pay = this.c.auction === 'first' ? win.bid : (props[1] ? props[1].bid : win.bid);
      const minCost = Math.min(...props.map(p => p.cost));
      if (win.cost <= minCost + 1e-9) this.m.effOk++;
      // cek ulang kelayakan pemenang sebelum award (pelajaran dari SwarmOS)
      if (this.full(win.r)) return;
      this.give(inc, win.r, pay);
      // imbalan: keuntungan = bayaran - biaya sebenarnya (yang kalah dapat 0)
      const profit = pay - win.cost;
      this.L.profit += profit;
      if (this.c.learn !== 'none' && win.r.pend) win.r.pend.rew = profit;
      this.msg('coord', win.r.id, 'accept');
      for (const p of props.slice(1)) this.msg('coord', p.r.id, 'reject');
      this.log('Coordinator', `CFP #${inc.id} (${inc.kind === 'related' ? 'token terkait' : inc.kind === 'fp' ? inc.as : inc.kind}, prio ${inc.prio}): ` +
        props.map(p => `${p.r.id}=${p.bid.toFixed(1)}`).join(' ') + ` → ${win.r.id} menang, bayar ${pay.toFixed(1)}`, 'award');
    }
    give(inc, r, pay) {
      inc.resp = r.id; inc.status = 'antre'; inc.pay = pay;
      r.q.push(inc.id); r.earn += pay; this.m.pay += pay; this.m.awards++;
    }

    // ---------- 5. Responder bekerja ----------
    responders() {
      for (const r of this.resp) {
        if (!r.cur && r.q.length) { r.cur = r.q.shift(); r.prog = 0; this.I(r.cur).status = 'proses'; }
        if (!r.cur) continue;
        r.busyTicks++;
        const inc = this.I(r.cur);
        r.prog += r.sk[this.skillFor(inc)];
        if (r.prog >= inc.work) {
          r.done++; r.cur = null; r.prog = 0;
          inc.status = 'verif'; inc.verAt = this.t + 2;
          this.msg(r.id, 'coord', 'done');
          const s = this.src.find(z => z.id === inc.src);
          const act = inc.kind === 'related' ? 'melacak service terkait & mencabut token kedua' :
            (inc.kind === 'idle' || inc.as === 'idle') ? 'menghentikan instance + snapshot' : 'menonaktifkan key + membuat PR rotasi';
          this.log(r.id, `#${inc.id}: ${act}`, 'done');
          if (s) {
            if (s.kind === 'leak' && s.related && !s.relatedUsed && s.exploitable && this.t >= s.exploitAt) { s.relatedUsed = true; inc.replan = true; }
            else s.active = false;
          }
        }
      }
    }

    // ---------- 6. Evaluasi & re-plan ----------
    verify() {
      for (const inc of this.inc) {
        if (inc.status !== 'verif' || this.t < inc.verAt) continue;
        this.msg('bill', 'coord', 'verify');
        inc.tEnd = this.t;
        if (inc.kind === 'fp') {
          inc.status = 'palsu'; this.m.fp++;
          const p = this.proj.find(q => q.id === inc.proj);
          if (inc.by === 'Billing' && p.spike > 0) p.mute = this.t + p.spike; 
          this.log('Billing', `cek ulang #${inc.id}: tidak ada kebocoran nyata (alarm palsu)`, 'miss'); continue; }
        const s = this.src.find(z => z.id === inc.src);
        if (inc.replan) {
          inc.status = 'replan'; this.m.replan++;
          const n = this.newIncident({ kind: 'related', proj: inc.proj, src: s.id, sec: s.sec, by: 'Re-plan', occur: s.start, exploited: true, parent: inc.id });
          this.log('Billing', `cek ulang #${inc.id}: akses tidak sah masih muncul dari token lain → lelang ulang #${n.id} prioritas 4`, 'alert');
        } else {
          inc.status = 'selesai'; this.m.resolved++; this.m.ttr.push(this.t - inc.occur);
          this.log('Billing', `cek ulang #${inc.id}: biaya kembali normal ✓`, 'ok');
        }
      }
    }

    step() {
      this.ev = [];
      this.t++;
      this.world();
      this.scanner();
      this.billing();
      this.coordinator();
      this.responders();
      this.verify();
      return this.ev;
    }

    summary() {
      const ttr = this.m.ttr, n = ttr.length;
      const util = this.resp.reduce((a, r) => a + r.busyTicks, 0) / Math.max(1, this.resp.length * this.t);
      return {
        loss: this.m.loss, resolved: this.m.resolved, mttr: n ? ttr.reduce((a, b) => a + b, 0) / n : 0,
        fp: this.m.fp, msgs: this.m.msgs, replan: this.m.replan, eff: this.m.awards ? this.m.effOk / this.m.awards : 1,
        pay: this.m.pay, audit: this.m.audit, util, open: this.inc.filter(i => this.open(i)).length,
        profit: this.L.profit, markup: this.L.bids ? this.L.mkSum / this.L.bids : 0
      };
    }
  }

  function runBatch(base, ticks, seeds) {
    const acc = {};
    for (const sd of seeds) {
      const s = new Sim(Object.assign({}, base, { seed: sd, approval: 'auto' }));
      for (let i = 0; i < ticks; i++) s.step();
      const r = s.summary();
      for (const k in r) acc[k] = (acc[k] || 0) + r[k] / seeds.length;
    }
    return acc;
  }

  // Latih responder selama beberapa episode (1 episode = 1 run 720 menit, seed berbeda),
  // epsilon turun dari 1 ke 0.05. Mengembalikan Q-table dan kurva belajar per episode.
  function train(base, episodes, ticks, seed0) {
    const Q = {}, curve = [];
    for (let e = 0; e < episodes; e++) {
      const eps = Math.max(0.05, 1 - e / (episodes * 0.7));
      const s = new Sim(Object.assign({}, base, { seed: (seed0 || 1000) + e, approval: 'auto', Q, eps }));
      for (let i = 0; i < ticks; i++) s.step();
      const r = s.summary();
      curve.push({ ep: e + 1, eps, markup: r.markup, eff: r.eff, profit: r.profit, loss: r.loss });
    }
    return { Q, curve };
  }
  // Evaluasi Q-table hasil latihan tanpa eksplorasi pada seed uji (sama dengan eksperimen lain)
  function evalLearned(base, Q, ticks, seeds) {
    const copy = JSON.parse(JSON.stringify(Q));
    return runBatch(Object.assign({}, base, { Q: copy, eps: 0, alpha: 0 }), ticks, seeds);
  }
  // Kebijakan hasil belajar dalam bentuk tabel: markup terbaik per state
  function policy(Q) {
    const out = {};
    for (const id in Q) out[id] = Q[id].map(q => MARKUPS[q.indexOf(Math.max(...q))]);
    return out;
  }

  const api = { Sim, runBatch, train, evalLearned, policy, PROJECTS, SECRETS, MARKUPS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else G.SLG = api;
})(typeof window !== 'undefined' ? window : globalThis);
