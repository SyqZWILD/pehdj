/* PehDJ background worker: waveform, BPM, key, stem separation and the built-in demo tracks. */
if (typeof document === 'undefined') {
  const tick = () => new Promise(r => setTimeout(r));
  const slots = {};                                    // per deck: { seq, L, R, sr }

  /* ---- FFT (in-place, radix 2) ---- */
  const plans = {};
  const plan = n => plans[n] || (plans[n] = (() => {
    const rev = new Uint32Array(n), c = new Float32Array(n / 2), s = new Float32Array(n / 2), b = Math.log2(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let j = 0; j < b; j++) r |= ((i >> j) & 1) << (b - 1 - j); rev[i] = r; }
    for (let i = 0; i < n / 2; i++) { c[i] = Math.cos(2 * Math.PI * i / n); s[i] = -Math.sin(2 * Math.PI * i / n); }
    return { rev, c, s };
  })());
  function fft(re, im) {
    const n = re.length, { rev, c, s } = plan(n);
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let sz = 2; sz <= n; sz <<= 1) {
      const hf = sz >> 1, st = n / sz;
      for (let i = 0; i < n; i += sz) for (let j = 0, k = 0; j < hf; j++, k += st) {
        const a = i + j, b = a + hf, wr = c[k], wi = s[k], xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }

  /* ---- waveform + loudness + onset curves ---- */
  const PR = 150, OR = 200;                            // peaks and onset values per second
  async function wave(L, R, sr, alive) {
    const n = L.length, hop = sr / PR, m = Math.ceil(n / hop), pk = new Uint8Array(m * 4);
    const oh = sr / OR, om = Math.ceil(n / oh), eL = new Float32Array(om), eH = new Float32Array(om);
    const a1 = 1 - Math.exp(-2 * Math.PI * 180 / sr), a2 = 1 - Math.exp(-2 * Math.PI * 2600 / sr);
    let l1 = 0, l2 = 0, h1 = 0, h2 = 0, i = 0, first = -1, last = 0;
    const blocks = new Float32Array(Math.ceil(n / (sr * .4)) + 1);
    for (let x = 0; x < m; x++) {
      const end = Math.min(n, Math.floor((x + 1) * hop)); let pl = 0, pm = 0, ph = 0, pa = 0;
      for (; i < end; i++) {
        const v = (L[i] + R[i]) / 65536;
        l1 += (v - l1) * a1; l2 += (l1 - l2) * a1; h1 += (v - h1) * a2; h2 += (h1 - h2) * a2;
        const lo = Math.abs(l2), hi = Math.abs(v - h1), mi = Math.abs(h2 - l2), av = Math.abs(v);
        if (lo > pl) pl = lo; if (hi > ph) ph = hi; if (mi > pm) pm = mi; if (av > pa) pa = av;
        const o = (i / oh) | 0; eL[o] += lo * lo; eH[o] += hi * hi + mi * mi * .5; blocks[(i / (sr * .4)) | 0] += v * v;
      }
      if (pa > .012) { if (first < 0) first = x * hop; last = (x + 1) * hop; }
      pk[x * 4] = Math.min(255, pl * 290); pk[x * 4 + 1] = Math.min(255, pm * 300); pk[x * 4 + 2] = Math.min(255, ph * 340); pk[x * 4 + 3] = Math.min(255, pa * 255);
      if (x % 6000 === 0) { await tick(); if (!alive()) return null; }
    }
    const b = [...blocks].map(v => v / (sr * .4)).filter(v => v > 1e-5).sort((p, q) => p - q);
    const loud = b.length ? Math.sqrt(b.slice(b.length >> 1).reduce((s, v) => s + v, 0) / (b.length - (b.length >> 1))) : .1;
    const gain = Math.max(.5, Math.min(2, .19 / loud));
    return { pk, eL, eH, first: Math.max(0, first), last: last || n, gain };
  }

  /* ---- tempo: autocorrelation picks the octave, folding refines tempo and phase ---- */
  function tempo(eL, eH, n, sr) {
    const N = eL.length; if (N < OR * 6) return null;
    const o = new Float32Array(N), lo = new Float32Array(N); let pl = 0, ph = 0;
    for (let i = 0; i < N; i++) { const a = Math.log(1 + 300 * eL[i]), b = Math.log(1 + 300 * eH[i]); lo[i] = Math.max(0, a - pl); o[i] = lo[i] * 1.4 + Math.max(0, b - ph); pl += (a - pl) * .5; ph += (b - ph) * .5; }
    const w = OR >> 1; let sum = 0; const f = new Float32Array(N);
    for (let i = -w; i < N; i++) { if (i + w < N) sum += o[i + w]; if (i - w - 1 >= 0) sum -= o[i - w - 1]; if (i >= 0) f[i] = Math.max(0, o[i] - sum / (2 * w + 1)); }
    const ac = lag => { const j = Math.floor(lag), fr = lag - j; let s = 0; const e = Math.min(N - j - 2, OR * 150); for (let i = 0; i < e; i++) s += f[i] * (f[i + j] * (1 - fr) + f[i + j + 1] * fr); return e > 0 ? s / e : 0; };
    const z = ac(0) || 1; let best = 0, bb = 120;
    for (let bpm = 62; bpm < 190; bpm += .5) {
      const lag = 60 * OR / bpm, s = (ac(lag) + .6 * ac(lag * 2) + .5 * ac(lag * 4) + .25 * ac(lag / 2)) / z * Math.exp(-.5 * (Math.log2(bpm / 118) / .75) ** 2);
      if (s > best) { best = s; bb = bpm; }
    }
    const fold = (bpm, src) => {
      const P = 60 * OR / bpm, Q = 64, h = new Float32Array(Q);
      for (let i = 0; i < N; i++) if (src[i] > 0) { const x = (i / P % 1) * Q, j = x | 0, fr = x - j; h[j] += src[i] * (1 - fr); h[(j + 1) % Q] += src[i] * fr; }
      let m = 0, mi = 0; for (let j = 0; j < Q; j++) { const v = h[(j + Q - 1) % Q] * .6 + h[j] + h[(j + 1) % Q] * .6; if (v > m) { m = v; mi = j; } }
      const A = h[(mi + Q - 1) % Q], B = h[mi], C = h[(mi + 1) % Q], den = A + B + C || 1;
      return [m, (mi + (C - A) / den) / Q * P];
    };
    let m = -1, b2 = bb;
    for (let b = bb - 1.2; b <= bb + 1.2; b += .02) { const s = fold(b, f)[0]; if (s > m) { m = s; b2 = b; } }
    const r = Math.round(b2); if (Math.abs(b2 - r) < .06 && fold(r, f)[0] > m * .97) b2 = r;
    let ph0 = fold(b2, f)[1]; const P = 60 * OR / b2;
    let bs = -1, bk = 0;                               // which of four beats carries the bar
    for (let k = 0; k < 4; k++) { let s = 0; for (let i = ph0 + k * P; i < N - 2; i += 4 * P) { const j = Math.round(i); s += Math.max(lo[j] || 0, lo[j + 1] || 0, lo[j - 1] || 0); } if (s > bs * 1.04) { bs = s; bk = k; } }
    return { bpm: Math.round(b2 * 100) / 100, anchor: Math.round((ph0 + bk * P) * sr / OR), conf: best };
  }

  /* ---- musical key ---- */
  const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  async function key(L, R, sr, alive) {
    const dec = 4, F = 8192, n = Math.floor(L.length / dec), re = new Float32Array(F), im = new Float32Array(F), ch = new Float64Array(12);
    const map = new Int8Array(F / 2).fill(-1);
    for (let k = 1; k < F / 2; k++) { const f = k * sr / dec / F; if (f > 100 && f < 1800) map[k] = ((Math.round(12 * Math.log2(f / 440)) + 9) % 12 + 12) % 12; }
    const hop = Math.max(F, Math.floor(n / 260)); let c = 0;
    for (let s = 0; s + F < n; s += hop) {
      for (let i = 0; i < F; i++) { const j = (s + i) * dec; re[i] = (L[j] + R[j] + L[j + 1] + R[j + 1] + L[j + 2] + R[j + 2] + L[j + 3] + R[j + 3]) * (.5 - .5 * Math.cos(2 * Math.PI * i / F)); im[i] = 0; }
      fft(re, im); const v = new Float64Array(12); let t = 0;
      for (let k = 2; k < F / 2 - 1; k++) if (map[k] >= 0) { const a = Math.hypot(re[k], im[k]); if (a > Math.hypot(re[k - 1], im[k - 1]) && a > Math.hypot(re[k + 1], im[k + 1])) { const q = Math.sqrt(a); v[map[k]] += q; t += q; } }
      if (t) for (let i = 0; i < 12; i++) ch[i] += v[i] / t;
      if (++c % 20 === 0) { await tick(); if (!alive()) return null; }
    }
    const corr = (p, r) => { let ma = 0, mb = 0; for (let i = 0; i < 12; i++) { ma += ch[i]; mb += p[i]; } ma /= 12; mb /= 12; let s = 0, a = 0, b = 0; for (let i = 0; i < 12; i++) { const x = ch[(i + r) % 12] - ma, y = p[i] - mb; s += x * y; a += x * x; b += y * y; } return s / Math.sqrt(a * b || 1); };
    let best = -2, res = 0; for (let r = 0; r < 12; r++) { const a = corr(MAJ, r), b = corr(MIN, r); if (a > best) { best = a; res = r; } if (b > best) { best = b; res = r + 12; } }
    return best > -1.5 && c ? res : null;             // 0-11 major C..B, 12-23 minor
  }

  async function analyze(m) {
    const { L, R, sr, d, seq } = m, alive = () => d < 0 || (slots[d] && slots[d].seq === seq);
    if (d >= 0) slots[d] = { L, R, sr, seq };
    const w = await wave(L, R, sr, alive); if (!w) return;
    postMessage({ t: 'wave', d, seq, pk: d < 0 ? null : w.pk, first: w.first, last: w.last, gain: w.gain });
    await tick(); const b = m.skipBeat ? null : tempo(w.eL, w.eH, L.length, sr); await tick(); if (!alive()) return;
    if (b) postMessage({ t: 'beat', d, seq, ...b });
    const k = await key(L, R, sr, alive); if (!alive()) return;
    postMessage({ t: 'done', d, seq, key: k, bpm: b && b.bpm, anchor: b && b.anchor, gain: w.gain, first: w.first, last: w.last, len: L.length, sr });
  }

  /* ---- stems: centre extraction for the voice, spectral shape for drums, low band for bass ---- */
  async function stems(d, seq, from) {
    const S = slots[d]; if (!S || S.seq !== seq) return;
    const { L, R, sr } = S, N = 4096, H = 1024, K = N / 2 + 1, T = 9, C = 4, total = L.length, win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = Math.sqrt(.5 - .5 * Math.cos(2 * Math.PI * i / N));
    const hz = k => k * sr / N, ss = (x, a, b) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
    const vb = new Float32Array(K), bb = new Float32Array(K);
    for (let k = 0; k < K; k++) { const f = hz(k); vb[k] = ss(f, 110, 190) * (1 - ss(f, 9000, 13000) * .7); bb[k] = 1 - ss(f, 170, 260); }
    const alive = () => slots[d] && slots[d].seq === seq; let done = 0;
    const run = async (a, b) => {
      a = Math.max(0, Math.floor(a / H) * H);
      const ring = []; for (let i = 0; i < T; i++) ring.push({ lr: new Float32Array(K), li: new Float32Array(K), rr: new Float32Array(K), ri: new Float32Array(K), m: new Float32Array(K) });
      const hs = new Float32Array(K), re = new Float32Array(N), im = new Float32Array(N), cs = new Float32Array(K), pc = new Float32Array(K), pre = new Float32Array(K + 1);
      const CH = 48 * H, bV = new Float32Array(CH + N), bD = new Float32Array(CH + N), bB = new Float32Array(CH + N);
      const start = a - (N - H); let fr = 0, w = 0, at = start, lastYield = performance.now(); const sc = 1 / (2 * N);
      const out = (len) => {
        const cv = x => { const o = new Int16Array(len); for (let i = 0; i < len; i++) { const v = x[i]; o[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v; } x.copyWithin(0, len); x.fill(0, x.length - len); return o; };
        let v = cv(bV), dd = cv(bD), bs = cv(bB), p = at; const skip = Math.max(0, a - p); at += len; w -= len;
        if (skip >= len) return; if (skip) { v = v.slice(skip); dd = dd.slice(skip); bs = bs.slice(skip); p += skip; }
        done += v.length; postMessage({ t: 'stem', d, seq, at: p, V: v, D: dd, B: bs, pct: Math.min(1, done / total) }, [v.buffer, dd.buffer, bs.buffer]);
      };
      for (let s = start; s < b + C * H; s += H, fr++) {
        const q = ring[fr % T], old = q.m; for (let k = 0; k < K; k++) hs[k] -= old[k];
        for (let i = 0; i < N; i++) { const j = s + i; if (j >= 0 && j < total) { re[i] = L[j] * win[i]; im[i] = R[j] * win[i]; } else re[i] = im[i] = 0; }
        fft(re, im);
        for (let k = 0; k < K; k++) {
          const z = (N - k) & (N - 1), lr = .5 * (re[k] + re[z]), li = .5 * (im[k] - im[z]), rr = .5 * (im[k] + im[z]), ri = .5 * (re[z] - re[k]);
          q.lr[k] = lr; q.li[k] = li; q.rr[k] = rr; q.ri[k] = ri; const mg = Math.sqrt(lr * lr + li * li + rr * rr + ri * ri); q.m[k] = mg; hs[k] += mg;
        }
        if (fr >= C) {
          const c = ring[(fr - C) % T], cnt = Math.min(T, fr + 1);
          for (let k = 0; k < K; k++) { pre[k + 1] = pre[k] + c.m[k]; const den = c.lr[k] ** 2 + c.li[k] ** 2 + c.rr[k] ** 2 + c.ri[k] ** 2; cs[k] = den > 1 ? 2 * (c.lr[k] * c.rr[k] + c.li[k] * c.ri[k]) / den : 0; }
          for (let k = 0; k < K; k++) { const u = Math.max(0, k - 12), v = Math.min(K, k + 13), P = (pre[v] - pre[u]) / (v - u), Q = hs[k] / cnt; pc[k] = P * P / (P * P + Q * Q + 1); }
          re.fill(0); im.fill(0); const br = new Float32Array(N), bi = new Float32Array(N);
          for (let k = 0; k < K; k++) {
            const mr = .5 * (c.lr[k] + c.rr[k]), mi = .5 * (c.li[k] + c.ri[k]), z = (N - k) & (N - 1);
            const sim = (cs[k] * 2 + (cs[k - 1] ?? cs[k]) + (cs[k + 1] ?? cs[k])) / 4, dm = ss(pc[k], .5, .72) * ss(sim, .2, .6), hm = 1 - dm;
            const vm = hm * vb[k] * ss(sim, .5, .86), bm = hm * bb[k] * (1 - vb[k]) * ss(sim, .3, .7);
            const vr = mr * vm, vi = mi * vm, dr = mr * dm, di = mi * dm;   // pack voice + i*drums, conjugate for the inverse transform
            const ar = vr - di, ai = vi + dr, zr = vr + di, zi = dr - vi;
            re[k] = ar; im[k] = -ai; if (z !== k) { re[z] = zr; im[z] = -zi; }
            br[k] = mr * bm; bi[k] = -mi * bm; if (z !== k) { br[z] = mr * bm; bi[z] = mi * bm; }
          }
          fft(re, im); fft(br, bi);
          for (let i = 0; i < N; i++) { const g = win[i] * sc; bV[w + i] += re[i] * g; bD[w + i] -= im[i] * g; bB[w + i] += br[i] * g; }
          w += H; if (w >= CH) { out(CH); if (performance.now() - lastYield > 60) { await tick(); if (!alive()) return; lastYield = performance.now(); } }
        }
      }
      if (w > 0) out(w);
    };
    postMessage({ t: 'stemInit', d, seq });
    const p = Math.max(0, Math.min(total, from | 0) - 8192);
    await run(p, total); if (alive() && p > 0) await run(0, p);
    if (alive()) postMessage({ t: 'stemDone', d, seq });
  }

  /* ---- demo tracks (synthesised here, so nothing needs downloading) ---- */
  const mtof = n => 440 * Math.pow(2, (n - 69) / 12);
  function demo(n, sr) {
    const cfg = [{ bpm: 124, bars: 48, root: 57 }, { bpm: 118, bars: 48, root: 53 }, { bpm: 100, bars: 26, root: 60 }][n];
    const B = 60 / cfg.bpm * sr, len = Math.ceil(cfg.bars * 4 * B + sr * 1.5), L = new Float32Array(len), R = new Float32Array(len);
    const add = (at, dur, pan, fn) => { const s = Math.round(at), e = Math.min(len, s + Math.round(dur * sr)), gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4); for (let i = s; i < e; i++) { const v = fn((i - s) / sr); L[i] += v * gl; R[i] += v * gr; } };
    const kick = at => add(at, .32, 0, t => Math.sin(2 * Math.PI * (48 * t + 9 * (1 - Math.exp(-t * 28)))) * Math.exp(-t * 9) * .95);
    const hat = (at, v, p) => { let h = 0; add(at, .09, p, t => { const x = Math.random() * 2 - 1, y = x - h; h = x; return y * Math.exp(-t * 60) * v; }); };
    const clap = at => { let h = 0; add(at, .2, .05, t => { const x = Math.random() * 2 - 1; h += (x - h) * .45; return (x - h) * Math.exp(-t * 22) * .5; }); };
    const tone = (at, dur, note, v, pan, kind) => { const f = mtof(note); add(at, dur + .12, pan, t => { const e = Math.min(1, t * (kind === 'pad' ? 9 : 160)) * (t > dur ? Math.max(0, 1 - (t - dur) / .12) : 1), w = 2 * Math.PI * f * t; if (kind === 'bass') return (Math.sin(w) + .35 * Math.sin(2 * w)) * e * v; if (kind === 'pad') return (Math.sin(w) + .5 * Math.sin(2.004 * w) + .25 * Math.sin(3.01 * w)) * e * v; if (kind === 'lead') return (Math.sin(w + .004 * f / 5 * Math.sin(2 * Math.PI * 5.2 * t)) + .45 * Math.sin(2 * w) + .28 * Math.sin(3 * w) + .12 * Math.sin(4 * w)) * e * v * Math.exp(-t * .7); return (Math.sin(w) + .6 * Math.sin(2 * w) + .3 * Math.sin(4 * w)) * Math.exp(-t * 6) * e * v; }); };
    const chord = (at, dur, notes, v) => notes.forEach((x, i) => tone(at, dur, x, v, i % 2 ? .75 : -.75, 'pad'));
    let lyrics = null;
    if (n < 2) {
      const prog = n ? [[0, 4, 7], [-3, 0, 4], [5, 9, 12], [7, 11, 14]] : [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]], mel = n ? [12, 16, 19, 16, 14, 12, 16, 19] : [12, 15, 19, 15, 17, 14, 10, 12];
      for (let b = 0; b < cfg.bars; b++) {
        const t = b * 4 * B, c = prog[b % 4], brk = b >= 24 && b < 32, intro = b < 8, outro = b >= 40;
        for (let q = 0; q < 4; q++) {
          if (!brk) kick(t + q * B); if (q % 2 && !intro) clap(t + q * B);
          hat(t + (q + .5) * B, .34, .25); if (b >= 4) hat(t + (q + .25) * B, .13, -.4), hat(t + (q + .75) * B, .13, .4);
          if (b >= 8 && !outro) for (const o of n ? [0, .5] : [.5]) tone(t + (q + o) * B, .17, cfg.root - 24 + c[0] + (n && o ? 12 : 0), .5, 0, 'bass');
        }
        if (b >= 4 && !outro) chord(t, 3.7 * B / sr, c.map(x => cfg.root + x), .055);
        if (b >= 16 && !outro) for (let q = 0; q < 8; q++) if ((q * 3 + b) % 8 < 5) tone(t + q * .5 * B, .22, cfg.root + mel[(q + b * 3) % 8], brk ? .15 : .1, q % 2 ? .5 : -.5, 'pluck');
      }
    } else {
      const phrases = [[[0, 1], [2, 1], [4, 1], [0, 1]], [[4, 1], [5, 1], [7, 2]], [[7, .75], [9, .25], [7, .5], [5, .5], [4, 1], [0, 1]], [[0, 1], [-5, 1], [0, 2]]];
      const text = [[['Bru', 'der ', 'Ja', 'kob, '], ['schläfst ', 'du ', 'noch? '], ['Hörst ', 'du ', 'nicht ', 'die ', 'Glo', 'cken? '], ['Ding, ', 'dang, ', 'dong! ']],
        [['Are ', 'you ', 'sleep', 'ing, '], ['Bro', 'ther ', 'John? '], ['Mor', 'ning ', 'bells ', 'are ', 'ring', 'ing! '], ['Ding, ', 'dang, ', 'dong! ']],
        [['Frè', 're ', 'Jac', 'ques, '], ['dor', 'mez-', 'vous? '], ['Son', 'nez ', 'les ', 'ma', 'ti', 'nes! '], ['Din, ', 'dan, ', 'don! ']]];
      lyrics = [];
      for (let b = 0; b < 26; b++) {
        const t = b * 4 * B; for (let q = 0; q < 4; q++) { if (b >= 1) (q % 2 ? clap : kick)(t + q * B); hat(t + (q + .5) * B, .22, .3); hat(t + q * B, .12, -.3); tone(t + q * B, .3, q % 2 ? 43 : 36, .4, 0, 'bass'); }
        chord(t, 1.8 * B / sr, [60, 64, 67], .06); chord(t + 2 * B, 1.8 * B / sr, b % 2 ? [59, 62, 67] : [60, 64, 67], .06);
      }
      for (let v = 0; v < 3; v++) for (let p = 0; p < 4; p++) for (let r = 0; r < 2; r++) {
        let q = (2 + v * 8 + p * 2 + r) * 4; const words = [];
        phrases[p].forEach(([no, du], i) => { tone(q * B, du * B / sr * .86, 60 + no, .3, 0, 'lead'); words.push([q * B / sr, text[v][p][i]]); q += du; });
        if (r === 0) lyrics.push({ t: words[0][0], w: words, e: q * B / sr }); else { const l = lyrics[lyrics.length - 1]; l.w.push(...words); l.e = q * B / sr; }
      }
    }
    const l16 = new Int16Array(len), r16 = new Int16Array(len);
    for (let i = 0; i < len; i++) { l16[i] = Math.tanh(L[i] * .8) * 30000; r16[i] = Math.tanh(R[i] * .8) * 30000; }
    return { L: l16, R: r16, lyrics };
  }

  onmessage = async e => {
    const m = e.data;
    try {
      if (m.t === 'pcm') { const cv = x => { const o = new Int16Array(x.length); for (let i = 0; i < o.length; i++) { const v = x[i] * 32767; o[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v; } return o; }, L = cv(m.a), R = m.b ? cv(m.b) : L.slice(), eL = L.slice(), eR = R.slice(); postMessage({ t: 'pcm', L, R, eL, eR }, [L.buffer, R.buffer, eL.buffer, eR.buffer]); }
      else if (m.t === 'analyze') await analyze(m);
      else if (m.t === 'stems') await stems(m.d, m.seq, m.from);
      else if (m.t === 'drop') delete slots[m.d];
      else if (m.t === 'demo') { const r = demo(m.n, m.sr); postMessage({ t: 'demo', id: m.id, ...r }, [r.L.buffer, r.R.buffer]); }
    } catch (err) { postMessage({ t: 'error', d: m.d, seq: m.seq, id: m.id, msg: String(err && err.message || err) }); }
  };
}
