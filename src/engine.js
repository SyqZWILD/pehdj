/* PehDJ audio engine. Runs inside an AudioWorklet (four decks, one stereo output each).
   On the page itself this file only defines VEngine, used as a fallback when worklets are unavailable. */
class VDeck {
  constructor(sr) {
    this.sr = sr;
    this.tempo = 1; this.keylock = true; this.semi = 0; this.pitch = 1;
    this.g = [1, 1, 1, 1]; this.gt = [1, 1, 1, 1];           // vocal, drums, bass, instruments
    this.syncTo = -1; this.align = false; this.quant = true;
    this.clear();
  }
  clear() {
    this.L = this.R = null; this.len = 0; this.V = this.D = this.B = null;
    this.pos = 0; this.h = 0; this.h2 = 0; this.xf = 0; this.xl = 1;
    this.playing = false; this.amp = 0; this.motor = 1; this.brake = 0; this.dir = 1;
    this.nudge = 0; this.corr = 0; this.scr = false; this.scrT = 0; this.sv = 0; this.spin = 0;
    this.loop = null; this.slip = false; this.slipPos = 0; this.beat = 0; this.anchor = 0; this.ended = false; this.spd = 0;
  }
  splice(to, ms) {
    if (this.xf > 0 && this.xf < this.xl / 2) this.h = this.h2;
    this.h2 = to; this.xl = this.xf = Math.max(8, (ms * this.sr / 1000) | 0);
  }
  seek(p, keep) {
    if (keep && this.beat && this.playing) p = this.pos + Math.round((p - this.pos) / this.beat) * this.beat;
    this.pos = p; this.ended = false;
    if (this.amp <= 0.001) { this.h = p; this.xf = 0; } else this.splice(p, 5);
  }
  setLoop(l) {
    this.loop = l;
    if (l && this.pos >= l.e) this.seek(l.s + ((this.pos - l.s) % (l.e - l.s)));
  }
  // Best place near `target` to continue the sound that would follow head `h` (waveform similarity)
  match(h, target, p) {
    const L = this.L, R = this.R, len = this.len, st = 4, K = 220, a = Math.round(h), rng = (this.sr * .011) | 0;
    const span = Math.ceil(K * st * Math.abs(p)) + rng + 8, c0 = Math.round(target);
    if (a < span || a + span >= len || c0 < span || c0 + span >= len) return target;
    const q = st * p, T = this.tpl || (this.tpl = new Float32Array(K)), O = this.off || (this.off = new Int32Array(K));
    for (let k = 0; k < K; k++) { O[k] = Math.round(k * q); T[k] = L[a + O[k]] + R[a + O[k]]; }
    let best = -1e30, bi = 0;
    const score = d => {
      let s = 0, e = 1; const c = c0 + d;
      for (let k = 0; k < K; k++) { const x = L[c + O[k]] + R[c + O[k]]; s += x * T[k]; e += x * x; }
      return s / Math.sqrt(e);
    };
    for (let d = -rng; d <= rng; d += 6) { const s = score(d); if (s > best) { best = s; bi = d; } }
    const m = bi;
    for (let d = m - 5; d <= m + 5; d++) { if (d === m) continue; const s = score(d); if (s > best) { best = s; bi = d; } }
    return c0 + bi + (h - a);
  }
  render(oL, oR, n) {
    const act = this.L && (this.playing || this.scr || this.amp > 0 || this.spin);
    if (!act) {
      if (Math.abs(this.ol) + Math.abs(this.or) > 1e-4) for (let i = 0; i < n; i++) { oL[i] = this.ol *= .97; oR[i] = this.or *= .97; } else { oL.fill(0); oR.fill(0); } this.spd = 0;
      return;
    }
    const { L, R, V, D, B, len, sr, g, gt } = this, k = 1 / 32768, aStep = 1 / (.004 * sr), D1 = .014 * sr, sync = this.syncTo >= 0;
    const run = (this.playing || this.scr || this.spin) ? 1 : 0;
    const stem = V && (g[0] !== 1 || g[1] !== 1 || g[2] !== 1 || g[3] !== 1 || gt[0] !== 1 || gt[1] !== 1 || gt[2] !== 1 || gt[3] !== 1);
    let { h, h2, pos } = this, moved = pos;
    for (let i = 0; i < n; i++) {
      let t, p;
      if (this.scr) {
        const want = (this.scrT - pos) / (.022 * sr);
        this.sv += (want - this.sv) * .006; t = p = this.sv;
      } else if (this.spin) {
        t = p = this.spin; this.spin *= 1 - 3.2 / sr;
        if (Math.abs(this.spin) < .15) { this.spin = 0; this.playing = false; this.ended = false; }
      } else {
        if (this.brake) { this.motor -= this.brake; if (this.motor <= 0) { this.motor = 0; this.brake = 0; this.playing = false; } }
        t = this.tempo * this.dir * this.motor * (1 + this.nudge + this.corr);
        p = (this.keylock && this.motor === 1 ? this.pitch * this.dir : t * this.pitch);
        if (this.keylock && this.pitch === 1 && Math.abs(this.tempo - 1) < 1e-5) p = t;
      }
      // read head(s)
      let l = 0, r = 0; if (stem) for (let q = 0; q < 4; q++) g[q] += (gt[q] - g[q]) * .001;
      for (let w = 0; w < 2; w++) {
        let hh, gain;
        if (w === 0) { hh = h; gain = this.xf > 0 ? this.xf / this.xl : 1; }
        else { if (this.xf <= 0) break; hh = h2; gain = 1 - this.xf / this.xl; }
        const j = Math.floor(hh);
        if (j < 1 || j + 2 >= len) continue;
        const f = hh - j; let a, b;
        if (f === 0) { a = L[j]; b = R[j]; }
        else {
          const l0 = L[j - 1], l1 = L[j], l2 = L[j + 1], l3 = L[j + 2], c1 = .5 * (l2 - l0), c2 = l0 - 2.5 * l1 + 2 * l2 - .5 * l3, c3 = .5 * (l3 - l0) + 1.5 * (l1 - l2);
          a = ((c3 * f + c2) * f + c1) * f + l1;
          const r0 = R[j - 1], r1 = R[j], r2 = R[j + 1], r3 = R[j + 2], d1 = .5 * (r2 - r0), d2 = r0 - 2.5 * r1 + 2 * r2 - .5 * r3, d3 = .5 * (r3 - r0) + 1.5 * (r1 - r2);
          b = ((d3 * f + d2) * f + d1) * f + r1;
        }
        if (stem) {
          const e = 1 - f, gi = g[3];
          const m = (V[j] * e + V[j + 1] * f) * (g[0] - gi) + (D[j] * e + D[j + 1] * f) * (g[1] - gi) + (B[j] * e + B[j + 1] * f) * (g[2] - gi);
          a = a * gi + m; b = b * gi + m;
        }
        l += a * gain; r += b * gain;
      }
      if (run && this.amp < 1) this.amp = Math.min(1, this.amp + aStep);
      else if (!run && this.amp > 0) this.amp = Math.max(0, this.amp - aStep);
      oL[i] = l * k * this.amp; oR[i] = r * k * this.amp;
      if (!run) { h += p; if (this.xf > 0) { h2 += p; if (--this.xf === 0) h = h2; } continue; } // fading out: position stays
      h += p; pos += t;
      if (this.xf > 0) { h2 += p; if (--this.xf === 0) h = h2; }
      const lp = this.loop;
      if (lp && !this.scr) {
        const ln = lp.e - lp.s;
        if (t > 0 && pos >= lp.e && pos - t < lp.e + 1) { pos -= ln; this.h = h; this.h2 = h2; this.splice((this.xf > 0 ? h2 : h) - ln, 4); h = this.h; h2 = this.h2; }
        else if (t < 0 && pos < lp.s && pos - t >= lp.s - 1) { pos += ln; this.h = h; this.h2 = h2; this.splice((this.xf > 0 ? h2 : h) + ln, 4); h = this.h; h2 = this.h2; }
      }
      if (this.xf === 0) {
        const dr = h - pos, ad = dr < 0 ? -dr : dr;
        if (ad > D1 || (p === t && ad > 2)) {
          this.h = h; this.h2 = h2;
          if (p === t) this.splice(ad < D1 * 1.5 ? this.match(h, pos, 1) : pos, 8), this.pos = pos;
          else this.splice(this.match(h, pos - Math.sign(p - t) * .010 * sr, p), 9);
          h = this.h; h2 = this.h2;
          if (p === t) pos = h2;   // no stretching needed: follow the matched head
        }
      }
      if (pos >= len && t > 0) { this.playing = false; this.ended = true; this.scr = false; this.spin = 0; pos = len; break; }
      if (pos < 0 && t < 0 && !lp && !this.scr && !this.spin) { pos = 0; this.playing = false; this.ended = true; break; }
      if (pos < -4 * sr) pos = -4 * sr;
    }
    for (let q = 0; q < 4; q++) if (!stem || Math.abs(gt[q] - g[q]) < .002) g[q] = gt[q];
    this.h = h; this.h2 = h2; this.pos = pos; this.ol = oL[n - 1]; this.or = oR[n - 1];
    this.spd = run ? (this.scr || this.spin ? this.sv || this.spin : this.playing ? this.tempo * this.dir * this.motor * (1 + this.nudge) : 0) : 0;
    if (this.slip && this.playing) this.slipPos += this.tempo * n;
  }
}
class VEngine {
  constructor(sr, post) { this.sr = sr; this.post = post; this.d = [0, 1, 2, 3].map(() => new VDeck(sr)); this.c = 0; }
  sync(n) {
    for (const s of this.d) {
      s.corr = 0;
      const m = this.d[s.syncTo];
      if (!m || !m.beat || !s.beat || !m.L || !s.L) continue;
      const want = m.tempo * s.beat / m.beat;                // same beats per second
      let k = 1; if (want > 1.42) k = .5; else if (want < .71) k = 2;
      s.tempo = want * k;
      if (!m.playing || !s.playing || m.scr || s.scr || s.dir < 0 || m.dir < 0 || m.spin || (m.loop && m.loop.e - m.loop.s < m.beat * .99) || m.brake || s.brake || (s.loop && s.loop.e - s.loop.s < s.beat * .99)) continue;
      let e = ((m.pos - m.anchor) / m.beat) * k - (s.pos - s.anchor) / s.beat; e -= Math.round(e);
      const off = e * s.beat;
      if (s.align) { s.align = false; if (Math.abs(off) > .003 * this.sr) s.seek(s.pos + off); }
      else if (Math.abs(off) > .0008 * this.sr) s.corr = Math.max(-.02, Math.min(.02, off / this.sr * 1.5));
    }
  }
  msg(m) {
    const d = this.d[m.d];
    switch (m.c) {
      case 'load': { const { tempo, syncTo } = d; d.clear(); Object.assign(d, { L: m.L, R: m.R, len: m.L.length, beat: m.beat || 0, anchor: m.anchor || 0, pos: m.pos || 0, h: m.pos || 0, tempo, syncTo, seq: m.seq }); break; }
      case 'eject': d.clear(); break;
      case 'play': if (d.L) { if (d.pos >= d.len) d.seek(0); d.playing = true; d.ended = false; d.motor = 1; d.brake = 0; d.spin = 0; d.align = d.syncTo >= 0; if (d.amp === 0) { d.h = d.pos; d.xf = 0; } } break;
      case 'pause': d.playing = false; d.brake = 0; d.spin = 0; d.motor = 1; break;
      case 'brake': if (d.playing) d.brake = 1 / (m.v * this.sr); break;
      case 'spin': if (d.playing) d.spin = -4.5; break;
      case 'seek': d.seek(m.p, m.keep); break;
      case 'move': d.seek(Math.max(0, d.pos + m.p)); break;
      case 'tempo': d.tempo = m.v; break;
      case 'keylock': d.keylock = m.v; break;
      case 'semi': d.semi = m.v; d.pitch = Math.abs(m.v) < 1e-6 ? 1 : Math.pow(2, m.v / 12); break;
      case 'dir': d.dir = m.v; break;
      case 'nudge': d.nudge = m.v; break;
      case 'grid': d.beat = m.beat; d.anchor = m.anchor; break;
      case 'loop': d.setLoop(m.on ? { s: m.s, e: m.e } : null); break;
      case 'scr': d.scr = m.on; d.scrT = m.on ? d.pos : 0; d.sv = m.on && d.playing ? d.spd : 0; if (m.on && !d.playing && d.amp === 0) d.h = d.pos; if (!m.on && d.loop) d.setLoop(d.loop); break;
      case 'scrby': d.scrT = Math.max(-.2 * this.sr, Math.min(d.len, d.scrT + m.v)); break;
      case 'slip': if (m.on) { if (!d.slip) { d.slip = true; d.slipPos = d.pos; } } else if (d.slip) { d.slip = false; if (m.back !== false) { d.seek(d.slipPos); if (d.loop) d.setLoop(d.loop); } } break;
      case 'sync': d.syncTo = m.to; d.align = m.to >= 0; break;
      case 'stems': d.gt = m.v; break;
      case 'stemInit': if (d.seq === m.seq && d.L) { d.V = new Int16Array(d.len + 4); d.D = new Int16Array(d.len + 4); d.B = new Int16Array(d.len + 4); } break;
      case 'stemData': if (d.seq === m.seq && d.V) { const c = Math.min(m.V.length, d.len - m.at); if (c > 0) { d.V.set(c < m.V.length ? m.V.subarray(0, c) : m.V, m.at); d.D.set(c < m.D.length ? m.D.subarray(0, c) : m.D, m.at); d.B.set(c < m.B.length ? m.B.subarray(0, c) : m.B, m.at); } } break;
    }
    if (d.syncTo >= 0 && (m.c === 'seek' || m.c === 'move' || ((m.c === 'scr' || m.c === 'slip') && !m.on) || (m.c === 'dir' && m.v > 0))) d.align = true;
    this.c = 1e9;
  }
  render(outs, n, time) {
    this.sync(n);
    for (let i = 0; i < 4; i++) this.d[i].render(outs[i][0], outs[i][1], n);
    this.c += n;
    if (this.c >= 1024) {
      this.c = 0;
      this.post({ t: time, d: this.d.map(d => ({ p: d.pos, v: d.spd, on: d.playing && !d.brake, end: d.ended, tm: d.tempo, seq: d.seq })) });
      for (const d of this.d) d.ended = false;
    }
  }
}
if (typeof registerProcessor === 'function') {
  registerProcessor('pehdj', class extends AudioWorkletProcessor {
    constructor() { super(); this.e = new VEngine(sampleRate, m => this.port.postMessage(m)); this.port.onmessage = e => this.e.msg(e.data); }
    process(_, o) { this.e.render(o, o[0][0].length, currentTime); return true; }
  });
}
