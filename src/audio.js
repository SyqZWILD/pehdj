/* Sound graph: decks -> EQ -> filter -> effects -> fader -> crossfader -> master, headphones, sampler, microphone, recording */
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const AU = {
  ctx: null, sr: 48000, decks: [], port: null, onmsg: null, mode: 'stereo', sink: '', hsink: '',
  async init(latency) {
    const ctx = this.ctx = new AudioContext({ latencyHint: latency === 'safe' ? .12 : 'interactive' }); this.sr = ctx.sampleRate;
    const src = document.getElementById('src-engine').textContent; let node = null;
    const urls = ['data:text/javascript;charset=utf-8,' + encodeURIComponent(src), URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), 'engine.js'];
    if (ctx.audioWorklet) for (const u of urls) { try { await ctx.audioWorklet.addModule(u); node = new AudioWorkletNode(ctx, 'pehdj', { numberOfInputs: 0, numberOfOutputs: 4, outputChannelCount: [2, 2, 2, 2] }); break; } catch { } }
    let outs;
    if (node) { this.kind = 'worklet'; node.port.onmessage = e => this.onmsg(e.data); this.send = (m, tr) => node.port.postMessage(m, tr || []); outs = [0, 1, 2, 3].map(i => { const g = ctx.createGain(); node.connect(g, i); return g; }); }
    else {
      this.kind = 'script'; const e = new VEngine(ctx.sampleRate, m => this.onmsg(m)), sp = ctx.createScriptProcessor(2048, 0, 8), sil = ctx.createChannelSplitter(8);
      sp.onaudioprocess = ev => { const o = [0, 1, 2, 3].map(i => [ev.outputBuffer.getChannelData(i * 2), ev.outputBuffer.getChannelData(i * 2 + 1)]); e.render(o, ev.outputBuffer.length, ctx.currentTime); };
      sp.connect(sil); this.send = m => e.msg(m); outs = [0, 1, 2, 3].map(i => { const m = ctx.createChannelMerger(2); sil.connect(m, i * 2, 0); sil.connect(m, i * 2 + 1, 1); return m; }); this.keep = sp;
    }
    const G = (v = 1) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    this.master = G(); this.mvol = G(.9); this.lim = ctx.createDynamicsCompressor(); this.lim.threshold.value = -3; this.lim.knee.value = 3; this.lim.ratio.value = 20; this.lim.attack.value = .002; this.lim.release.value = .12;
    this.music = G(); this.music.connect(this.master); this.outM = G(); this.master.connect(this.mvol);
    this.cue = G(); this.cueMix = G(1); this.mMix = G(0); this.hvol = G(.8); this.outH = G(); this.cue.connect(this.cueMix).connect(this.hvol); this.master.connect(this.mMix).connect(this.hvol); this.hvol.connect(this.outH);
    this.smp = G(.8); this.smp.connect(this.music);
    this.man = ctx.createAnalyser(); this.man.fftSize = 512; this.outM.connect(this.man);
    this.setLimiter(true);
    this.decks = outs.map((o, i) => this.strip(o, i)); this.route('stereo');
  },
  setLimiter(on) { try { this.mvol.disconnect(this.lim); } catch { } try { this.mvol.disconnect(this.outM); } catch { } try { this.lim.disconnect(); } catch { } if (on) { this.mvol.connect(this.lim); this.lim.connect(this.outM); } else this.mvol.connect(this.outM); },
  strip(src, i) {
    const c = this.ctx, G = (v = 1) => { const g = c.createGain(); g.gain.value = v; return g; }, B = (type, f, q) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q) b.Q.value = q; return b; };
    const s = { auto: G(), gain: G(), lo: B('lowshelf', 220), mid: B('peaking', 1000, .6), hi: B('highshelf', 3200), lp: B('lowpass', 22000, .7), hp: B('highpass', 10, .7), post: G(), an: c.createAnalyser(), pfl: G(0), vol: G(), xf: G(), mute: G() };
    s.an.fftSize = 512; src.connect(s.auto).connect(s.gain).connect(s.lo).connect(s.mid).connect(s.hi).connect(s.lp).connect(s.hp);
    s.fx = [0, 1].map(() => ({ in: G(), dry: G(), send: G(0), out: G() })); let p = s.hp;
    for (const f of s.fx) { p.connect(f.in); f.in.connect(f.dry).connect(f.out); f.in.connect(f.send); p = f.out; }
    p.connect(s.mute).connect(s.post); s.post.connect(s.pfl).connect(this.cue); s.post.connect(s.vol); s.vol.connect(s.an); s.vol.connect(s.xf).connect(this.music);
    return s;
  },
  set(p, v, tc = .012) { p.setTargetAtTime(v, this.ctx.currentTime, tc); },
  eq(i, band, v) { const db = v >= .5 ? (v - .5) * 24 : Math.max(-40, 40 * Math.log10(Math.max(.01, v * 2))); this.set(this.decks[i][band].gain, band === 'mid' ? Math.max(-28, db) : db); },
  filter(i, v) { const s = this.decks[i], x = (v - .5) * 2; this.set(s.lp.frequency, x < -.02 ? 20000 * Math.pow(80 / 20000, -x) : 22000); this.set(s.hp.frequency, x > .02 ? 20 * Math.pow(8000 / 20, x) : 10); this.set(s.lp.Q, x < -.02 ? 4 : .7); this.set(s.hp.Q, x > .02 ? 4 : .7); },
  /* output routing */
  async route(mode) {
    const c = this.ctx, D = c.destination; for (const n of [this.outM, this.outH]) { n.disconnect(); } this.outM.connect(this.man); if (this.recDest) this.outM.connect(this.recDest);
    if (this.rt) this.rt.forEach(n => { try { n.disconnect(); } catch { } }); this.rt = []; if (this.hel) { this.hel.pause(); this.hel = null; } for (const s of this.decks) { try { s.ext && s.vol.disconnect(s.ext); } catch { } s.ext = null; }
    const keep = n => { this.rt.push(n); return n; }, four = () => { if (D.maxChannelCount < 4) return false; D.channelCount = 4; D.channelCountMode = 'explicit'; D.channelInterpretation = 'discrete'; return true; };
    let ok = true;
    if (mode === 'split') { const m = keep(c.createChannelMerger(2)), a = keep(c.createGain()), b = keep(c.createGain()); for (const g of [a, b]) { g.channelCount = 1; g.channelCountMode = 'explicit'; } this.outM.connect(a); this.outH.connect(b); a.connect(m, 0, 0); b.connect(m, 0, 1); m.connect(D); }
    else if (mode === 'dev') { this.outM.connect(D); const ds = keep(c.createMediaStreamDestination()); this.outH.connect(ds); const el = this.hel = new Audio(); el.srcObject = ds.stream; try { if (this.hsink) await el.setSinkId(this.hsink); await el.play(); } catch { ok = !this.hsink; if (!ok) this.hel = null; } }
    else if ((mode === 'quad' || mode === 'ext') && four()) {
      const m = keep(c.createChannelMerger(4)), put = (n, o) => { const s = keep(c.createChannelSplitter(2)); n.connect(s); s.connect(m, 0, o); s.connect(m, 1, o + 1); };
      if (mode === 'quad') { put(this.outM, 0); put(this.outH, 2); } else this.decks.forEach((d, i) => { d.ext = keep(c.createGain()); d.vol.connect(d.ext); put(d.ext, i % 2 ? 2 : 0); }); m.connect(D);
      if (mode === 'ext') { const g = this.smpx || (this.smpx = c.createGain()); g.channelCount = 2; g.channelCountMode = 'explicit'; this.smp.connect(g); if (this.mg) { this.mg.connect(g); this.md.connect(g); } put(g, 0); }
    } else { if (mode === 'quad' || mode === 'ext') ok = false; this.outM.connect(D); mode = 'stereo'; }
    this.mode = mode; return ok;
  },
  async setSink(id) { if (!this.ctx.setSinkId) return false; try { await this.ctx.setSinkId(id || ''); this.sink = id; return true; } catch { return false; } },
  resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => { }); if (this.hel && this.hel.paused) this.hel.play().catch(() => { }); },
  level(an) { const b = this.lb || (this.lb = new Float32Array(512)); an.getFloatTimeDomainData(b); let m = 0; for (let i = 0; i < 512; i++) { const v = Math.abs(b[i]); if (v > m) m = v; } return m; },
  /* microphone */
  async mic(on) {
    if (!on) { if (this.ms) { this.ms.getTracks().forEach(x => x.stop()); this.mn.disconnect(); this.ms = null; } this.set(this.music.gain, 1, .2); return true; }
    let s; try { s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); } catch { return false; } if (this.ms) { s.getTracks().forEach(x => x.stop()); return true; } this.ms = s;
    const c = this.ctx; this.mn = c.createMediaStreamSource(this.ms);
    if (!this.mg) { this.mg = c.createGain(); this.md = c.createDelay(1); this.md.delayTime.value = .26; this.mf = c.createGain(); this.mf.gain.value = .35; this.mw = c.createGain(); this.mg.connect(this.master); this.mg.connect(this.mw).connect(this.md).connect(this.master); this.md.connect(this.mf).connect(this.md); if (this.smpx) { this.mg.connect(this.smpx); this.md.connect(this.smpx); } }
    this.mn.connect(this.mg); return true;
  },
  /* recording */
  recStart() {
    if (typeof MediaRecorder === 'undefined') return false; const d = this.recDest || (this.recDest = this.ctx.createMediaStreamDestination()); this.outM.connect(d);
    const ty = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find(x => MediaRecorder.isTypeSupported(x)); const r = this.rec = new MediaRecorder(d.stream, { mimeType: ty, audioBitsPerSecond: 192000 }), ch = []; r.ondataavailable = e => e.data.size && ch.push(e.data); r.result = new Promise(res => r.onstop = () => res(new Blob(ch, { type: ty.split(';')[0] }))); r.start(1000); r.t0 = Date.now(); return true;
  },
  async recStop() { const r = this.rec; this.rec = null; r.stop(); return r.result; },
};

/* Effects. set(knob, 0..1); beat(sec) follows the tempo; tick(deck) schedules beat-locked effects */
const FRAC = [1 / 8, 1 / 4, 1 / 2, 3 / 4, 1, 2], frac = v => FRAC[Math.min(5, Math.floor(v * 6))];
const FX = {
  echo: { n: 'Echo', k: ['Strength', 'Length'], d: [.55, .45], make(c) { const i = c.createGain(), d = c.createDelay(4), f = c.createGain(), h = c.createBiquadFilter(), o = c.createGain(); h.type = 'highpass'; h.frequency.value = 250; h.Q.value = -3; i.connect(d); d.connect(h).connect(f).connect(d); d.connect(o); let q = .5, b = .5; const u = () => d.delayTime.setTargetAtTime(clamp(b * q, .01, 3.9), c.currentTime, .02); return { i, o, set(k, v) { if (k === 0) { f.gain.value = .2 + v * .65; o.gain.value = .35 + v * .5; } else { q = frac(v); u(); } }, beat(s) { if (Math.abs(s - b) > .002) { b = s; u(); } } }; } },
  reverb: { n: 'Reverb', k: ['Strength', 'Size'], d: [.5, .5], make(c) { const i = c.createGain(), v = c.createConvolver(), o = c.createGain(); let last = -1; i.connect(v).connect(o); const ir = z => { const s = .6 + z * 4, n = s * c.sampleRate | 0, b = c.createBuffer(2, n, c.sampleRate); for (let k = 0; k < 2; k++) { const a = b.getChannelData(k); let l = 0; for (let j = 0; j < n; j++) { l += ((Math.random() * 2 - 1) - l) * (.7 - .5 * j / n); a[j] = l * Math.pow(1 - j / n, 2.6); } } v.buffer = b; }; return { i, o, set(k, x) { if (k === 0) o.gain.value = x * 1.6; else { const z = Math.round(x * 6) / 6; if (z !== last) { last = z; ir(z); } } } }; } },
  flanger: { n: 'Flanger', k: ['Strength', 'Speed'], d: [.6, .3], ins: 1, make(c) { const i = c.createGain(), d = c.createDelay(.05), f = c.createGain(), l = c.createOscillator(), a = c.createGain(), w = c.createGain(), o = c.createGain(); d.delayTime.value = .004; a.gain.value = .0032; l.connect(a).connect(d.delayTime); l.start(); i.connect(o); i.connect(d); d.connect(f).connect(d); d.connect(w).connect(o); return { i, o, set(k, v) { if (k === 0) { w.gain.value = v; f.gain.value = v * .75; } else l.frequency.value = .05 + v * v * 4; }, stop() { l.stop(); } }; } },
  phaser: { n: 'Phaser', k: ['Strength', 'Speed'], d: [.7, .3], ins: 1, make(c) { const i = c.createGain(), o = c.createGain(), w = c.createGain(), l = c.createOscillator(), a = c.createGain(); a.gain.value = 700; let p = i; for (let k = 0; k < 6; k++) { const b = c.createBiquadFilter(); b.type = 'allpass'; b.frequency.value = 900; b.Q.value = .6; a.connect(b.frequency); p.connect(b); p = b; } l.connect(a); l.start(); i.connect(o); p.connect(w).connect(o); return { i, o, set(k, v) { if (k === 0) w.gain.value = v; else l.frequency.value = .05 + v * v * 5; }, stop() { l.stop(); } }; } },
  wah: { n: 'Wahwah', k: ['Depth', 'Speed'], d: [.6, .4], ins: 1, make(c) { const i = c.createBiquadFilter(), l = c.createOscillator(), a = c.createGain(); i.type = 'lowpass'; i.Q.value = 7; i.frequency.value = 1200; l.connect(a).connect(i.frequency); l.start(); let q = 1, b = .5; const u = () => l.frequency.value = 1 / (b * q); return { i, o: i, set(k, v) { if (k === 0) a.gain.value = v * 1050; else { q = 4 * Math.pow(.25, v * 2); u(); } }, beat(s) { b = s; u(); }, stop() { l.stop(); } }; } },
  grid: { n: 'Beat Grid', k: ['Depth', 'Length'], d: [1, .3], ins: 1, make(c) { const g = c.createGain(); let dep = 1, q = .25, nx = 0; return { i: g, o: g, set(k, v) { if (k === 0) dep = v; else q = [1 / 8, 1 / 4, 1 / 2, 1][Math.min(3, Math.floor(v * 4))]; }, tick(dk) { if (!dk.playing) { if (nx) { g.gain.cancelScheduledValues(0); g.gain.setTargetAtTime(1, c.currentTime, .01); nx = 0; } return; } const b = dk.beat(), st = b * q, now = c.currentTime, v = dk.tempo * dk.sr; let k = Math.ceil((dk.now() - dk.anchor) / st); for (let j = 0; j < 8; j++, k++) { const at = now + (dk.anchor + k * st - dk.now()) / v; if (at > now + .16) break; if (at <= nx + .004) continue; nx = at; g.gain.setTargetAtTime(1, at, .002); g.gain.setTargetAtTime(1 - dep, at + st / v * .5, .003); } }, stop() { } }; } },
  pan: { n: 'Auto Pan', k: ['Depth', 'Speed'], d: [.8, .4], ins: 1, make(c) { const p = c.createStereoPanner(), l = c.createOscillator(), a = c.createGain(); l.connect(a).connect(p.pan); l.start(); let q = 1, b = .5; const u = () => l.frequency.value = 1 / (b * q); return { i: p, o: p, set(k, v) { if (k === 0) a.gain.value = v; else { q = 8 * Math.pow(.0625, v); u(); } }, beat(s) { b = s; u(); }, stop() { l.stop(); } }; } },
  dist: { n: 'Distortion', k: ['Drive', 'Tone'], d: [.4, .7], ins: 1, make(c) { const i = c.createWaveShaper(), o = c.createBiquadFilter(); o.type = 'lowpass'; i.oversample = '2x'; i.connect(o); return { i, o, set(k, v) { if (k === 0) { const n = 1024, a = new Float32Array(n), g = 1 + v * 30, m = Math.tanh(g) * (1 + v * .8); for (let j = 0; j < n; j++) a[j] = Math.tanh((j / (n - 1) * 2 - 1) * g) / m; i.curve = a; } else o.frequency.value = 600 * Math.pow(30, v); } }; } },
  crush: { n: 'Bitcrush', k: ['Strength', 'Tone'], d: [.5, .8], ins: 1, make(c) { const i = c.createWaveShaper(), o = c.createBiquadFilter(); o.type = 'lowpass'; i.connect(o); return { i, o, set(k, v) { if (k === 0) { const n = 8192, a = new Float32Array(n), s = Math.pow(2, 6 - v * 4.5); for (let j = 0; j < n; j++) a[j] = Math.round((j / (n - 1) * 2 - 1) * s) / s; i.curve = a; } else o.frequency.value = 600 * Math.pow(30, v); } }; } },
  phone: { n: 'Telephone', k: ['Width', 'Level'], d: [.5, .6], ins: 1, make(c) { const i = c.createBiquadFilter(), l = c.createBiquadFilter(), o = c.createGain(); i.type = 'highpass'; l.type = 'lowpass'; i.Q.value = l.Q.value = 1.5; i.connect(l).connect(o); return { i, o, set(k, v) { if (k === 0) { i.frequency.value = 900 - v * 600; l.frequency.value = 1500 + v * 2500; } else o.gain.value = v * 2; } }; } },
};

/* Sampler: built-in party sounds are calculated, nothing is downloaded */
const SND = {
  horn: ['Air horn', '#ff5b4d', 1.5, (t, n) => { let v = 0; for (const f of [466, 587, 698]) v += ((t * f * (1 + .01 * Math.min(1, t * 6))) % 1 - .5); return v * .5 * Math.min(1, t * 60) * Math.min(1, (1.5 - t) * 8); }],
  siren: ['Siren', '#ff9d2e', 2.4, t => { const f = 700 + 350 * Math.sin(2 * Math.PI * .9 * t); siren = (siren + f / AU.sr) % 1; return (siren < .5 ? 1 : -1) * .25 * Math.min(1, (2.4 - t) * 5); }],
  applause: ['Applause', '#ffd54a', 3.2, t => { ap = ap * .4 + (Math.random() * 2 - 1) * .6; if (Math.random() < .004) cl = 1; cl *= .996; return ap * (.25 + cl * .7) * Math.min(1, t * 4) * Math.min(1, (3.2 - t) * .9); }],
  cheer: ['Cheering', '#9be15d', 2.6, t => { let v = 0; for (let k = 0; k < 9; k++) v += Math.sin(2 * Math.PI * (380 + k * 73) * t + 6 * Math.sin(2 * Math.PI * (3.1 + k * .7) * t)); return (v * .06 + (Math.random() - .5) * .25) * Math.min(1, t * 3) * Math.min(1, (2.6 - t) * 1.3); }],
  drum: ['Drum roll', '#4dd0a8', 2.6, t => { const r = (t * 22) % 1; return ((Math.random() * 2 - 1) * Math.exp(-r * 3) * .5 + Math.sin(2 * Math.PI * 190 * t) * Math.exp(-r * 5) * .3) * (.35 + t * .28) * Math.min(1, (2.6 - t) * 9); }],
  crash: ['Crash', '#4fc3f7', 2.4, t => { const x = Math.random() * 2 - 1, y = x - hp0; hp0 = x; return y * Math.exp(-t * 2.4) * .7; }],
  laser: ['Laser', '#5c8dff', .7, t => { const f = 2600 * Math.exp(-t * 6) + 120; siren = (siren + f / AU.sr) % 1; return (siren * 2 - 1) * .4 * Math.exp(-t * 4); }],
  whistle: ['Whistle', '#b388ff', 1, t => (Math.sin(2 * Math.PI * 2350 * t + 5 * Math.sin(2 * Math.PI * 38 * t)) * .35 + (Math.random() - .5) * .08) * Math.min(1, t * 40) * Math.min(1, (1 - t) * 20)],
  boom: ['Bass drop', '#ff6fae', 2.2, t => Math.tanh(2.2 * Math.sin(2 * Math.PI * (34 * t + 26 * (1 - Math.exp(-t * 3))))) * Math.exp(-t * 1.3) * .9],
  rise: ['Riser', '#ff8a65', 3, t => { const c = .02 + .5 * (t / 3) ** 2; ap += ((Math.random() * 2 - 1) - ap) * c; siren = (siren + (200 + 1500 * (t / 3) ** 2) / AU.sr) % 1; return (ap * 1.1 + (siren - .5) * .18) * (t / 3) * Math.min(1, (3 - t) * 20); }],
  scratch: ['Scratch', '#c0ca33', .6, t => { ap += ((Math.random() * 2 - 1) - ap) * (.15 + .5 * Math.abs(Math.sin(t * 21))); return ap * Math.abs(Math.sin(t * 10.500 * Math.PI / 1.5)) * 1.4 * Math.min(1, (.6 - t) * 20); }],
  tada: ['Fanfare', '#ffca28', 1.7, t => { const a = t < .18 ? [523, 659, 784] : [698, 880, 1047], s = t < .18 ? t : t - .18; let v = 0; for (const f of a) for (let h = 1; h < 6; h++) v += Math.sin(2 * Math.PI * f * h * t) / h; return v * .13 * Math.min(1, s * 50) * Math.exp(-s * (t < .18 ? 2 : 1.6)); }],
};
let siren = 0, ap = 0, cl = 0, hp0 = 0;
const SMP = {
  own: [], buf: {}, act: {}, bank: 'fx',
  list() { return this.bank === 'fx' ? Object.keys(SND).map(k => ({ id: k, n: t(SND[k][0]), c: SND[k][1] })) : this.own.map((o, i) => ({ id: 'o' + o.id, n: o.n, c: ['#4fc3f7', '#9be15d', '#ffd54a', '#ff6fae', '#b388ff', '#ff9d2e'][i % 6], blob: o.blob })); },
  async get(s) { if (this.buf[s.id]) return this.buf[s.id]; const c = AU.ctx; if (s.blob) return this.buf[s.id] = await c.decodeAudioData(await s.blob.arrayBuffer()); const [, , len, fn] = SND[s.id], n = len * AU.sr | 0, b = c.createBuffer(1, n, AU.sr), a = b.getChannelData(0); siren = ap = cl = hp0 = 0; for (let i = 0; i < n; i++) a[i] = clamp(fn(i / AU.sr), -1, 1); return this.buf[s.id] = b; },
  async hit(s) { AU.resume(); if (!s) return; if (this.act[s.id]) return this.stop(s.id); let b; try { b = await this.get(s); } catch { return toast(t('cantPlay')); } const n = AU.ctx.createBufferSource(); n.buffer = b; n.connect(AU.smp); this.act[s.id] = n; n.onended = () => { if (this.act[s.id] === n) delete this.act[s.id]; UI.smp(); }; n.start(); UI.smp(); },
  stop(id) { const n = this.act[id]; if (n) { delete this.act[id]; n.stop(); } UI.smp(); }, stopAll() { Object.keys(this.act).forEach(k => this.stop(k)); },
};
