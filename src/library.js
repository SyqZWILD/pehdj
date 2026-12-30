/* Music library: folders, files, playlists and what the program remembers about each song */
const DB = {
  mem: { kv: {}, meta: {}, snd: {} },
  async open() { try { this.db = await new Promise((ok, no) => { const q = indexedDB.open('pehdj', 1); q.onupgradeneeded = () => ['kv', 'meta', 'snd'].forEach(s => q.result.createObjectStore(s)); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); } catch { this.db = null; } },
  rq(s, mode, fn) { return new Promise((ok, no) => { const x = this.db.transaction(s, mode), q = fn(x.objectStore(s)); x.oncomplete = () => ok(q && q.result); x.onerror = x.onabort = () => no(x.error); }); },
  async get(s, k) { try { return this.db ? await this.rq(s, 'readonly', o => o.get(k)) : this.mem[s][k]; } catch { return undefined; } },
  async put(s, k, v) { this.mem[s][k] = v; if (this.db) try { await this.rq(s, 'readwrite', o => o.put(v, k)); } catch (e) { console.warn('store', s, e && e.name); } },
  async del(s, k) { delete this.mem[s][k]; if (this.db) try { await this.rq(s, 'readwrite', o => o.delete(k)); } catch { } },
  async all(s) { if (!this.db) return Object.entries(this.mem[s]); try { const k = await this.rq(s, 'readonly', o => o.getAllKeys()), v = await this.rq(s, 'readonly', o => o.getAll()); return k.map((x, i) => [x, v[i]]); } catch { return []; } },
};
const AUD = /\.(mp3|m4a|aac|wav|wave|flac|ogg|oga|opus|aif|aiff|weba)$/i, VID = /\.(mp4|m4v|webm|mkv|mov|avi|wmv|mpg|mpeg|flv|ogv)$/i, ZIP = /\.zip$/i, SIDE = /\.(cdg|lrc)$/i;
const fold = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/ß/g, 'ss');
const stem = n => n.replace(/\.[^.]+$/, '');
const inFrame = (() => { try { return window.self !== window.top; } catch { return true; } })();
function mediaDur(f) { return new Promise(ok => { const a = new Audio(), u = URL.createObjectURL(f), end = d => { clearTimeout(x); a.removeAttribute('src'); URL.revokeObjectURL(u); ok(d); }, x = setTimeout(() => end(0), 4000); a.preload = 'metadata'; a.onloadedmetadata = () => end(isFinite(a.duration) ? a.duration : 0); a.onerror = () => end(0); a.src = u; }); }

const Lib = {
  ver: 0, roots: [], tr: new Map(), metas: {}, pls: [], view: 'all', q: '', sort: ['title', 1], cur: [], sel: new Set(), at: -1, closed: new Set(),
  async init() {
    await DB.open(); for (const [k, v] of await DB.all('meta')) this.metas[k] = v; this.pls = await DB.get('kv', 'playlists') || [];
    const demo = { id: 'demo', demo: true, name: t('demo'), tracks: [['Nova', 'Night Tram', 94.4], ['Sava', 'Sunday Market', 99.1], ['Traditional', 'Bruder Jakob (Karaoke)', 63.9]].map(([artist, title, dur], n) => ({ id: 'demo/' + n, key: 'demo' + n, name: title, title, artist, dur, dir: '', demo: n + 1, kind: n === 2 ? 'karaoke' : 'audio', tg: 1 })) };
    this.add(demo); for (const id of await DB.get('kv', 'roots') || []) { const r = await DB.get('kv', 'root:' + id); if (r) { r.tracks.forEach(x => { delete x.file; }); this.add(r); } }
    for (const r of this.roots) if (r.h) this.perm(r, false).then(ok => { r.off = !ok; UI.tree(); if (ok) this.scan(r, true); else toast(t('needFolder'), 9000); }); else if (!r.demo) r.off = true;
  },
  add(r) { const i = this.roots.findIndex(x => x.id === r.id); if (i >= 0) { this.roots[i].tracks.forEach(x => this.tr.delete(x.id)); this.roots[i] = r; } else this.roots.push(r); r.tracks.forEach(x => { x.root = r.id; this.fixup(x); this.tr.set(x.id, x); }); },
  fixup(x) { const m = this.metas[x.key]; if (m) { if (m.title) x.title = m.title; if (m.artist != null) x.artist = m.artist; if (m.dur) x.dur = m.dur; } this.ver++; x.s = fold(`${x.title} ${x.artist || ''} ${x.name} ${x.dir}`); },
  get(id) { return this.tr.get(id); },
  meta(x) { return this.metas[x.key] || (this.metas[x.key] = {}); },
  save(x) { if (x) DB.put('meta', x.key, this.meta(x)); },
  played(x) { const m = this.meta(x); m.plays = (m.plays || 0) + 1; m.lastp = Date.now(); this.save(x); },
  async store(r) { if (r.demo) return; await DB.put('kv', 'root:' + r.id, { id: r.id, name: r.name, h: r.h, loose: r.loose, tracks: r.tracks.map(({ file, cdg, lrc, s, root, ...x }) => x) }); DB.put('kv', 'roots', this.roots.filter(x => !x.demo).map(x => x.id)); },
  async perm(r, ask) { try { if (await r.h.queryPermission({ mode: 'read' }) === 'granted') return true; return ask && await r.h.requestPermission({ mode: 'read' }) === 'granted'; } catch { return false; } },

  /* ---- adding music ---- */
  async pick(h0) {
    if ('showDirectoryPicker' in window && !inFrame) { try { const h = h0 || await showDirectoryPicker({ id: 'music', mode: 'read' }); let r = null; for (const x of this.roots) if (x.h && await x.h.isSameEntry(h)) r = x; if (!r) for (const x of this.roots) if (x.h && x.off && x.name === h.name && await this.holds(h, x)) r = x; if (!r) { let n = 0, id; do id = 'r' + n++ + encodeURIComponent(h.name) + ';'; while (this.roots.some(x => x.id === id)); r = { id, name: h.name, tracks: [] }; } r.h = h; r.off = false; if (!this.roots.includes(r)) this.add(r); this.view = 'f:' + r.id; UI.tree(); return this.scan(r); } catch (e) { if (e.name === 'AbortError') return; } }
    $('#fdir').click();
  },
  async holds(h, r) { for (const x of r.tracks.slice(0, 5)) try { let d = h; for (const p of x.dir.split('/')) if (p) d = await d.getDirectoryHandle(p); await d.getFileHandle(x.name); return true; } catch { } return false; }, // same stick under another path?
  async scan(r, quiet) {
    if (r.busy) { if (!quiet) toast(t('reading')); return; } r.busy = true; if (!quiet) toast(t('reading'), 60000); const list = [];
    const walk = async (h, dir) => { for await (const e of h.values()) { if (e.name.startsWith('.')) continue; if (e.kind === 'directory') { try { await walk(e, dir ? dir + '/' + e.name : e.name); } catch (er) { if (!await this.alive(r)) throw er; } } else if (AUD.test(e.name) || VID.test(e.name) || ZIP.test(e.name) || SIDE.test(e.name)) list.push({ name: e.name, dir, h: e }); } };
    try { await walk(r.h, ''); if (!this.roots.includes(r)) return $('#toast').classList.remove('on'); if (!list.length && r.tracks.length) throw new DOMException('empty', 'NotFoundError'); await this.build(r, list); if (!quiet) toast(tn('foundN', r.tracks.length)); } catch (e) { r.off = true; if (!quiet || r.tracks.length) toast(t(e.name === 'NotFoundError' ? 'notFound' : 'needFolder')); } r.busy = false; UI.tree(); UI.list();
  },
  async build(r, list) {
    const side = new Map(); for (const f of list) if (SIDE.test(f.name)) side.set((f.dir + '/' + stem(f.name)).toLowerCase() + f.name.slice(-4).toLowerCase(), f);
    const old = new Map(r.tracks.map(x => [x.id, x])), out = [], short = f => (f.dir.split('/').pop() + '/' + f.name).toLowerCase(), cnt = {}; for (const f of list) cnt[short(f)] = (cnt[short(f)] || 0) + 1;
    for (const f of list) {
      if (SIDE.test(f.name)) continue; const id = r.id + '/' + (f.dir ? f.dir + '/' : '') + f.name, was = old.get(id), base = (f.dir + '/' + stem(f.name)).toLowerCase(), c = side.get(base + '.cdg'), l = side.get(base + '.lrc');
      const nm = stem(f.name).replace(/_/g, ' ').trim(), m = nm.match(/^(.+?)\s+[-–]\s+(.+)$/);
      const x = was || { id, name: f.name, dir: f.dir, key: cnt[short(f)] > 1 ? (f.dir + '/' + f.name).toLowerCase() : short(f), title: m ? m[2] : nm, artist: m ? m[1].replace(/^\d+[.\s-]+/, '') || m[1] : '' };
      x.kind = VID.test(f.name) ? 'video' : c || l || ZIP.test(f.name) ? 'karaoke' : 'audio'; if (x.kind === 'video' && /karaoke/i.test(f.name + f.dir)) x.k2 = 1; x.h = f.h; x.file = f.file; x.ch = c && c.h; x.cdg = c && c.file; x.lh = l && l.h; x.lrc = l && l.file; x.c = !!c; x.l = !!l; out.push(x);
    }
    r.tracks.forEach(x => this.tr.delete(x.id)); r.tracks = out; r.off = false; this.add(r); await this.store(r); this.enrich(r);
  },
  async files(fl, asRoot) { // from an <input> or dropped files
    const a = [...fl]; if (!a.length) return; const p0 = a[0].webkitRelativePath || '';
    const name = asRoot && p0 ? p0.split('/')[0] : null, list = a.map(f => { const p = (f.webkitRelativePath || f.vpath || '').split('/').slice(1, -1).join('/'); return { name: f.name, dir: p, file: f }; }).filter(f => AUD.test(f.name) || VID.test(f.name) || ZIP.test(f.name) || SIDE.test(f.name));
    let r = this.roots.find(x => !x.h && !x.demo && (name ? x.name === name && !x.loose : x.loose));
    if (!r) { r = { id: 'i' + Date.now(), name: name || '', tracks: [], loose: !name }; this.add(r); }
    if (r.loose) { const have = new Set(list.map(f => f.dir + '/' + f.name)); for (const x of r.tracks) if (x.file && !have.has(x.dir + '/' + x.name)) { list.push({ name: x.name, dir: x.dir, file: x.file }); for (const s of ['cdg', 'lrc']) if (x[s]) list.push({ name: x[s].name, dir: x.dir, file: x[s] }); } }
    await this.build(r, list); this.view = 'f:' + r.id; UI.tree(); UI.list(); toast(tn('foundN', r.tracks.length)); return r;
  },
  async enrich(r) { // read tags and length in the background
    if (r.rd) return; r.rd = true; const tried = new Set(); let n = 0, x; while (x = r.tracks.find(y => !y.tg && !tried.has(y))) { tried.add(x); if (this.roots.indexOf(r) < 0) return; try { const f = x.file || await x.h.getFile(); if (x.kind !== 'karaoke' || !ZIP.test(x.name)) { const g = await Formats.tags(f); if (g.title) x.title = g.title; if (g.artist) x.artist = g.artist; x.dur = x.dur || await mediaDur(f); } x.tg = 1; this.fixup(x); } catch { } if (++n % 25 === 0) UI.list(); if (n % 300 === 0) await this.store(r); } r.rd = false; if (n) { UI.list(); this.store(r); }
  },
  removeRoot(id) { const i = this.roots.findIndex(r => r.id === id); if (i < 0) return; this.roots[i].tracks.forEach(x => this.tr.delete(x.id)); this.roots.splice(i, 1); DB.del('kv', 'root:' + id); DB.put('kv', 'roots', this.roots.filter(x => !x.demo).map(x => x.id)); this.view = 'all'; UI.tree(); UI.list(); },

  /* ---- opening one song ---- */
  async raw(x, k) { const f = k ? x[k] : x.file, h = k ? x[k === 'cdg' ? 'ch' : 'lh'] : x.h; if (f) return f; if (!h) throw Error('access'); const r = this.roots.find(q => q.id === x.root); const gone = () => { if (!r.off) { r.off = true; UI.tree(); } }; if (r && r.h && !await this.perm(r, true)) { gone(); throw Error('access'); }
    try { const g = await h.getFile(); if (r && r.h && r.off) { r.off = false; UI.tree(); this.scan(r, true); } return g; } catch (e) { if (r && r.h && !await this.alive(r)) gone(); throw e; } },
  async alive(r) { try { await r.h.values().next(); return true; } catch { return false; } }, // stick plugged in and readable?
  async open(x) {
    if (x.demo) { const m = await demoTrack(x.demo - 1); return { demo: 1, L: m.L, R: m.R, lyrics: m.lyrics }; }
    const f = await this.raw(x), o = { audio: f };
    if (ZIP.test(x.name)) { const z = await Formats.unzip(f, /\.(mp3|m4a|wav|ogg|flac|cdg|lrc)$/i); o.audio = z.find(q => AUD.test(q.name)); o.cdg = z.find(q => /\.cdg$/i.test(q.name)); const l = z.find(q => /\.lrc$/i.test(q.name)); if (l) o.lrc = await l.text(); if (!o.audio) throw Error('zip'); }
    else if (x.kind === 'video') o.video = f; if (x.c) o.cdg = await this.raw(x, 'cdg'); else if (x.l) o.lrc = await (await this.raw(x, 'lrc')).text(); return o;
  },
  async cover(x) { try { if (x.demo || ZIP.test(x.name)) return null; return (await Formats.tags(await this.raw(x))).cover; } catch { return null; } },

  /* ---- what the list shows ---- */
  compute() {
    const v = this.view; let a;
    if (v.startsWith('p:')) { const p = this.pls.find(x => x.id === v.slice(2)); a = p ? p.ids.map(i => this.tr.get(i)).filter(Boolean) : []; }
    else if (v.startsWith('f:')) { const [id, ...d] = v.slice(2).split('|'), dir = d.join('|'), r = this.roots.find(x => x.id === id); a = r ? r.tracks.filter(x => !dir || x.dir === dir || x.dir.startsWith(dir + '/')) : []; }
    else { a = [...this.tr.values()]; if (v === 'kar') a = a.filter(x => x.kind === 'karaoke' || x.k2); if (v === 'vid') a = a.filter(x => x.kind === 'video'); if (v === 'fav') a = a.filter(x => this.meta(x).fav); if (v === 'rec') a = a.filter(x => this.meta(x).lastp).sort((p, q) => this.meta(q).lastp - this.meta(p).lastp).slice(0, 200); if (v === 'most') a = a.filter(x => this.meta(x).plays).sort((p, q) => this.meta(q).plays - this.meta(p).plays).slice(0, 200); }
    const w = fold(this.q).split(/\s+/).filter(Boolean); if (w.length) a = a.filter(x => w.every(y => x.s.includes(y)));
    const [k, d] = this.sort; if (k && !(['rec', 'most'].includes(v) && k === 'title') && !(v.startsWith('p:') && k === 'title' && !this.userSort)) { const val = x => k === 'title' ? x.title : k === 'artist' ? x.artist || '\uffff' : k === 'kind' ? x.kind : k === 'dur' ? x.dur || 0 : this.metas[x.key]?.[k] || 0; const co = this.co || (this.co = new Intl.Collator(['bs', 'de'], { numeric: true, sensitivity: 'base' })); if (['title', 'artist', 'kind'].includes(k)) { if (this.rk !== k || this.rv !== this.ver) { this.rk = k; this.rv = this.ver; [...this.tr.values()].sort((x, y) => co.compare(val(x), val(y))).forEach((x, i) => x.rk = i); } a = [...a].sort((x, y) => d * (x.rk - y.rk)); } else a = [...a].sort((x, y) => d * (val(x) - val(y))); }
    this.cur = a;
  },
  savePl() { DB.put('kv', 'playlists', this.pls); },
};
