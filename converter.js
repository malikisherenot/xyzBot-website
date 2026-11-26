'use strict';
/* xyzBot macro converter. Every format xyzBot can import  ->  .xyz   and   .xyz  ->  every one of them.
   A macro is { tps, seed (BigInt), levelId, inputs: [{tick, button 1..3, down, p2}], tpsChanges: [{tick, tps}] }.
   Position fixes (Frame Fixes, Input Fixes ...) are not converted, only the inputs, the TPS and the seed. */
(function (root) {

/* ---------------- reading helpers ---------------- */
class Rd {
  constructor(u8) { this.d = u8; this.at = 0; this.fail = false; this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); }
  left() { return this.fail || this.at >= this.d.length ? 0 : this.d.length - this.at; }
  u(w) { if (this.left() < w) { this.fail = true; return 0; } let v = 0; for (let i = 0; i < w; i++) v += this.d[this.at + i] * 2 ** (8 * i); this.at += w; return v; }
  big(w) { if (this.left() < w) { this.fail = true; return 0n; } let v = 0n; for (let i = 0; i < w; i++) v |= BigInt(this.d[this.at + i]) << BigInt(8 * i); this.at += w; return v; }
  f32() { if (this.left() < 4) { this.fail = true; return 0; } const v = this.dv.getFloat32(this.at, true); this.at += 4; return v; }
  f64() { if (this.left() < 8) { this.fail = true; return 0; } const v = this.dv.getFloat64(this.at, true); this.at += 8; return v; }
  f32be() { if (this.left() < 4) { this.fail = true; return 0; } const v = this.dv.getFloat32(this.at, false); this.at += 4; return v; }
  f64be() { if (this.left() < 8) { this.fail = true; return 0; } const v = this.dv.getFloat64(this.at, false); this.at += 8; return v; }
  leb() { let v = 0, m = 1; for (let i = 0; i < 9; i++) { const b = this.u(1); if (this.fail) return 0; v += (b & 127) * m; if (!(b & 128)) return v; m *= 128; } this.fail = true; return 0; }
  lebBig() { let v = 0n, s = 0n; for (let i = 0; i < 10; i++) { const b = this.u(1); if (this.fail) return 0n; v |= BigInt(b & 127) << s; if (!(b & 128)) return v; s += 7n; } this.fail = true; return 0n; }
}
const dec = new TextDecoder('utf-8');
const enc = new TextEncoder();
const newMacro = () => ({ tps: 240, seed: 0n, levelId: 0, inputs: [], tpsChanges: [] });
const toBig = (v) => { try { return BigInt(v); } catch (e) { return 0n; } };

function finish(m) {
  const by = (a, b) => a.tick - b.tick;
  m.inputs = m.inputs.map((x, i) => [x, i]).sort((a, b) => a[0].tick - b[0].tick || a[1] - b[1]).map((p) => p[0]);
  m.tpsChanges.sort(by);
  const tc = []; let cur = m.tps;
  for (const c of m.tpsChanges) {
    if (c.tick === 0 || c.tps < 1) continue;
    if (tc.length && tc[tc.length - 1].tick === c.tick) tc[tc.length - 1].tps = c.tps; else tc.push({ tick: c.tick, tps: c.tps });
  }
  m.tpsChanges = [];
  for (const c of tc) { if (c.tps !== cur) m.tpsChanges.push(c); cur = c.tps; }
  if (!m.inputs.length) throw new Error('The macro has no inputs');
  return m;
}

/* ---------------- .xyz ---------------- */
const unzz = (z) => (z % 2 === 0 ? z / 2 : -(z + 1) / 2);

function unlz(p, raw) {
  const out = new Uint8Array(raw); let n = 0; const r = new Rd(p);
  for (;;) {
    const ll = r.leb(); if (r.fail || ll > r.left() || n + ll > raw) throw new Error('Corrupt .xyz data');
    out.set(p.subarray(r.at, r.at + ll), n); n += ll; r.at += ll;
    const ml = r.leb(); if (r.fail) throw new Error('Corrupt .xyz data');
    if (ml === 0) break;
    const off = r.leb(); if (r.fail || off === 0 || off > n || n + ml > raw) throw new Error('Corrupt .xyz data');
    for (let k = 0; k < ml; k++) { out[n] = out[n - off]; n++; }
  }
  if (n !== raw) throw new Error('Corrupt .xyz data');
  return out;
}

function readXyz(d) {
  const magic = dec.decode(d.subarray(0, 4));
  const ver = { XYZ6: 6, XYZ5: 5, XYZ4: 4, XYZ3: 3, XYZ2: 2 }[magic] || 0;
  if (!ver) throw new Error(magic === 'XYZM' ? 'This .xyz is from a very old xyzBot (XYZM) and is not supported' : 'Not an .xyz macro');
  const head = new Rd(d); head.at = 4;
  const rawSize = head.leb();
  if (head.fail || rawSize > 2 ** 30) throw new Error('Corrupt .xyz header');
  const r = new Rd(unlz(d.subarray(head.at), rawSize));
  const m = newMacro();
  m.tps = r.leb(); r.leb(); m.seed = r.lebBig(); m.levelId = unzz(r.leb());
  let dl = false, ex = false;
  if (ver >= 3) r.leb();                       // start x
  if (ver === 4) r.leb();                      // anchor spacing
  if (ver >= 5) {
    const fl = r.leb(); dl = !!(fl & 4); ex = !!(fl & 8);
    if (fl & 1) r.leb();
    if (fl & 2) {
      const n = r.leb(); let prev = 0;
      if (r.fail || n > r.d.length) throw new Error('Corrupt .xyz header');
      for (let i = 0; i < n; i++) { prev += r.leb(); m.tpsChanges.push({ tick: prev, tps: r.leb() }); }
    }
  }
  const ni = r.leb(); r.leb();
  if (r.fail || ni > r.d.length) throw new Error('Corrupt .xyz header');
  if (dl) {
    let prev = 0; const sh = ex ? 4 : 3, mod = 2 ** sh; const held = new Array(6).fill(false);
    for (let i = 0; i < ni; i++) {
      const v = r.leb(); const st = v % mod; prev += unzz(Math.floor(v / mod));
      const t = Math.floor((prev + 8) / 16);
      const button = (st & 3) + 1, p2 = !!((st >> 2) & 1), k = (button - 1) * 2 + (p2 ? 1 : 0);
      const down = ex ? !!((st >> 3) & 1) : !held[k]; held[k] = down;
      if (button > 3) throw new Error('Corrupt .xyz inputs');
      m.inputs.push({ tick: Math.max(t, 0), button, down, p2 });
    }
  } else {
    let last = 0; const ticks = [];
    for (let i = 0; i < ni; i++) { last += r.leb(); ticks.push(last); }
    for (let i = 0; i < ni; i++) { const c = r.u(1); m.inputs.push({ tick: ticks[i], button: (c & 3) + 1, down: !!(c & 4), p2: !!(c & 8) }); }
  }
  if (r.fail) throw new Error('Truncated .xyz macro');
  return finish(m);
}

const putV = (b, v) => { v = Number(v); while (v >= 128) { b.push((v % 128) | 128); v = Math.floor(v / 128); } b.push(v); };
const putVBig = (b, v) => { v = BigInt(v); while (v >= 128n) { b.push(Number(v & 127n) | 128); v >>= 7n; } b.push(Number(v)); };
const zz = (v) => (v >= 0 ? v * 2 : -v * 2 - 1);

function lz(inp) {                               // same simple LZ the mod uses
  const out = []; const n = inp.length; const head = new Int32Array(1 << 16).fill(-1); let i = 0, lit = 0;
  const hash = (k) => (Math.imul(inp[k] | inp[k + 1] << 8 | inp[k + 2] << 16 | inp[k + 3] << 24, 2654435761) >>> 16);
  const flush = (to, ml, off) => { putV(out, to - lit); for (let k = lit; k < to; k++) out.push(inp[k]); putV(out, ml); if (ml) putV(out, off); };
  while (i + 4 <= n) {
    const h = hash(i), c = head[h]; head[h] = i;
    if (c >= 0) {
      let l = 0; while (i + l < n && inp[c + l] === inp[i + l] && l < (1 << 20)) l++;
      if (l >= 4) { flush(i, l, i - c); for (let k = 1; k < l && i + k + 4 <= n; k++) head[hash(i + k)] = i + k; i += l; lit = i; continue; }
    }
    i++;
  }
  flush(n, 0, 0);
  return Uint8Array.from(out);
}

function writeXyz(m) {
  const b = []; const tc = m.tpsChanges.length > 0;
  const ticks = m.inputs.reduce((a, x) => Math.max(a, x.tick), 0);
  putV(b, m.tps); putV(b, ticks); putVBig(b, m.seed); putV(b, zz(m.levelId || 0)); putV(b, 0);
  if (tc) {
    putV(b, 2); putV(b, m.tpsChanges.length); let prev = 0;
    for (const c of m.tpsChanges) { putV(b, c.tick - prev); putV(b, c.tps); prev = c.tick; }
  }
  putV(b, m.inputs.length); putV(b, 0);
  let last = 0; for (const i of m.inputs) { putV(b, i.tick - last); last = i.tick; }
  for (const i of m.inputs) b.push(((i.button - 1) & 3) | (i.down ? 4 : 0) | (i.p2 ? 8 : 0));
  const raw = Uint8Array.from(b), packed = lz(raw), hdr = [88, 89, 90, tc ? 53 : 51];
  putV(hdr, raw.length);
  const out = new Uint8Array(hdr.length + packed.length); out.set(hdr); out.set(packed, hdr.length);
  return out;
}

/* ---------------- msgpack (for .gdr) ---------------- */
function msgDecode(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let p = 0;
  const str = (n) => { const s = dec.decode(u8.subarray(p, p + n)); p += n; return s; };
  const arr = (n) => { const a = []; for (let i = 0; i < n; i++) a.push(val()); return a; };
  const map = (n) => { const o = {}; for (let i = 0; i < n; i++) { const k = val(); o[k] = val(); } return o; };
  function val() {
    const t = u8[p++];
    if (t <= 0x7f) return t; if (t >= 0xe0) return t - 256;
    if (t >= 0xa0 && t <= 0xbf) return str(t & 31);
    if (t >= 0x90 && t <= 0x9f) return arr(t & 15);
    if (t >= 0x80 && t <= 0x8f) return map(t & 15);
    switch (t) {
      case 0xc0: return null; case 0xc2: return false; case 0xc3: return true;
      case 0xca: { const v = dv.getFloat32(p); p += 4; return v; }
      case 0xcb: { const v = dv.getFloat64(p); p += 8; return v; }
      case 0xcc: return u8[p++];
      case 0xcd: { const v = dv.getUint16(p); p += 2; return v; }
      case 0xce: { const v = dv.getUint32(p); p += 4; return v; }
      case 0xcf: { const v = dv.getBigUint64(p); p += 8; return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v; }
      case 0xd0: return dv.getInt8(p++);
      case 0xd1: { const v = dv.getInt16(p); p += 2; return v; }
      case 0xd2: { const v = dv.getInt32(p); p += 4; return v; }
      case 0xd3: { const v = dv.getBigInt64(p); p += 8; return Number(v); }
      case 0xd9: { const n = u8[p++]; return str(n); }
      case 0xda: { const n = dv.getUint16(p); p += 2; return str(n); }
      case 0xdb: { const n = dv.getUint32(p); p += 4; return str(n); }
      case 0xc4: { const n = u8[p++]; p += n; return null; }
      case 0xc5: { const n = dv.getUint16(p); p += 2 + n; return null; }
      case 0xdc: { const n = dv.getUint16(p); p += 2; return arr(n); }
      case 0xdd: { const n = dv.getUint32(p); p += 4; return arr(n); }
      case 0xde: { const n = dv.getUint16(p); p += 2; return map(n); }
      case 0xdf: { const n = dv.getUint32(p); p += 4; return map(n); }
      default: throw new Error('Not a msgpack file');
    }
  }
  return val();
}

function msgEncode(v) {
  const o = [];
  const u32 = (x) => o.push((x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255);
  function put(v) {
    if (v === null || v === undefined) o.push(0xc0);
    else if (typeof v === 'boolean') o.push(v ? 0xc3 : 0xc2);
    else if (typeof v === 'bigint') { o.push(0xcf); for (let s = 56n; s >= 0n; s -= 8n) o.push(Number((v >> s) & 255n)); }
    else if (typeof v === 'number') {
      if (!Number.isInteger(v)) { o.push(0xcb); const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, v); for (let i = 0; i < 8; i++) o.push(b.getUint8(i)); }
      else if (v >= 0 && v < 128) o.push(v);
      else if (v >= 0 && v < 65536) o.push(0xcd, v >> 8, v & 255);
      else if (v >= 0 && v < 2 ** 32) { o.push(0xce); u32(v); }
      else if (v >= 0) { o.push(0xcf); u32(Math.floor(v / 2 ** 32)); u32(v >>> 0); }
      else if (v >= -32) o.push(256 + v);
      else { o.push(0xd2); u32(v >>> 0); }
    } else if (typeof v === 'string') {
      const b = enc.encode(v);
      if (b.length < 32) o.push(0xa0 | b.length); else if (b.length < 256) o.push(0xd9, b.length); else o.push(0xda, b.length >> 8, b.length & 255);
      for (const c of b) o.push(c);
    } else if (Array.isArray(v)) {
      if (v.length < 16) o.push(0x90 | v.length); else if (v.length < 65536) o.push(0xdc, v.length >> 8, v.length & 255); else { o.push(0xdd); u32(v.length); }
      for (const x of v) put(x);
    } else {
      const k = Object.keys(v);
      if (k.length < 16) o.push(0x80 | k.length); else o.push(0xde, k.length >> 8, k.length & 255);
      for (const key of k) { put(key); put(v[key]); }
    }
  }
  put(v);
  return Uint8Array.from(o);
}

/* ---------------- .gdr / .gdr.json / .echo.json ---------------- */
function legacyOffset(bot, ver) {
  if (bot !== 'xdBot') return 0;
  if (ver && ver[0] === 'v') ver = ver.slice(1);
  const parts = (ver || '').split('.');
  if (parts.length !== 3) return 1;
  const n = (s) => (/^\d+$/.test(s) ? parseInt(s, 10) : 0);
  const a = n(parts[0]), b = n(parts[1]), c = n(parts[2]);
  return a > 2 || (a === 2 && (b > 3 || (b === 3 && c >= 6))) ? 0 : 1;
}
const num = (o, k, d) => (o && typeof o[k] === 'number' ? o[k] : d);
const bool = (o, k, d) => (o && typeof o[k] === 'boolean' ? o[k] : d);

function readEchoJson(j) {
  const cur = j.format === 'echo'; const m = newMacro();
  m.tps = Math.max(1, Math.round(num(j, 'fps', 240)));
  if (!Array.isArray(j.inputs)) throw new Error('The macro has no inputs');
  for (const i of j.inputs) {
    if (!i || typeof i !== 'object') continue;
    let btn = 1;
    if (typeof i.button === 'string') btn = i.button === 'left' ? 2 : i.button === 'right' ? 3 : 1;
    else if (typeof i.button === 'number') btn = Math.min(3, Math.max(1, i.button | 0));
    const frame = Math.max(0, Math.trunc(num(i, 'frame', 0)));
    const p2 = cur ? num(i, 'player', 1) === 2 : bool(i, 'player_2', false), down = cur ? bool(i, 'down', false) : bool(i, 'holding', false);
    m.inputs.push({ tick: frame, button: btn, down, p2 });
  }
  if (typeof j.seed === 'string') m.seed = toBig(j.seed.replace(/\D/g, '') || '0'); else if (typeof j.seed === 'number' || typeof j.seed === 'bigint') m.seed = BigInt(j.seed);
  return finish(m);
}

function readGdrObject(j) {
  if (!j || typeof j !== 'object' || !Array.isArray(j.inputs)) throw new Error('Not a GDR macro');
  const first = j.inputs[0];
  if (j.format === 'echo' || (first && typeof first === 'object' && ('holding' in first || 'player_2' in first))) return readEchoJson(j);
  const bot = j.bot || {}; const off = legacyOffset(bot.name || '', bot.version || '');
  const m = newMacro(); m.tps = Math.max(1, Math.round(num(j, 'framerate', 240)));
  for (const i of j.inputs) {
    if (!i || typeof i.frame !== 'number') continue;
    const btn = num(i, 'btn', 1); if (btn < 1 || btn > 3) continue;
    m.inputs.push({ tick: Math.max(0, Math.trunc(i.frame) + off), button: btn, down: bool(i, 'down', false), p2: bool(i, '2p', false) });
  }
  if (j.seed !== undefined && (typeof j.seed === 'number' || typeof j.seed === 'bigint')) { try { m.seed = BigInt(j.seed); if (m.seed < 0n) m.seed += 1n << 64n; } catch (e) { /* keep 0 */ } }
  if (j.level && typeof j.level.id === 'number') m.levelId = j.level.id;
  return finish(m);
}

function readGdr(d) {
  const first = d.findIndex((c) => c > 32);
  if (first >= 0 && d[first] === 0x7b) { // JSON; big seeds are kept exactly
    const text = dec.decode(d).replace(/"seed"\s*:\s*(\d{16,})/, '"seed":"$1"');
    const j = JSON.parse(text); if (typeof j.seed === 'string') j.seed = BigInt(j.seed);
    return readGdrObject(j);
  }
  return readGdrObject(msgDecode(d));
}

function gdrObject(m) {
  return {
    bot: { name: 'xyzBot', version: 'converter' }, framerate: m.tps, seed: m.seed, level: { id: m.levelId || 0, name: '' },
    inputs: m.inputs.map((i) => ({ frame: i.tick, btn: i.button, '2p': i.p2, down: i.down })),
  };
}
function writeGdrJson(m) {
  const o = gdrObject(m); o.seed = '__SEED__';
  return enc.encode(JSON.stringify(o, null, 1).replace('"__SEED__"', m.seed.toString()));
}
function writeGdrMsgpack(m) { return msgEncode(gdrObject(m)); }
function writeEchoJson(m) {
  const o = { format: 'echo', fps: m.tps, seed: m.seed.toString(), inputs: m.inputs.map((i) => ({ frame: i.tick, button: i.button, player: i.p2 ? 2 : 1, down: i.down })) };
  return enc.encode(JSON.stringify(o, null, 1));
}

/* ---------------- .gdr2 ---------------- */
function readGdr2(d) {
  const r = new Rd(d); r.at = 3;
  const str = () => { const n = r.leb(); if (r.fail || n > 0xFFFF || r.left() < n) { r.fail = true; return ''; } const s = dec.decode(d.subarray(r.at, r.at + n)); r.at += n; return s; };
  r.leb(); const inputTag = str(); str(); str(); r.f32be(); r.leb();
  const fps = r.f64be(); const seed = r.lebBig(); r.leb(); r.leb();
  const platformer = r.leb() !== 0; str(); r.leb(); const levelId = r.leb(); str();
  const extSize = r.leb();
  if (r.fail || extSize > r.left()) throw new Error('Corrupt GDR2 header');
  r.at += extSize;
  const m = newMacro(); m.tps = Math.max(1, Math.round(Number.isFinite(fps) ? fps : 240)); m.seed = seed; m.levelId = levelId;
  const deaths = r.leb(); for (let i = 0; i < deaths && !r.fail; i++) r.leb();
  r.leb(); let p1 = r.leb();
  if (r.fail) throw new Error('Corrupt GDR2 header');
  const hasExt = inputTag.length > 0; let prev = 0, p2 = p1 === 0;
  while (r.left() > 0 && !r.fail) {
    const packed = r.leb(); const down = packed % 2 === 1; let frame, btn;
    if (platformer) { frame = Math.floor(packed / 8) + prev; btn = Math.floor(packed / 2) % 4; } else { frame = Math.floor(packed / 2) + prev; btn = 1; }
    if (hasExt) { const sz = r.leb(); if (r.fail || sz > r.left()) throw new Error('Corrupt GDR2 input'); r.at += sz; }
    if (btn >= 1 && btn <= 3) m.inputs.push({ tick: frame, button: btn, down, p2 });
    prev = frame;
    if (p1 > 0 && --p1 === 0) { prev = 0; p2 = true; }
  }
  if (r.fail) throw new Error('Truncated GDR2 macro');
  return finish(m);
}
function writeGdr2(m) {
  const b = [71, 68, 82];
  const str = (s) => { const e = enc.encode(s); putV(b, e.length); for (const c of e) b.push(c); };
  const f32be = (v) => { const x = new DataView(new ArrayBuffer(4)); x.setFloat32(0, v); for (let i = 0; i < 4; i++) b.push(x.getUint8(i)); };
  const f64be = (v) => { const x = new DataView(new ArrayBuffer(8)); x.setFloat64(0, v); for (let i = 0; i < 8; i++) b.push(x.getUint8(i)); };
  const platformer = m.inputs.some((i) => i.button !== 1);
  putV(b, 1); str(''); str('xyzBot'); str(''); f32be(0); putV(b, 0);
  f64be(m.tps); putVBig(b, m.seed); putV(b, 0); putV(b, 0); putV(b, platformer ? 1 : 0);
  str('xyzBot'); putV(b, 0); putV(b, Math.max(0, m.levelId || 0)); str(''); putV(b, 0);
  putV(b, 0); putV(b, 0);
  const p1 = m.inputs.filter((i) => !i.p2), p2 = m.inputs.filter((i) => i.p2);
  putV(b, p1.length);
  for (const list of [p1, p2]) {
    let prev = 0;
    for (const i of list) { const delta = i.tick - prev; putV(b, platformer ? delta * 8 + (i.button & 3) * 2 + (i.down ? 1 : 0) : delta * 2 + (i.down ? 1 : 0)); prev = i.tick; }
  }
  return Uint8Array.from(b);
}

/* ---------------- text formats: .xd .txt .csv ---------------- */
function readXd(text) {
  const m = newMacro(); let mult = 1;
  for (let line of text.split('\n')) {
    line = line.replace(/\r$/, ''); if (!line) continue;
    const a = line.split('|');
    if (a.length < 4) { const fps = parseFloat(a[0]); mult = a[0] === 'android' ? 4 : (fps > 0 ? 240 / fps : 1); continue; }
    const frame = Math.round((parseFloat(a[0]) || 0) * mult), btn = Math.trunc(parseFloat(a[2]) || 0);
    if (a.length > 4 && a[4] === '1') continue;                      // a position line, not an input
    if (btn >= 1 && btn <= 3 && frame >= 0) m.inputs.push({ tick: frame, button: btn, down: a[1] === '1', p2: a[3] === '1' });
  }
  return finish(m);
}
const writeXd = (m) => enc.encode(m.tps + '\n' + m.inputs.map((i) => `${i.tick}|${i.down ? 1 : 0}|${i.button}|${i.p2 ? 1 : 0}`).join('\n') + '\n');

function readText(text) {
  const lines = text.split('\n'); const firstLine = lines.find((l) => l.trim() && l.trim() !== '\r');
  if (firstLine && /^\s*[\d.]+\s*$/.test(firstLine)) {                   // plain echo: fps, then "frame hold player"
    const t = text.trim().split(/\s+/).map(Number);
    if (t[0] >= 1 && (t.length - 1) % 3 === 0) {
      const m = newMacro(); m.tps = Math.round(t[0]);
      for (let k = 1; k + 2 < t.length; k += 3) if (t[k] >= 0) m.inputs.push({ tick: t[k], button: 1, down: t[k + 1] !== 0, p2: t[k + 2] !== 0 });
      if (m.inputs.length) return finish(m);
    }
  }
  const m = newMacro();
  for (const raw of lines) {
    const line = raw.trim(); if (!line || line[0] === '#') continue;
    if (line.startsWith('tps=')) { m.tps = Math.max(1, parseInt(line.slice(4), 10) || 240); continue; }
    const t = line.replace(/,/g, ' ').split(/\s+/).map(Number);
    if (t.length < 3 || t.slice(0, 3).some((x) => Number.isNaN(x))) continue;
    if (t[1] < 1 || t[1] > 3) continue;
    m.inputs.push({ tick: t[0], button: t[1], down: t[2] !== 0, p2: (t[3] || 0) !== 0 });
  }
  return finish(m);
}
const writeTxt = (m) => enc.encode(`tps=${m.tps}\n` + m.inputs.map((i) => `${i.tick} ${i.button} ${i.down ? 1 : 0} ${i.p2 ? 1 : 0}`).join('\n') + '\n');
const writeCsv = (m) => enc.encode(`tps=${m.tps}\n` + m.inputs.map((i) => `${i.tick},${i.button},${i.down ? 1 : 0},${i.p2 ? 1 : 0}`).join('\n') + '\n');

/* ---------------- .slc (Silicate) ---------------- */
function readSlc(d) {
  const tag = dec.decode(d.subarray(0, 8));
  if (tag === 'SLC3RPLY') return readSlc3(d);
  if (tag.startsWith('SILL')) return readSlc2(d);
  return readSlc1(d);
}
function slcWalk(m) {
  const w = { m, frame: 0, attempt: 0, tps: 240, startTps: 240, seed: 0n };
  w.press = (btn, down, p2) => { const local = w.frame - w.attempt; if (local < 0 || local > 0x7fffffff) return; m.inputs.push({ tick: local, button: btn, down, p2 }); };
  w.restart = (seed, has) => { m.inputs = []; m.tpsChanges = []; w.startTps = w.tps; w.attempt = w.frame + 1; if (has) w.seed = seed; };
  w.setTps = (v) => { if (!Number.isFinite(v) || v < 1) return; w.tps = v; if (w.frame <= w.attempt) w.startTps = v; else if (w.frame - w.attempt <= 0x7fffffff) m.tpsChanges.push({ tick: w.frame - w.attempt, tps: Math.round(v) }); };
  w.state3 = (v) => { w.frame += Math.floor(v / 16); const btn = Math.floor(v / 4) % 4, p2 = Math.floor(v / 2) % 2 === 1; if (btn === 0) { w.press(1, true, p2); w.press(1, false, p2); } else w.press(btn, v % 2 === 1, p2); };
  return w;
}
function readSlc3(d) {
  const r = new Rd(d); r.at = 8; const metaSize = r.u(2);
  if (metaSize < 16 || r.left() < metaSize + 1) throw new Error('Corrupt Silicate v3 header');
  const metaStart = r.at; const m = newMacro(); const w = slcWalk(m);
  const tps = r.f64(); w.tps = w.startTps = Number.isFinite(tps) && tps >= 1 ? tps : 240; w.seed = r.big(8);
  r.at = metaStart + metaSize;
  const end = d[d.length - 1] === 0xCC ? d.length - 1 : d.length;
  while (!r.fail && end - r.at >= 12) {
    const id = r.u(4); const size = Number(r.big(8) & ((1n << 56n) - 1n));
    if (size > end - r.at) throw new Error('Corrupt Silicate v3 atom');
    const atomEnd = size === 0 ? end : r.at + size;
    if (id === 1) {
      if (atomEnd - r.at < 8) throw new Error('Corrupt Silicate v3 actions');
      r.u(8);
      while (!r.fail && atomEnd - r.at >= 2) {
        const h = r.u(2), kind = h >> 14;
        if (kind === 0 || kind === 1) {
          const width = 1 << ((h >> 12) & 3), len = 1 << ((h >> 8) & 15), reps = kind === 1 ? 2 ** ((h >> 3) & 31) : 1;
          if (atomEnd - r.at < width * len) throw new Error('Corrupt Silicate v3 section');
          const cluster = []; for (let k = 0; k < len; k++) cluster.push(width === 8 ? Number(r.big(8)) : r.u(width));
          if (reps > 1 && len * reps > 50000000) throw new Error('Silicate v3 repeat too large');
          for (let k = 0; k < reps; k++) for (const v of cluster) w.state3(v);
        } else if (kind === 2) {
          const width = 1 << ((h >> 8) & 3);
          if (atomEnd - r.at < width) throw new Error('Corrupt Silicate v3 special');
          w.frame += width === 8 ? Number(r.big(8)) : r.u(width);
          const sp = (h >> 10) & 15;
          if (sp === 3) w.setTps(r.f64()); else if (sp <= 2) w.restart(r.big(8), true); else if (sp !== 4) throw new Error('Unknown Silicate v3 section');
        } else throw new Error('Unknown Silicate v3 section');
      }
    }
    r.at = atomEnd;
  }
  if (r.fail) throw new Error('Truncated Silicate v3 macro');
  m.tps = Math.round(w.startTps); m.seed = w.seed;
  return finish(m);
}
function readSlc2(d) {
  const r = new Rd(d); r.at = 4; const m = newMacro(); const w = slcWalk(m);
  const tps = r.f64(); w.tps = w.startTps = Number.isFinite(tps) && tps >= 1 ? tps : 240;
  const metaSize = r.u(8);
  if (metaSize > r.left()) throw new Error('Corrupt Silicate v2 header');
  if (metaSize >= 8) { const keep = r.at; w.seed = r.big(8); r.at = keep; }
  r.at += metaSize; r.u(8); const blobCount = r.u(8);
  if (r.fail || blobCount > r.left() / 24) throw new Error('Corrupt Silicate v2 header');
  const blobs = []; for (let i = 0; i < blobCount; i++) blobs.push({ size: r.u(8), start: r.u(8), len: r.u(8) });
  for (const b of blobs) {
    if (b.size < 1 || b.size > 8) throw new Error('Corrupt Silicate v2 blob');
    for (let i = 0; i < b.len && !r.fail; i++) {
      const st = b.size > 6 ? Number(r.big(b.size)) : r.u(b.size);
      w.frame += Math.floor(st / 32);
      const type = Math.floor(st / 4) % 8, p2 = Math.floor(st / 2) % 2 === 1, hold = st % 2 === 1;
      if (type === 7) w.setTps(r.f64()); else if (type >= 1 && type <= 3) w.press(type, hold, p2); else if (type === 4 || type === 5) w.restart(0n, false);
    }
  }
  if (r.fail) throw new Error('Truncated Silicate v2 macro');
  m.tps = Math.round(w.startTps); m.seed = w.seed;
  return finish(m);
}
function readSlc1(d) {
  if (d.length < 12) throw new Error('Not a Silicate macro');
  const r = new Rd(d); const tps = r.f64(), len = r.u(4);
  if (!(tps >= 1 && tps < 1e7) || len > (d.length - 12) / 4) throw new Error('Not a Silicate macro');
  const m = newMacro(); m.tps = Math.round(tps);
  for (let k = 0; k < len; k++) { const st = r.u(4); const btn = (st & 6) >> 1; if (btn < 1 || btn > 3) continue; m.inputs.push({ tick: Math.floor(st / 16), button: btn, down: !!(st & 1), p2: !!(st & 8) }); }
  if (d.length >= 12 + 4 * len + 8) m.seed = r.big(8);
  return finish(m);
}
function writeSlc(m) {       // the simple v1 layout: tps, count, one 32 bit state per input, seed
  const out = new Uint8Array(12 + 4 * m.inputs.length + 8); const dv = new DataView(out.buffer);
  dv.setFloat64(0, m.tps, true); dv.setUint32(8, m.inputs.length, true);
  m.inputs.forEach((i, k) => dv.setUint32(12 + 4 * k, ((i.tick * 16) + (i.p2 ? 8 : 0) + (i.button << 1) + (i.down ? 1 : 0)) >>> 0, true));
  dv.setBigUint64(12 + 4 * m.inputs.length, BigInt.asUintN(64, m.seed), true);
  return out;
}

/* ---------------- .tcm (TCBot) ---------------- */
const TCM_HEAD = [0x9f, 0x88, 0x89, 0x84, 0x9f, 0x3b, 0x1d, 0xd8, 0xcc, 0xa1, 0x86, 0x8a, 0x88, 0x99, 0x84, 0x00];
function readTcm(d) {
  if (d.length < 80 || TCM_HEAD.some((c, i) => d[i] !== c)) throw new Error('Not a TCBot macro');
  const version = d[16], flags = d[18]; const rate = new DataView(d.buffer, d.byteOffset).getFloat32(20, true);
  let tps = rate;
  if (version === 2 && !(flags & 2) && rate > 0) { tps = 1 / rate; const whole = Math.round(tps); if (whole > 0 && Math.fround(1 / whole) === rate) tps = whole; }
  const r = new Rd(d); r.at = 80; const m = newMacro(); let startTps = tps;
  const push = (frame, btn, down, p2) => { if (frame > 0x7fffffff) return; m.inputs.push({ tick: frame >= 2 ? frame - 2 : 0, button: btn, down, p2 }); };
  let ok = true;
  if (version === 1) {
    const amt = r.leb();
    for (let i = 0; i < amt && !r.fail; i++) {
      const frame = 1 + r.leb(); const data = r.u(1); if (r.fail) { ok = false; break; }
      const input = data & 7;
      if (input < 3) push(frame, input + 1, !!(data & 0x80), !!(data & 0x40)); else if (input <= 5) { m.inputs = []; m.tpsChanges = []; } else { ok = false; break; }
    }
    ok = ok && !r.fail;
  } else if (version === 2) {
    let frame = 1 + r.leb(), lastDelta = 0, info = 0, next = 0; if (r.fail) ok = false;
    while (ok) {
      if (next === 0) {
        if (r.left() === 0) break;
        const byte = r.u(1); info = byte >> 5; const btn = byte & 3, extra = !!(byte & 0x10);
        if (btn > 0) { const hold = !!(byte & 4), p2 = !!(byte & 8); push(frame, btn, hold, p2); if (extra) push(frame, btn, !hold, p2); next = 1; }
        else { const custom = (byte >> 2) & 3; if (custom === 3) next = extra ? 1 : 2; else { m.inputs = []; m.tpsChanges = []; frame = 0; next = extra ? 3 : 1; } }
      } else if (next === 1) {
        const magic = info & 1, blob = info >> 1; const base = magic ? lastDelta : 0; let res = base;
        if (blob !== 0) { res = base + r.u(blob === 3 ? 4 : blob); if (res !== 0) lastDelta = res; }
        if (r.fail) break; frame += res; next = 0;
      } else if (next === 2) {
        const v = r.f32(); if (r.fail) break;
        if (Number.isFinite(v) && v >= 1) { if (frame <= 2) startTps = v; else if (frame - 2 <= 0x7fffffff) m.tpsChanges.push({ tick: frame - 2, tps: Math.round(v) }); }
        next = 1;
      } else { r.u(8); if (r.fail) break; next = 1; }
    }
  } else ok = false;
  if (!ok) throw new Error('Unsupported or corrupt TCBot macro');
  m.tps = Math.max(1, Math.round(startTps));
  return finish(m);
}
function writeTcm(m) {
  const b = new Array(80).fill(0); TCM_HEAD.forEach((c, i) => { b[i] = c; }); b[16] = 1;
  const f = new DataView(new ArrayBuffer(4)); f.setFloat32(0, m.tps, true); for (let i = 0; i < 4; i++) b[20 + i] = f.getUint8(i);
  putV(b, m.inputs.length);
  for (const i of m.inputs) { putV(b, i.tick + 1); b.push(((i.button - 1) & 7) | (i.down ? 0x80 : 0) | (i.p2 ? 0x40 : 0)); }
  return Uint8Array.from(b);
}

/* ---------------- old .echo ---------------- */
function readEchoLegacy(d) {
  for (const sb of [32, 24]) for (const meta of [true, false]) { const m = parseEchoLegacy(d, sb, meta); if (m) { try { return finish(m); } catch (e) { /* try the next layout */ } } }
  throw new Error('Unsupported .echo: only the old SIMPLE / DEBUG / META .echo can be read. Export new ones from Echo as .echo.json, .gdr or .slc');
}
function parseEchoLegacy(d, sb, withMeta) {
  if (d.length < sb + 8) return null;
  const r0 = new Rd(d); r0.at = 16;
  let len, cap;
  if (sb === 32) { len = Number(r0.big(8)); cap = Number(r0.big(8)); } else { len = r0.u(4); cap = r0.u(4); }
  if (len < 4 || len > 7 || cap < len || cap > 15) return null;
  const name = dec.decode(d.subarray(0, len));
  if (!['SIMPLE', 'DEBUG', 'META', 'METADBG'].includes(name)) return null;
  const r = new Rd(d); r.at = sb; const fps = r.f32(); r.f32();
  if (withMeta) { r.f64(); r.u(4); const att = r.u(4) | 0; if (att < 0 || att > 100000000) return null; }
  if (r.fail || !Number.isFinite(fps) || fps < 1 || fps > 100000) return null;
  const debug = name === 'DEBUG' || name === 'METADBG'; const m = newMacro(); m.tps = Math.round(fps); let prev = -1;
  while (r.at < d.length) {
    if (r.left() < 6) return null;
    const number = r.u(4); const hold = r.u(1), p2 = r.u(1);
    if (hold > 1 || p2 > 1 || number > 100000000 || prev > number) return null;
    prev = number; m.inputs.push({ tick: number, button: 1, down: hold !== 0, p2: p2 !== 0 });
    if (debug) { r.f32(); r.f64(); r.f64(); r.f32(); r.f32(); if (r.fail) return null; }
  }
  return r.fail ? null : m;
}
function writeEchoLegacy(m) {   // the META layout: 32 byte string header, fps, end x, meta, then 6 bytes per input
  const out = new Uint8Array(32 + 8 + 16 + 6 * m.inputs.length); const dv = new DataView(out.buffer);
  out.set(enc.encode('META'), 0); dv.setBigUint64(16, 4n, true); dv.setBigUint64(24, 15n, true);
  dv.setFloat32(32, m.tps, true); dv.setFloat32(36, 0, true); dv.setFloat64(40, 0, true); dv.setInt32(48, 0, true); dv.setInt32(52, 0, true);
  m.inputs.forEach((i, k) => { const at = 56 + 6 * k; dv.setInt32(at, i.tick, true); out[at + 4] = i.down ? 1 : 0; out[at + 5] = i.p2 ? 1 : 0; });
  return out;
}

/* ---------------- .omega ---------------- */
function readOmega(d) {
  if (d.length < 8 || dec.decode(d.subarray(0, 5)) !== 'OMEGA') throw new Error('Not an OMEGA macro');
  if (d[5] !== 1) throw new Error('Unsupported OMEGA version');
  for (const interleaved of [true, false]) {
    const r = new Rd(d); r.at = 6; const tps = r.u(2), count = r.leb();
    if (r.fail || count > r.left() / 2) continue;
    const deltas = [], flags = [];
    if (interleaved) for (let i = 0; i < count; i++) { deltas.push(r.leb()); flags.push(r.u(1)); }
    else { for (let i = 0; i < count; i++) deltas.push(r.leb()); for (let i = 0; i < count; i++) flags.push(r.u(1)); }
    if (r.fail || r.at !== d.length) continue;
    const m = newMacro(); m.tps = tps || 240; let frame = 0;
    for (let i = 0; i < deltas.length; i++) { frame += deltas[i]; const fl = flags[i]; let btn = (fl >> 3) & 3; if (btn === 0) btn = 1; m.inputs.push({ tick: frame, button: btn, down: !!(fl & 1), p2: !!(fl & 2) }); }
    return finish(m);
  }
  throw new Error('Corrupt OMEGA macro');
}
function writeOmega(m) {
  const b = [79, 77, 69, 71, 65, 1, m.tps & 255, (m.tps >> 8) & 255]; putV(b, m.inputs.length); let prev = 0;
  for (const i of m.inputs) { putV(b, i.tick - prev); prev = i.tick; b.push((i.down ? 1 : 0) | (i.p2 ? 2 : 0) | (i.button << 3)); }
  return Uint8Array.from(b);
}

/* ---------------- detection and the public functions ---------------- */
const FORMATS = [
  { id: 'xyz', ext: '.xyz', label: '.xyz (xyzBot)', write: writeXyz },
  { id: 'gdr.json', ext: '.gdr.json', label: '.gdr.json (GDR JSON)', write: writeGdrJson },
  { id: 'gdr', ext: '.gdr', label: '.gdr (GDR msgpack)', write: writeGdrMsgpack },
  { id: 'gdr2', ext: '.gdr2', label: '.gdr2 (GDR2)', write: writeGdr2 },
  { id: 'xd', ext: '.xd', label: '.xd (xdBot)', write: writeXd },
  { id: 'slc', ext: '.slc', label: '.slc (Silicate, v1 layout)', write: writeSlc },
  { id: 'tcm', ext: '.tcm', label: '.tcm (TCBot)', write: writeTcm },
  { id: 'echo', ext: '.echo', label: '.echo (old Echo, META)', write: writeEchoLegacy },
  { id: 'echo.json', ext: '.echo.json', label: '.echo.json (Echo)', write: writeEchoJson },
  { id: 'omega', ext: '.omega', label: '.omega (OMEGA)', write: writeOmega },
  { id: 'txt', ext: '.txt', label: '.txt (tick button down player)', write: writeTxt },
  { id: 'csv', ext: '.csv', label: '.csv (tick,button,down,player)', write: writeCsv },
];

function detect(d, name) {
  const n = (name || '').toLowerCase(); const head = dec.decode(d.subarray(0, 8));
  if (head.startsWith('XYZ')) return 'xyz';
  if (head.startsWith('GDR')) return 'gdr2';
  if (head === 'SLC3RPLY' || head.startsWith('SILL')) return 'slc';
  if (head.startsWith('OMEGA')) return 'omega';
  if (d.length >= 16 && TCM_HEAD.every((c, i) => d[i] === c)) return 'tcm';
  if (['SIMPLE', 'DEBUG', 'META'].some((t) => head.startsWith(t))) return 'echo';
  const first = d.findIndex((c) => c > 32);
  if (first >= 0 && d[first] === 0x7b) return n.endsWith('.echo.json') ? 'echo.json' : 'gdr';
  if (n.endsWith('.slc')) return 'slc';
  if (n.endsWith('.gdr') || n.endsWith('.json')) return 'gdr';
  if (n.endsWith('.xd')) return 'xd';
  if (n.endsWith('.echo')) return 'echo';
  if (n.endsWith('.txt') || n.endsWith('.csv')) return 'text';
  const text = dec.decode(d.subarray(0, Math.min(d.length, 2000)));
  if (text.includes('|')) return 'xd';
  return 'text';
}

function parse(d, name) {
  const kind = detect(d, name); let m;
  switch (kind) {
    case 'xyz': m = readXyz(d); break;
    case 'gdr2': m = readGdr2(d); break;
    case 'gdr': case 'echo.json': m = readGdr(d); break;
    case 'slc': m = readSlc(d); break;
    case 'omega': m = readOmega(d); break;
    case 'tcm': m = readTcm(d); break;
    case 'echo': m = readEchoLegacy(d); break;
    case 'xd': m = readXd(dec.decode(d)); break;
    default: m = readText(dec.decode(d));
  }
  return { macro: m, kind };
}

const api = { FORMATS, parse, detect, readXyz, writeXyz, lz, unlz, msgEncode, msgDecode };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.xyzConv = api;
})(typeof window !== 'undefined' ? window : globalThis);
