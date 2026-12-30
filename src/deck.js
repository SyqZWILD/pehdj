/* One deck: loading, transport, sync, loops, cues, pads, stems and its panel on screen */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const mmss = s => { s = Math.max(0, s); const m = Math.floor(s / 60), x = Math.floor(s % 60); return m + ':' + String(x).padStart(2, '0'); };
const NOTE = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const camelot = k => { const m = k > 11, p = m ? (k - 12 + 3) % 12 : k; return [((p * 7) % 12 + 7) % 12 + 1, m ? 'A' : 'B']; };
const keyName = k => { if (k == null) return ''; const a = NOTE[k % 12] + (k > 11 ? 'm' : ''), c = camelot(k).join(''); return opt.keyStyle === 'cam' ? c : opt.keyStyle === 'mus' ? a : a + ' ' + c; };
const shiftKey = (k, s) => k == null ? null : (k > 11 ? 12 : 0) + (((k % 12) + Math.round(s)) % 12 + 12) % 12;
const LB = [1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32], lbn = b => b < 1 ? '1/' + Math.round(1 / b) : String(b);
const CUEC = ['#ff5b4d', '#ffb01f', '#f3e14b', '#5bd67d', '#45c8f0', '#6b8cff', '#c17bff', '#ff7ac0'];
const PAGES = ['hotcue', 'stems', 'loop', 'roll', 'saved', 'jump', 'slicer', 'sampler', 'scratch', 'keycue'];
const IC = { play: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M3 2l11 6-11 6z"/></svg>', pause: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M3 2h3.500v12H3zm6.500 0H13v12H9.500z"/></svg>' };

// float to 16 bit in a worker of its own: the page neither calculates nor copies the song
let PW; const PQ = [];
const toPcm = buf => new Promise((ok, no) => {
  if (!PW) { PW = mkWorker(); PW.onmessage = e => { const q = PQ.shift(); e.data.L ? q[0](e.data) : q[1](Error(e.data.msg)); }; }
  const a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null; PQ.push([ok, no]); PW.postMessage({ t: 'pcm', a, b }, b ? [a.buffer, b.buffer] : [a.buffer]);
});

class Deck {
  constructor(i) {
    this.i = i; this.n = i + 1; this.right = i % 2 === 1; this.seq = 0; this.rep = { p: 0, v: 0, t: 0, on: false };
    this.tempo = 1; this.semi = 0; this.keylock = true; this.vinyl = true; this.slipOn = false; this.quant = true; this.sync = false; this.beats = 4; this.page = i < 2 ? 'hotcue' : 'loop';
    this.fx = [{ id: 'echo' }, { id: 'reverb' }].map(f => ({ ...f, on: false, v: [...FX[f.id].d], node: null })); this.blank(); this.build();
  }
  blank() { this.track = null; this.len = 0; this.sr = AU.sr; this.playing = false; this.bpm = 0; this.anchor = 0; this.key = null; this.pk = null; this.tiles = []; this.cue = 0; this.cues = []; this.loops = []; this.loop = null; this.lin = null; this.vis = null; this.stem = { v: 1, d: 1, b: 1, i: 1 }; this.stemState = 0; this.stemPct = 0; this.started = false; this.loading = false; this.last = 0; this.first = 0; this.meta = {}; this.ov = null; this.muted = false; this.ended = false; this.agv = 1; this.rev = false; this.sc = this.sl = this.rl = null; this.hold = false; }
  send(c, o) { AU.send({ c, d: this.i, ...o }); }
  beat() { return this.bpm ? 60 / this.bpm * this.sr : this.sr / 2; }
  now() { const r = this.rep; if (!this.len) return 0; let p = r.p + (r.v ? r.v * this.sr * Math.min(.25, AU.ctx.currentTime - r.t) : 0); const l = this.loop; if (l && r.on && p >= l.e && r.p < l.e) p = l.s + (p - l.s) % (l.e - l.s); return Math.min(p, this.len); }
  sec() { return this.now() / this.sr; }

  /* ---------- loading ---------- */
  async load(tr, o = {}) {
    if (this.playing && opt.protect && !o.force) { toast(t('playing')); return false; }
    const seq = ++this.seq; this.eject(true); if (this.sync) this.setSync(false); this.setTempo(1); /* every song starts at its own speed */ this.track = tr; this.loading = true; this.seq = seq; this.paint();
    try {
      const f = await Lib.open(tr); if (seq !== this.seq) return false; let L, R, eL, eR, sr = AU.sr;
      if (f.demo) { ({ L, R } = f); if (f.lyrics) this.vis = { k: 'lrc', l: f.lyrics }; }
      else {
        const dur = await mediaDur(f.audio); if (seq !== this.seq) return false; if (dur > 2400) throw Error('long');
        const buf = await AU.ctx.decodeAudioData(await f.audio.arrayBuffer()); if (seq !== this.seq) return false;
        ({ L, R, eL, eR } = await toPcm(buf)); if (seq !== this.seq) return false;
        if (f.video) this.vis = this.mkVideo(f.video); else if (f.cdg) this.vis = { k: 'cdg', g: new Formats.CDG(await f.cdg.arrayBuffer()) }; else if (f.lrc) this.vis = { k: 'lrc', l: Formats.lrc(f.lrc) };
        if (seq !== this.seq) return false;
      }
      this.len = L.length; this.sr = sr; const m = this.meta = Lib.meta(tr); if (!tr.dur) { tr.dur = this.len / sr; m.dur = tr.dur; }
      this.first = (m.first || 0) * sr; this.last = (m.last ? m.last * sr : this.len); this.bpm = m.bpm || 0; this.anchor = (m.anchor || 0) * sr; this.key = m.key ?? null;
      this.cues = (m.cues || []).map(c => c && { ...c, p: c.p * sr }); this.loops = (m.loops || []).map(l => l && { s: l.s * sr, e: l.e * sr, b: l.b }); this.cue = m.cue != null && m.cue * sr < this.len - sr * .5 ? m.cue * sr : this.first;
      this.setGain(m.gain); if (!eL) { eL = L.slice(); eR = R.slice(); } AU.send({ c: 'load', d: this.i, L: eL, R: eR, seq, beat: this.bpm ? this.beat() : 0, anchor: this.anchor, pos: this.cue }, [eL.buffer, eR.buffer]);
      this.rep = { p: this.cue, v: 0, t: 0, on: false }; WK.postMessage({ t: 'analyze', d: this.i, seq, sr, L, R, skipBeat: !!m.bpm }, [L.buffer, R.buffer]);
      this.setSemi(o.semi || 0); if (!this.sync) this.send('tempo', { v: this.tempo }); this.loading = false; this.cover(); this.paint(); UI.list(); UI.taken(tr.id); if (o.play) this.play(); return true;
    } catch (e) {
      if (seq !== this.seq) return false; this.blank(); this.paint(); console.warn('load', e);
      toast(e.message === 'long' ? t('tooLong') : e.name === 'NotAllowedError' || e.message === 'access' ? t('needFolder') : e.name === 'NotFoundError' ? t('notFound') : t('cantPlay') + ': ' + (tr.name || tr.title)); return false;
    }
  }
  mkVideo(f) { const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = URL.createObjectURL(f); return { k: 'video', v }; }
  eject(q) { if (this.playing && !q && opt.protect) return toast(t('playing')); if (this.vis && this.vis.k === 'video') { this.vis.v.pause(); URL.revokeObjectURL(this.vis.v.src); this.vis.v.removeAttribute('src'); } if (this.cu) { URL.revokeObjectURL(this.cu); this.cu = null; } this.seq++; const mg = AU.decks[this.i].mute.gain; mg.cancelScheduledValues(0); AU.set(mg, 1); for (const d of decks) if (d !== this && d.sync && d.syncTo === this.i) d.setSync(false); this.send('eject'); this.send('stems', { v: [1, 1, 1, 1] }); WK.postMessage({ t: 'drop', d: this.i }); this.blank(); this.cover(); this.paint(); }
  async cover() { const e = this.el; if (this.cu) { URL.revokeObjectURL(this.cu); this.cu = null; } $('.cov', e).style.backgroundImage = ''; $('.pl i', e).style.backgroundImage = ''; const tr = this.track; if (!tr || tr.demo) return; const c = await Lib.cover(tr); if (c && this.track === tr) { this.cu = URL.createObjectURL(c); const u = `url("${this.cu}")`; $('.cov', e).style.backgroundImage = u; $('.pl i', e).style.backgroundImage = u; } }
  setGain(g) { this.agv = opt.autoGain && g ? g : 1; AU.set(AU.decks[this.i].auto.gain, this.agv, .05); }
  onWorker(m) {
    if (m.seq !== this.seq) return; const s = this.sr, me = this.meta;
    if (m.t === 'wave') { this.pk = m.pk; this.tiles = []; this.ov = null; this.first = m.first; this.last = m.last; me.first = m.first / s; me.last = m.last / s; me.gain = m.gain; this.setGain(m.gain); if (!this.started && me.cue == null) { this.cue = m.first; if (!this.playing && this.now() < m.first) this.seek(m.first); } }
    else if (m.t === 'beat') { if (!me.bpm) this.setGrid(m.bpm, m.anchor, true); }
    else if (m.t === 'done') { this.key = me.key = m.key; Lib.save(this.track); this.paint(); UI.list(); }
    else if (m.t === 'stemInit') this.send('stemInit', { seq: m.seq });
    else if (m.t === 'stem') { AU.send({ c: 'stemData', d: this.i, seq: m.seq, at: m.at, V: m.V, D: m.D, B: m.B }, [m.V.buffer, m.D.buffer, m.B.buffer]); this.stemPct = m.pct; this.stat(); }
    else if (m.t === 'stemDone') { this.stemState = 2; this.stat(); }
  }
  setGrid(bpm, anchor, save) { this.bpm = bpm; this.anchor = anchor; this.send('grid', { beat: bpm ? this.beat() : 0, anchor }); if (save && this.track) { this.meta.bpm = bpm; this.meta.anchor = anchor / this.sr; Lib.save(this.track); UI.list(); } this.ov = null; this.paint(); }
  keep() { const s = this.sr; this.meta.cues = this.cues.map(c => c && { ...c, p: c.p / s }); this.meta.loops = this.loops.map(l => l && { s: l.s / s, e: l.e / s, b: l.b }); Lib.save(this.track); this.pads(); this.ov = null; }

  /* ---------- transport ---------- */
  play() { AU.resume(); if (!this.len) return; if (!this.started) { this.started = true; Lib.played(this.track); } this.playing = true; this.ended = false; this.hold = false; this.send('play'); this.tr(); UI.list(); }
  pause(hard) { if (!this.playing) return; if (opt.brake && !hard) { this.send('brake', { v: .7 }); this.playing = false; } else { this.send('pause'); this.playing = false; } this.tr(); UI.list(); }
  toggle() { this.hold ? (this.hold = false, this.playing = true, this.tr()) : this.playing ? this.pause() : this.play(); }
  cueDown() {
    if (!this.len) return; AU.resume();
    if (this.playing || this.rep.v || this.now() >= this.len - 2) { this.send('pause'); this.playing = false; this.seek(this.cue); this.tr(); UI.list(); return; }
    if (Math.abs(this.now() - this.cue) > this.sr * .015) { this.cue = Math.max(0, this.q(this.now())); this.meta.cue = this.cue / this.sr; Lib.save(this.track); this.seek(this.cue); this.ov = null; }
    else { this.hold = true; this.playing = true; this.send('play'); this.tr(); }
  }
  cueUp() { if (this.hold) { this.hold = false; this.playing = false; this.send('pause'); this.seek(this.cue); this.tr(); } }
  seek(p, keep) { p = clamp(p, 0, Math.max(0, this.len - 1)); this.send('seek', { p, keep }); if (!keep) this.rep = { ...this.rep, p, t: AU.ctx.currentTime }; if (this.loop && (p < this.loop.s || p >= this.loop.e)) this.loopOff(); }
  q(p) { if (!this.quant || !this.bpm) return p; const b = this.beat(); return this.anchor + Math.round((p - this.anchor) / b) * b; }
  master() { const a = decks.filter(d => d !== this && d.len && d.bpm); return a.filter(d => d.playing).sort((x, y) => y.audible() - x.audible())[0] || a.find(d => !d.sync); }
  audible() { return (ctl('vol', this.n) ?? 1) * xfGain(this.i); }
  setSync(on) {
    if (on) { if (!this.bpm) return toast(t('noGrid')); const m = this.master(); if (!m) return toast(t('noSync')); if (m.sync && m.syncTo === this.i) m.setSync(false); this.syncTo = m.i; this.send('sync', { to: m.i }); }
    else this.send('sync', { to: -1 }); this.sync = on; this.tr();
  }
  setTempo(v, ui) { this.tempo = v; this.send('tempo', { v }); if (!ui) UI.pitch(this); this.num(); }
  stepTempo(n) { if (!this.len) return; if (this.sync) this.setSync(false); const c = Math.round((this.tempo - 1) * 1000), m = Math.max(opt.range * 10, Math.abs(c)); this.setTempo(1 + clamp(c + n, -m, m) / 1000); }   // n steps of 0.1 %
  setSemi(v) { this.semi = clamp(v, -12, 12); this.send('semi', { v: this.semi }); this.num(); }
  matchKey() { const m = this.master(); if (!m || m.key == null || this.key == null) return toast(t('noSync')); const [a, x] = camelot(shiftKey(m.key, m.semi)); for (const pass of [0, 1]) for (const s of [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, 6]) { const [b, y] = camelot(shiftKey(this.key, s)), d = Math.min((a - b + 12) % 12, (b - a + 12) % 12); if ((d === 0) || (pass && d === 1 && x === y)) return this.setSemi(s); } }

  /* ---------- loops ---------- */
  setLoop(s, e, b) { this.loop = { s, e, b }; this.send('loop', { on: true, s, e }); this.ov = null; this.lp(); }
  loopOff() { if (!this.loop) return; this.loop = null; this.send('loop', { on: false }); this.ov = null; this.lp(); }
  autoLoop(b) { if (!this.len) return; if (this.loop && this.loop.b === b) return this.loopOff(); const u = this.beat(), st = Math.min(1, b) * u, p = this.now(); const s = this.loop ? this.loop.s : this.quant && this.bpm ? this.anchor + Math.floor((p - this.anchor) / st + .08) * st : p; this.setLoop(s, s + b * u, b); }
  loopSize(k) { const j = clamp(LB.indexOf(this.beats) + k, 0, LB.length - 1); this.beats = LB[j]; if (this.loop) { const s = this.loop.s; this.setLoop(s, s + this.beats * this.beat(), this.beats); } this.lp(); }
  loopIn() { if (this.len) { this.lin = this.q(this.now()); this.lp(); } }
  loopOut() { if (!this.len) return; if (this.loop) return this.loopOff(); if (this.lin == null) return; const e = this.q(this.now()); if (e > this.lin + 256) this.setLoop(this.lin, e, null); }
  slip(on, back) { this.send('slip', { on, back }); }
  jump(b) { if (!this.len) return; const d = b * this.beat(); if (this.loop) { const { s, e, b: x } = this.loop; if (s + d >= 0 && e + d < this.len) { this.send('move', { p: d }); return this.setLoop(s + d, e + d, x); } this.loopOff(); } this.send('move', { p: d }); }

  /* ---------- stems ---------- */
  setStem(o) { if (!this.len) return; Object.assign(this.stem, o); const s = this.stem; if (this.stemState === 0 && (s.v < 1 || s.d < 1 || s.b < 1 || s.i < 1)) { this.stemState = 1; this.stemPct = 0; WK.postMessage({ t: 'stems', d: this.i, seq: this.seq, from: this.now() }); } this.send('stems', { v: [s.v, s.d, s.b, s.i] }); this.pads(); this.stat(); }
  stat() { $('.st', this.el).textContent = this.stemState === 1 ? Math.round(this.stemPct * 100) + ' %' : ''; $('.st', this.el).title = t('stemWork'); }

  /* ---------- effects ---------- */
  fxSel(k, id) { const f = this.fx[k], on = f.on; if (on) this.fxOn(k, false); this.fxDrop(f); f.id = id; f.v = [...FX[id].d]; $(`#fxs${k}_${this.n}`).value = id; f.v.forEach((v, j) => CT[`fx${k}${j}_${this.n}`].set(v, true)); this.fxLab(k); if (on) this.fxOn(k, true); }
  fxLab(k) { $$(`[data-fx="${k}"] option`, this.el).forEach(o => o.textContent = t(FX[o.value].n)); $$(`[data-fx="${k}"] .knob`, this.el).forEach((e, j) => { e.title = t(FX[this.fx[k].id].k[j]); e.setAttribute('aria-label', FX[this.fx[k].id].n + ' ' + e.title); }); }
  fxDrop(f) { const n = f.node; if (!n) return; f.node = null; setTimeout(() => { try { n.o.disconnect(); n.stop && n.stop(); } catch { } }, 4000); }
  fxOn(k, on) {
    const f = this.fx[k], s = AU.decks[this.i].fx[k], d = FX[f.id];
    if (on && !f.node) { s.send.disconnect(); f.node = d.make(AU.ctx); s.send.connect(f.node.i); f.node.o.connect(s.out); f.v.forEach((v, j) => f.node.set(j, v)); if (f.node.beat) f.node.beat(this.bs()); }
    f.on = on; AU.set(s.send.gain, on ? 1 : 0, .008); AU.set(s.dry.gain, on && d.ins ? 0 : 1, .008); $(`[data-a=fx][data-v="${k}"]`, this.el).classList.toggle('on', on);
  }
  fxVal(k, j, v) { const f = this.fx[k]; f.v[j] = v; if (f.node) f.node.set(j, v); }
  bs() { return 60 / ((this.bpm || 120) * (this.tempo || 1)); }

  /* ---------- pads ---------- */
  padList() {
    const p = this.page, H = CUEC;
    if (p === 'hotcue') return H.map((c, i) => { const q = this.cues[i]; return { l: q ? mmss(q.p / this.sr) : String(i + 1), c, set: !!q }; });
    if (p === 'stems') { const s = this.stem; return [[t('vocal'), s.v < 1, H[7]], [t('drums'), s.d < 1, H[1]], [t('bass'), s.b < 1, H[0]], [t('instru'), s.i < 1, H[4]]].map(([l, off, c]) => ({ l, c, on: !off })).concat([{ l: t('instrumental'), c: H[3], on: !s.v && s.d && s.b && s.i }, { l: t('acapella'), c: H[7], on: s.v && !s.d && !s.b && !s.i }, { l: t('noDrums'), c: H[1], on: s.v && !s.d && s.b && s.i }, { l: t('resetStems'), c: '#cfd4da' }]); }
    if (p === 'loop') return [1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32].map(b => ({ l: lbn(b), c: H[3], on: this.loop && this.loop.b === b }));
    if (p === 'roll') return [1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4].map(b => ({ l: lbn(b), c: H[1], on: this.rl === b }));
    if (p === 'saved') return H.map((c, i) => { const q = this.loops[i]; return { l: q ? mmss(q.s / this.sr) + (q.b ? ' · ' + lbn(q.b) : '') : String(i + 1), c, set: !!q, on: q && this.loop && this.loop.s === q.s }; });
    if (p === 'jump') return [-32, -16, -4, -1, 1, 4, 16, 32].map(b => ({ l: (b > 0 ? '+' : '−') + Math.abs(b), c: H[4] }));
    if (p === 'slicer') return H.map((c, i) => ({ l: String(i + 1), c: H[6], on: this.sl === i }));
    if (p === 'sampler') return H.map((_, i) => { const s = SMP.list()[i]; return s ? { l: s.n, c: s.c, on: !!SMP.act[s.id] } : { l: '–', c: '#444' }; });
    if (p === 'scratch') return ['brake', 'backspin', 'reverse', 'censor', 'transform', 'stutter', 'echoOut', 'mute'].map((k, i) => ({ l: t(k), c: H[i], on: this.sc === k || (k === 'mute' && this.muted) || (k === 'reverse' && this.rev) }));
    return [-5, -3, -2, 0, 2, 3, 5, 7].map(s => ({ l: s > 0 ? '+' + s : s < 0 ? '−' + -s : '0', c: H[5], on: this.semi === s }));
  }
  pad(i, down, clear) {
    const p = this.page, b8 = this.beat(); if (!this.len && p !== 'sampler') return;
    if (p === 'hotcue') { if (!down) return; if (clear) { this.cues[i] = null; return this.keep(); } const c = this.cues[i]; if (c) { if (this.loop) this.loopOff(); this.seek(c.p, this.quant && this.playing && !!this.bpm); if (!this.playing) this.play(); } else { this.cues[i] = { p: Math.max(0, this.q(this.now())) }; this.keep(); } }
    else if (p === 'stems') { if (!down) return; const s = this.stem, k = 'vdbi'[i]; if (i < 4) this.setStem({ [k]: s[k] < 1 ? 1 : 0 }); else this.setStem([{ v: 0, d: 1, b: 1, i: 1 }, { v: 1, d: 0, b: 0, i: 0 }, { v: 1, d: 0, b: 1, i: 1 }, { v: 1, d: 1, b: 1, i: 1 }][i - 4]); this.keyrow(); }
    else if (p === 'loop') { if (down) this.autoLoop([1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32][i]); }
    else if (p === 'roll') { const b = [1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4][i]; if (down) { this.slip(true); if (this.loop) this.loopOff(); this.rl = b; this.autoLoop(b); } else if (this.rl === b) { this.rl = null; this.loopOff(); this.slip(false); } }
    else if (p === 'saved') { if (!down) return; if (clear) { this.loops[i] = null; return this.keep(); } const l = this.loops[i]; if (l) { if (this.loop && this.loop.s === l.s) return this.loopOff(); this.loopOff(); this.seek(l.s, this.playing && !!this.bpm && this.quant); this.setLoop(l.s, l.e, l.b); } else { if (!this.loop) this.autoLoop(this.beats); this.loops[i] = { ...this.loop }; this.keep(); } }
    else if (p === 'jump') { if (down) this.jump([-32, -16, -4, -1, 1, 4, 16, 32][i]); }
    else if (p === 'slicer') { if (down) { if (this.sl == null) this.slip(true); this.sl = i; const w = this.anchor + Math.floor((this.now() - this.anchor) / b8 / 8 + .01) * 8 * b8, s = w + i * b8; this.loopOff(); this.seek(s, false); this.setLoop(s, s + b8, 1); } else if (this.sl === i) { this.sl = null; this.loopOff(); this.slip(false); } }
    else if (p === 'sampler') { if (down) SMP.hit(SMP.list()[i]); }
    else if (p === 'scratch') this.scr(['brake', 'backspin', 'reverse', 'censor', 'transform', 'stutter', 'echoOut', 'mute'][i], down);
    else if (down) { this.setSemi([-5, -3, -2, 0, 2, 3, 5, 7][i]); }
    this.pads();
  }
  scr(k, down) {
    const S = AU.decks[this.i], hold = ['censor', 'transform', 'stutter'].includes(k); if (hold) this.sc = down ? k : null; const c = AU.ctx;
    if (k === 'brake' && down) { this.send('brake', { v: 1.1 }); this.playing = false; this.tr(); }
    if (k === 'backspin' && down) { this.send('spin'); this.playing = false; this.tr(); }
    if (k === 'reverse' && down) { this.rev = !this.rev; this.send('dir', { v: this.rev ? -1 : 1 }); }
    if (k === 'censor') { this.slip(down); this.send('dir', { v: down ? -1 : 1 }); this.rev = false; }
    if (k === 'transform') { const g = S.mute.gain; g.cancelScheduledValues(0); if (down) { const st = this.bs() / 4; for (let j = 0; j < 128; j++) { g.setTargetAtTime(0, c.currentTime + j * st + st / 2, .002); g.setTargetAtTime(1, c.currentTime + (j + 1) * st, .002); } } else g.setTargetAtTime(this.muted ? 0 : 1, c.currentTime, .004); }
    if (k === 'stutter') { if (down) { this.slip(true); this.setLoop(this.now(), this.now() + this.beat() / 8, 1 / 8); } else { this.loopOff(); this.slip(false); } }
    if (k === 'mute' && down) { this.muted = !this.muted; AU.set(S.mute.gain, this.muted ? 0 : 1, .005); }
    if (k === 'echoOut' && down) { this.fxSel(0, 'echo'); this.fxOn(0, true); setTimeout(() => { this.send('pause'); this.playing = false; this.tr(); }, 60); const nd = this.fx[0].node; setTimeout(() => this.fx[0].node === nd && this.fxOn(0, false), 3500); }
  }

  /* ---------- panel ---------- */
  build() {
    const n = this.n, e = this.el = document.createElement('section'); e.className = 'deck' + (this.right ? ' r' : ''); e.dataset.d = n;
    const other = n < 3 ? n + 2 : n - 2, nums = [Math.min(n, other), Math.max(n, other)];
    e.innerHTML = `<div class="dh"><div class="dn">${nums.map(x => `<button class="${x > 2 ? 'alt' : ''}" data-a="deck" data-v="${x}" data-d="${x}">${x}</button>`).join('')}</div><button class="cov" data-a="eject" data-tip="t_eject"></button><div class="meta"><b></b><span></span></div>
<button class="rd kb adv" data-a="matchkey" data-tip="t_match"><b>–</b><small data-t="key"></small></button><button class="rd bb" data-a="bpm" data-tip="t_bpm"><b>–</b><small>BPM</small></button></div>
<div class="ov"><canvas></canvas><span class="el">0:00</span><span class="re">-0:00</span></div>
<div class="db"><div class="ctl">
<div class="row adv"><span class="lb">LOOP</span><button data-a="lin" data-tip="t_loopin">IN</button><button data-a="lout" data-tip="t_loopout">OUT</button><button class="nar" data-a="lhalf" data-tip="loopSize" aria-label="1/2">◂</button><button class="lv" data-a="loop">4</button><button class="nar" data-a="ldbl" data-tip="loopSize" aria-label="×2">▸</button></div>
${[0, 1].map(k => `<div class="row${k ? ' adv' : ''}" data-fx="${k}"><span class="lb">FX${k + 1}</span><select id="fxs${k}_${n}" aria-label="FX ${k + 1}">${Object.keys(FX).map(i => `<option value="${i}">${FX[i].n}</option>`).join('')}</select><button class="nar" data-a="fx" data-tip="fxOn" data-v="${k}" style="flex-basis:34px">ON</button><div class="knob sm"></div><div class="knob sm"></div></div>`).join('')}
<div class="row"><span class="lb">KEY</span><button class="nar" data-a="semi" data-v="-1" data-tip="t_key">−</button><span class="val sv">0</span><button class="nar" data-a="semi" data-v="1" data-tip="t_key">+</button><button class="adv" data-a="keylock" data-tip="t_keylock">LOCK</button><button class="voc" data-a="vocal" data-tip="t_vocal" data-t="vocal"></button></div>
<div><div class="ph"><select class="pg" id="pg_${n}" aria-label="Pads"></select><span class="st"></span></div></div><div class="pads">${CUEC.map((_, i) => `<button data-a="pad" data-v="${i}"></button>`).join('')}</div></div>
<div class="jc"><div class="jog"><div class="rim"></div><div class="pl"><i></i></div></div><div class="mode adv"><button data-a="vinyl" data-tip="t_vinyl">VINYL</button><button data-a="slip" data-tip="t_slip">SLIP</button><button data-a="quant" data-tip="t_quant">Q</button></div>
<div class="tr"><button class="cue" data-a="cue" data-tip="t_cue">CUE</button><button class="play" data-a="play" data-tip="t_play">${IC.play}</button><button class="syn" data-a="sync" data-tip="t_sync">SYNC</button></div></div>
<div class="pc"><button data-a="range" data-tip="t_range">±12</button><div class="fad v pit"><b></b></div><div class="bd"><button data-a="bend" data-v="-1" data-tip="t_bend">−</button><button data-a="bend" data-v="1" data-tip="t_bend">+</button></div><button data-a="preset" data-tip="t_reset">0.0</button></div></div>`;
    const c = this.wv = document.createElement('canvas'); c.dataset.d = n; $('#waves').insertBefore(c, $('#zoom'));
    this.right ? $('#desk').append(e) : $('#desk').insertBefore(e, $('#mix'));
    this.r = { ti: $('.meta b', e), ar: $('.meta span', e), kb: $('.kb b', e), bb: $('.bb b', e), el: $('.el', e), re: $('.re', e), ov: $('.ov canvas', e), jog: $('.jog', e), pl: $('.pl', e), pads: $$('.pads button', e), sv: $('.sv', e), pr: $('[data-a=preset]', e), lv: $('.lv', e) };
    [0, 1].forEach(k => { const w = $(`[data-fx="${k}"]`, e); $$('.knob', w).forEach((x, j) => knob(x, { id: `fx${k}${j}_${n}`, def: this.fx[k].v[j], on: v => this.fxVal(k, j, v) })); const s = $('select', w); s.value = this.fx[k].id; s.onchange = () => { this.fxSel(k, s.value); s.blur(); }; });
    const pg = $('.pg', e); pg.onchange = () => { this.page = pg.value; this.pads(); saveUI(); pg.blur(); };
    fader($('.pit', e), { id: 'pitch_' + n, def: .5, inv: true, aria: 'Pitch', on: v => { if (this.sync) this.setSync(false); this.setTempo(1 + (Math.abs(v - .5) < .004 ? 0 : (v - .5) * 2 * opt.range / 100), true); } });
    this.spin = this.r.pl.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 1800, iterations: Infinity }); this.spin.pause();
    this.jogs(); this.ovs(); drag(c, { down: () => this.scStart(), move: dx => this.scBy(-dx / pxs() * this.tempo * this.sr), up: () => this.scEnd() });
    c.addEventListener('wheel', ev => { ev.preventDefault(); zoom(ev.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false }); dropOn(e, ids => { activate(n); const tr = Lib.get(ids[0]); if (tr) this.load(tr); }); dropOn(c, ids => { const tr = Lib.get(ids[0]); if (tr) this.load(tr); });
    e.addEventListener('pointerdown', () => activate(n), true);
  }
  turn(s) { const a = this.spin, v = this.scratching || !this.rep.on ? 0 : this.rep.v, w = s * 1000 + 9000; if (v > 0 && a.playState !== 'running') a.play(); if (!(v > 0) && a.playState !== 'paused') a.pause(); if (v > 0 && Math.abs(a.playbackRate - v) > .001) a.playbackRate = v; if (Math.abs((a.currentTime || 0) - w) > (v > 0 ? 30 : 1)) a.currentTime = w; }   // 1.8 s per turn, so animation time = song time
  scStart() { if (!this.len) return; AU.resume(); this.scratching = true; if (this.slipOn) this.slip(true); this.send('scr', { on: true }); }
  scBy(f) { if (this.scratching) this.send('scrby', { v: f }); }
  scEnd() { if (!this.scratching) return; this.scratching = false; this.send('scr', { on: false }); if (this.slipOn) this.slip(false); }
  jogs() {
    const j = this.r.jog; let a = 0, on = false; const ang = ev => { const r = j.getBoundingClientRect(); return Math.atan2(ev.clientY - r.top - r.height / 2, ev.clientX - r.left - r.width / 2); };
    j.addEventListener('pointerdown', ev => { if (!this.len || ev.button) return; j.setPointerCapture(ev.pointerId); a = ang(ev); on = true; const r = j.getBoundingClientRect(), d = Math.hypot(ev.clientX - r.left - r.width / 2, ev.clientY - r.top - r.height / 2) / (r.width / 2); this.jm = this.vinyl && d < .92 ? 's' : 'n'; if (this.jm === 's' || !this.playing) { this.jm = 's'; this.scStart(); } });
    j.addEventListener('pointermove', ev => { if (!on) return; const b = ang(ev); let d = b - a; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; a = b; if (this.jm === 's') this.scBy(d / (2 * Math.PI) * 1.8 * this.sr); else { this.send('nudge', { v: clamp(d * 1.5, -.35, .35) }); clearTimeout(this.nt); this.nt = setTimeout(() => this.send('nudge', { v: 0 }), 90); } });
    const up = () => { if (!on) return; on = false; if (this.jm === 's') this.scEnd(); else this.send('nudge', { v: 0 }); }; j.addEventListener('pointerup', up); j.addEventListener('pointercancel', up);
  }
  ovs() { const c = this.r.ov; const f = ev => { const r = c.getBoundingClientRect(); this.seek(clamp((ev.clientX - r.left) / r.width, 0, 1) * this.len, false); }; let on = false; c.addEventListener('pointerdown', ev => { if (!this.len) return; on = true; c.setPointerCapture(ev.pointerId); f(ev); }); c.addEventListener('pointermove', ev => { if (on) { const n = performance.now(); if (n - (this.ot || 0) > 60) { this.ot = n; f(ev); } } }); c.addEventListener('pointerup', () => on = false); }
  paint() {
    const r = this.r, tr = this.track; r.ti.textContent = tr ? tr.title : t('noTrack'); r.ar.textContent = !tr ? '' : this.loading ? t('loading') : (tr.artist || '') + (this.len && !this.bpm && !this.pk ? ' · ' + t('analyzing') : ''); r.ti.style.color = tr ? '' : 'var(--dim)'; r.ti.style.fontWeight = tr ? '' : '400';
    this.num(); this.tr(); this.lp(); this.keyrow(); this.pads(); this.stat(); UI.pitch(this);
  }
  num() { const r = this.r, b = this.bpm * this.tempo; r.bb.textContent = b ? b.toFixed(b >= 100 ? 1 : 2) : '–'; const k = keyName(shiftKey(this.key, this.semi)); r.kb.textContent = k || '–'; r.kb.style.fontSize = k.length > 5 ? '13px' : ''; r.sv.textContent = this.semi > 0 ? '+' + this.semi : this.semi < 0 ? '−' + -this.semi : '0'; const p = (this.tempo - 1) * 100; r.pr.textContent = (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p).toFixed(1); }
  btn(a, on) { const b = $(`[data-a=${a}]`, this.el); b.classList.toggle('on', !!on); b.setAttribute('aria-pressed', !!on); }
  tr() { this.btn('play', this.playing); $('.play', this.el).innerHTML = this.playing ? IC.pause : IC.play; this.btn('sync', this.sync); }
  keyrow() { this.btn('keylock', this.keylock); this.btn('vocal', this.stem.v < 1 ? 0 : 1); this.btn('vinyl', this.vinyl); this.btn('slip', this.slipOn); this.btn('quant', this.quant); }
  lp() { this.r.lv.textContent = lbn(this.beats); this.btn('loop', !!this.loop); this.btn('lin', this.lin != null && !this.loop); if (this.page === 'loop' || this.page === 'saved' || this.page === 'roll') this.pads(); }
  pads() { this.padList().forEach((p, i) => { const b = this.r.pads[i]; b.textContent = p.l; b.style.setProperty('--p', p.c); b.className = (p.on ? 'on ' : '') + (p.set ? 'set' : ''); }); }
}
