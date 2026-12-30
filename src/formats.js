/* File formats: ID3 / MP4 / FLAC tags, CD+G graphics, LRC lyrics, ZIP archives. */
const Formats = (() => {
  const txt = (b, enc) => { try { return new TextDecoder(enc).decode(b).replace(/\0+$/g, '').trim(); } catch { return ''; } };
  const bytes = async (f, a, b) => new Uint8Array(await f.slice(a, b).arrayBuffer());

  function id3text(b) {
    if (!b.length) return ''; const e = b[0], d = b.subarray(1);
    let s = e === 1 ? txt(d, d[0] === 0xFE ? 'utf-16be' : 'utf-16le') : e === 2 ? txt(d, 'utf-16be') : e === 3 ? txt(d, 'utf-8') : txt(d, 'windows-1250');
    return s.replace(/^\uFEFF/, '').split('\0')[0].trim();
  }
  async function id3(f, head) {
    const v = head[3], size = (head[6] & 127) << 21 | (head[7] & 127) << 14 | (head[8] & 127) << 7 | head[9] & 127;
    const b = await bytes(f, 10, 10 + Math.min(size, 6e6)), o = {}; let p = 0; if (head[5] & 64) p = v === 4 ? ((b[0] & 127) << 21 | (b[1] & 127) << 14 | (b[2] & 127) << 7 | b[3] & 127) : 4 + (b[0] << 24 | b[1] << 16 | b[2] << 8 | b[3]);
    const old = v === 2, hl = old ? 6 : 10;
    while (p + hl < b.length && b[p]) {
      const id = String.fromCharCode(...b.subarray(p, p + (old ? 3 : 4)));
      const n = old ? b[p + 3] << 16 | b[p + 4] << 8 | b[p + 5] : v === 4 ? (b[p + 4] & 127) << 21 | (b[p + 5] & 127) << 14 | (b[p + 6] & 127) << 7 | b[p + 7] & 127 : (b[p + 4] << 24 | b[p + 5] << 16 | b[p + 6] << 8 | b[p + 7]) >>> 0;
      const d = b.subarray(p + hl, p + hl + n); p += hl + n; if (!n || p > b.length + 1) break;
      if (id === 'TIT2' || id === 'TT2') o.title = id3text(d); else if (id === 'TPE1' || id === 'TP1') o.artist = id3text(d); else if (id === 'TALB' || id === 'TAL') o.album = id3text(d); else if (id === 'TCON' || id === 'TCO') o.genre = id3text(d).replace(/^\(\d+\)/, ''); else if (id === 'TYER' || id === 'TDRC') o.year = id3text(d).slice(0, 4);
      else if ((id === 'APIC' || id === 'PIC') && !o.cover) {
        let q = 1, mime = 'image/jpeg'; const e = d[0];
        if (old) { mime = txt(d.subarray(1, 4), 'latin1') === 'PNG' ? 'image/png' : mime; q = 4; } else { const z = d.indexOf(0, 1); mime = txt(d.subarray(1, z), 'latin1') || mime; q = z + 1; }
        q++; if (e === 1 || e === 2) { while (q < d.length && (d[q] || d[q + 1])) q += 2; q += 2; } else { while (q < d.length && d[q]) q++; q++; }
        if (/^image\/(jpe?g|png|webp|gif)$/i.test(mime) && d.length - q > 100) o.cover = new Blob([d.slice(q)], { type: mime });
      }
    }
    return o;
  }
  async function mp4(f) {
    const o = {}, u = (b, i) => (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]) >>> 0; let p = 0, moov = null;
    for (let i = 0; i < 40 && p + 8 < f.size; i++) { const h = await bytes(f, p, p + 16); let n = u(h, 0); const id = String.fromCharCode(...h.subarray(4, 8)); if (n === 1) n = u(h, 8) * 4294967296 + u(h, 12); if (n < 8) break; if (id === 'moov') { moov = await bytes(f, p, p + Math.min(n, 2e7)); break; } p += n; }
    if (!moov) return o;
    const walk = (a, e, path) => { while (a + 8 <= e) { const n = u(moov, a), id = String.fromCharCode(...moov.subarray(a + 4, a + 8)); if (n < 8 || a + n > e) break;
      if (path === 'ilst') { const d = moov.subarray(a + 24, a + n); if (id === '\u00a9nam') o.title = txt(d, 'utf-8'); else if (id === '\u00a9ART') o.artist = txt(d, 'utf-8'); else if (id === '\u00a9alb') o.album = txt(d, 'utf-8'); else if (id === 'covr' && d.length > 100) o.cover = new Blob([d.slice()], { type: d[0] === 0x89 ? 'image/png' : 'image/jpeg' }); }
      else if (id === 'moov' || id === 'udta' || id === 'ilst') walk(a + 8, a + n, id); else if (id === 'meta') walk(a + 12, a + n, id); a += n; } };
    walk(0, moov.length, ''); return o;
  }
  async function flac(f) {
    const o = {}; let p = 4;
    for (let i = 0; i < 20; i++) { const h = await bytes(f, p, p + 4); if (h.length < 4) break; const n = h[1] << 16 | h[2] << 8 | h[3], ty = h[0] & 127;
      if (ty === 4) { const b = await bytes(f, p + 4, p + 4 + n), v = new DataView(b.buffer); let q = 4 + v.getUint32(0, true), c = v.getUint32(q, true); q += 4; while (c-- > 0 && q + 4 <= b.length) { const l = v.getUint32(q, true), s = txt(b.subarray(q + 4, q + 4 + l), 'utf-8'), e = s.indexOf('='); q += 4 + l; const k = s.slice(0, e).toLowerCase(), x = s.slice(e + 1); if (k === 'title') o.title = x; else if (k === 'artist') o.artist = x; else if (k === 'album') o.album = x; } }
      if (ty === 6 && !o.cover) { const b = await bytes(f, p + 4, p + 4 + n), v = new DataView(b.buffer), ml = v.getUint32(4), mime = txt(b.subarray(8, 8 + ml), 'latin1'), dl = v.getUint32(8 + ml), q = 12 + ml + dl + 20; if (/^image\//.test(mime)) o.cover = new Blob([b.slice(q)], { type: mime }); }
      p += 4 + n; if (h[0] & 128) break; }
    return o;
  }
  async function tags(f) {
    try {
      const h = await bytes(f, 0, 12), s = String.fromCharCode(...h);
      if (s.startsWith('ID3')) return await id3(f, h); if (s.startsWith('fLaC')) return await flac(f); if (s.slice(4, 8) === 'ftyp') return await mp4(f);
      if (f.size > 128 && /\.mp3$/i.test(f.name)) { const t = await bytes(f, f.size - 128, f.size); if (t[0] === 84 && t[1] === 65 && t[2] === 71) return { title: txt(t.subarray(3, 33), 'windows-1250'), artist: txt(t.subarray(33, 63), 'windows-1250') }; }
    } catch { } return {};
  }

  /* ZIP: central directory, stored and deflated entries */
  async function unzip(f, want) {
    const tail = await bytes(f, Math.max(0, f.size - 66000), f.size); let e = tail.length - 22; while (e >= 0 && !(tail[e] === 80 && tail[e + 1] === 75 && tail[e + 2] === 5 && tail[e + 3] === 6)) e--; if (e < 0) throw Error('zip');
    const v = new DataView(tail.buffer), n = v.getUint16(e + 10, true), cs = v.getUint32(e + 12, true), co = v.getUint32(e + 16, true), cd = await bytes(f, co, co + cs), dv = new DataView(cd.buffer), out = []; let p = 0;
    for (let i = 0; i < n && p + 46 <= cd.length; i++) {
      const m = dv.getUint16(p + 10, true), c = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), kl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true), name = txt(cd.subarray(p + 46, p + 46 + nl), 'utf-8'); p += 46 + nl + xl + kl;
      if (!want.test(name) || /__MACOSX/.test(name)) continue;
      const lh = await bytes(f, lo, lo + 30), s = lo + 30 + (lh[26] | lh[27] << 8) + (lh[28] | lh[29] << 8), raw = f.slice(s, s + c);
      const blob = m === 0 ? raw : m === 8 ? await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : null;
      if (blob) out.push(new File([blob], name.split('/').pop()));
    }
    return out;
  }

  /* CD+G: 24-byte packets, 300 per second, 300x216 tiles with 16 colours */
  class CDG {
    constructor(buf) { this.b = new Uint8Array(buf); this.n = Math.floor(this.b.length / 24); this.cv = document.createElement('canvas'); this.cv.width = 288; this.cv.height = 192; this.cx = this.cv.getContext('2d'); this.img = this.cx.createImageData(288, 192); this.u32 = new Uint32Array(this.img.data.buffer); this.px = new Uint8Array(300 * 216); this.pal = new Uint32Array(16).fill(0xFF000000); this.at = 0; this.dirty = true; }
    reset() { this.px.fill(0); this.pal.fill(0xFF000000); this.at = 0; this.dirty = true; }
    seek(sec) { const t = Math.max(0, Math.min(this.n, Math.floor(sec * 300))); if (t < this.at) this.reset(); while (this.at < t) this.pkt(this.at++); if (this.dirty) { this.dirty = false; const { px, pal, u32 } = this; for (let y = 0, o = 0; y < 192; y++) for (let x = 0, i = (y + 12) * 300 + 6; x < 288; x++) u32[o++] = pal[px[i++]]; this.cx.putImageData(this.img, 0, 0); } return this.cv; }
    pkt(i) {
      const b = this.b, o = i * 24; if ((b[o] & 63) !== 9) return; const c = b[o + 1] & 63, d = o + 4, px = this.px; this.dirty = true;
      if (c === 1) { if ((b[d + 1] & 15) === 0 || true) px.fill(b[d] & 15); }
      else if (c === 2) { const k = b[d] & 15; for (let y = 0; y < 216; y++) for (let x = 0; x < 300; x++) if (y < 12 || y >= 204 || x < 6 || x >= 294) px[y * 300 + x] = k; }
      else if (c === 6 || c === 38) { const k0 = b[d] & 15, k1 = b[d + 1] & 15, y0 = (b[d + 2] & 31) * 12, x0 = (b[d + 3] & 63) * 6; if (y0 > 204 || x0 > 294) return; for (let y = 0; y < 12; y++) { const r = b[d + 4 + y]; for (let x = 0; x < 6; x++) { const k = r >> (5 - x) & 1 ? k1 : k0, q = (y0 + y) * 300 + x0 + x; px[q] = c === 38 ? px[q] ^ k : k; } } }
      else if (c === 20 || c === 24) { const k = b[d] & 15, h = (b[d + 1] & 48) >> 4, v = (b[d + 2] & 48) >> 4, dx = h === 1 ? 6 : h === 2 ? -6 : 0, dy = v === 1 ? 12 : v === 2 ? -12 : 0; if (!dx && !dy) return; const s = px.slice(); for (let y = 0; y < 216; y++) for (let x = 0; x < 300; x++) { let sx = x - dx, sy = y - dy; const out = sx < 0 || sx >= 300 || sy < 0 || sy >= 216; if (out && c === 20) { px[y * 300 + x] = k; continue; } sx = (sx + 300) % 300; sy = (sy + 216) % 216; px[y * 300 + x] = s[sy * 300 + sx]; } }
      else if (c === 30 || c === 31) { const z = c === 31 ? 8 : 0; for (let j = 0; j < 8; j++) { const p = b[d + j * 2] & 63, q = b[d + j * 2 + 1] & 63, r = p >> 2, g = (p & 3) << 2 | q >> 4 & 3, l = q & 15; this.pal[z + j] = 0xFF000000 | l * 17 << 16 | g * 17 << 8 | r * 17; } }
    }
  }

  /* LRC, including word times <mm:ss.xx> */
  function lrc(s) {
    const out = []; let off = 0; const tm = (a, b) => +a * 60 + +b.replace(',', '.');
    for (const ln of s.split(/\r?\n/)) {
      const of = ln.match(/^\[offset:\s*([+-]?\d+)/i); if (of) { off = -of[1] / 1000; continue; }
      const ts = [...ln.matchAll(/\[(\d+):(\d+(?:[.,:]\d+)?)\]/g)]; if (!ts.length) continue; const body = ln.replace(/\[[^\]]*\]/g, '');
      for (const t of ts) { const t0 = tm(t[1], t[2].replace(':', '.')); const ws = [...body.matchAll(/(?:<(\d+):(\d+(?:\.\d+)?)>)?([^<]+)/g)]; const w = ws.some(x => x[1]) ? ws.map(x => [x[1] ? tm(x[1], x[2]) : t0, x[3]]) : null; out.push({ t: t0, w, s: body.replace(/<[^>]*>/g, '').trim() }); }
    }
    out.sort((a, b) => a.t - b.t); out.forEach((l, i) => { l.t += off; if (l.w) { l.w.forEach(x => x[0] += off); } else l.w = [[l.t, l.s]]; l.e = i + 1 < out.length ? out[i + 1].t + off : l.t + 5; }); return out.filter(l => l.w.some(x => x[1].trim()));
  }
  return { tags, unzip, CDG, lrc };
})();
