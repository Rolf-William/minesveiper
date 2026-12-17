/* Minesveiper – klone av det klassiske minespillet.
 * Canvas-grafikk med animasjoner, partikkel-eksplosjoner og syntetisert lyd.
 * Fungerer offline som PWA (se sw.js). Ingen eksterne avhengigheter.
 */
(() => {
'use strict';

// ---------------------------------------------------------------- konfig
const DIFFS = {
  beginner:     { cols: 9,  rows: 9,  mines: 10, label: 'Lett' },
  intermediate: { cols: 16, rows: 16, mines: 40, label: 'Middels' },
  expert:       { cols: 30, rows: 16, mines: 99, label: 'Ekspert' },
};
const NUM_COLORS = [null, '#5aa9ff', '#56d68c', '#ff6464', '#b78cff', '#ffa24a', '#3fd9d2', '#eef2f7', '#a3adbb'];
const LONG_PRESS_MS = 380;
const REVEAL_MS = 230;

// ---------------------------------------------------------------- DOM
const $ = s => document.querySelector(s);
const canvas = $('#board');
const ctx = canvas.getContext('2d');
const fx = $('#fx');
const fctx = fx.getContext('2d');
const wrap = $('#boardWrap');
const mineCountEl = $('#mineCount');
const timerEl = $('#timer');
const faceBtn = $('#face');
const flagBtn = $('#flagMode');
const soundBtn = $('#sound');
const statsBtn = $('#stats');
const hintEl = $('#hint');
const overlay = $('#overlay');

// ---------------------------------------------------------------- lagring
const store = {
  get(k, d) { try { const v = localStorage.getItem('ms-' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ms-' + k, JSON.stringify(v)); } catch {} },
};

// ---------------------------------------------------------------- tilstand
let diffKey = DIFFS[store.get('diff', 'beginner')] ? store.get('diff', 'beginner') : 'beginner';
let cols, rows, mines, cells, state, flagsPlaced, openedCount, startTime, endTime;
let cs = 32, dpr = 1, sprites = null;
let flagMode = false;
let soundOn = store.get('sound', true);
let hover = -1, pressed = -1, chordCell = -1;
let mouseButtons = 0, chordGesture = false;
let touch = null;            // {id, idx, x, y, t, fired}
let particles = [];
let craters = [];
let pending = [];            // planlagte eksplosjoner {t, idx}
let shake = 0, flashA = 0;
let introT = 0, overlayAt = 0, overlayFn = null;
let boardRect = null;
const isTouchDevice = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

// ---------------------------------------------------------------- hjelpere
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
const easeOutBack = t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const easeInBack = t => { const c1 = 1.70158, c3 = c1 + 1; return c3 * t * t * t - c1 * t * t; };
const pad3 = n => String(clamp(Math.floor(n), -99, 999)).padStart(3, '0');
const vibrate = p => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };

function neighbors(i) {
  const x = i % cols, y = (i / cols) | 0, out = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < cols && ny < rows) out.push(ny * cols + nx);
  }
  return out;
}
const cx = i => (i % cols + 0.5) * cs;
const cy = i => (((i / cols) | 0) + 0.5) * cs;

// ================================================================ LYD
const sfx = {
  ac: null, master: null, noiseBuf: null, lastBoom: 0,
  ensure() {
    if (!soundOn) return false;
    if (!this.ac) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.ac = new AC();
        const comp = this.ac.createDynamicsCompressor();
        comp.threshold.value = -14; comp.ratio.value = 6;
        this.master = this.ac.createGain();
        this.master.gain.value = 0.8;
        this.master.connect(comp).connect(this.ac.destination);
        const len = this.ac.sampleRate * 2;
        this.noiseBuf = this.ac.createBuffer(1, len, this.ac.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        let b = 0;
        for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = 0.97 * b + 0.03 * w; d[i] = w * 0.6 + b * 2.5; }
      } catch { this.ac = null; return false; }
    }
    if (this.ac.state === 'suspended') this.ac.resume();
    return true;
  },
  tone(f, dur, type = 'sine', vol = 0.1, f2 = null, delay = 0) {
    if (!this.ensure()) return;
    const t = this.ac.currentTime + delay;
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol, type, f1, f2, delay = 0, q = 0.7) {
    if (!this.ensure()) return;
    const t = this.ac.currentTime + delay;
    const s = this.ac.createBufferSource(); s.buffer = this.noiseBuf;
    s.playbackRate.value = rand(0.85, 1.15);
    const fl = this.ac.createBiquadFilter(); fl.type = type; fl.Q.value = q;
    fl.frequency.setValueAtTime(f1, t);
    fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl).connect(g).connect(this.master);
    s.start(t, rand(0, 1)); s.stop(t + dur + 0.05);
  },
  reveal(n) {
    this.tone(n > 1 ? 620 : 760, 0.06, 'triangle', 0.09, n > 1 ? 420 : 560);
    if (n > 6) this.noise(0.25 + Math.min(n, 60) * 0.006, 0.12, 'bandpass', 2500, 700, 0.02, 1.2);
  },
  flag(on) { on ? this.tone(700, 0.09, 'square', 0.04, 1200) : this.tone(600, 0.08, 'square', 0.035, 340); },
  chordFail() { this.tone(180, 0.12, 'sawtooth', 0.04, 140); },
  boom(p) {
    const now = performance.now();
    if (now - this.lastBoom < 45) return;
    this.lastBoom = now;
    const v = 0.25 + 0.75 * p;
    this.noise(1.9 * (0.5 + p * 0.5), 1.0 * v, 'lowpass', 2400, 90, 0, 0.9);   // rumling
    this.noise(0.35, 0.7 * v, 'highpass', 3000, 900, 0, 0.5);                    // knall
    this.tone(95, 0.7 * (0.5 + p), 'sine', 0.9 * v, 28);                         // trykkbølge
    for (let i = 0; i < 4 * p; i++) this.noise(0.05, 0.15 * v, 'highpass', 4000, 2500, 0.15 + Math.random() * 0.8, 1); // knitring
  },
  win() {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => this.tone(f, 0.35, 'triangle', 0.09, null, i * 0.09));
    this.tone(1568, 0.8, 'sine', 0.05, null, 0.5);
  },
};

// ================================================================ SPRITES
function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return c;
}
function rrect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function drawTile(g, s, kind) {
  const gap = Math.max(1, s * 0.05), r = s * 0.16;
  const x = gap, y = gap, w = s - gap * 2, h = s - gap * 2;
  if (kind === 'open') {
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#1a2230'); gr.addColorStop(1, '#202a3a');
    g.fillStyle = gr; rrect(g, x, y, w, h, r); g.fill();
    g.save(); rrect(g, x, y, w, h, r); g.clip();
    g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = s * 0.06;
    rrect(g, x - s * 0.02, y - s * 0.01, w + s * 0.04, h + s * 0.06, r); g.stroke();
    g.restore();
    return;
  }
  const pal = {
    covered: ['#6a7c99', '#4a5a74', '#38455b'],
    hover:   ['#7e93b3', '#5a6d8b', '#435170'],
    pressed: ['#3c4a60', '#36435a', '#303c52'],
  }[kind];
  // skygge
  g.fillStyle = 'rgba(0,0,0,.45)';
  rrect(g, x, y + s * 0.04, w, h, r); g.fill();
  const gr = g.createLinearGradient(0, y, 0, y + h);
  gr.addColorStop(0, pal[0]); gr.addColorStop(0.55, pal[1]); gr.addColorStop(1, pal[2]);
  g.fillStyle = gr; rrect(g, x, y, w, h, r); g.fill();
  if (kind !== 'pressed') {
    // bevel
    g.save(); rrect(g, x, y, w, h, r); g.clip();
    const hl = g.createLinearGradient(0, y, 0, y + h * 0.5);
    hl.addColorStop(0, 'rgba(255,255,255,.28)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hl; g.fillRect(x, y, w, h * 0.5);
    g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = s * 0.035;
    g.beginPath(); g.moveTo(x + r, y + s * 0.02); g.lineTo(x + w - r, y + s * 0.02); g.stroke();
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = s * 0.05;
    g.beginPath(); g.moveTo(x + r * 0.6, y + h - s * 0.01); g.lineTo(x + w - r * 0.6, y + h - s * 0.01); g.stroke();
    g.restore();
  }
}

function drawNumber(g, s, n) {
  g.font = `800 ${s * 0.6}px "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = NUM_COLORS[n]; g.shadowBlur = s * 0.18;
  g.fillStyle = NUM_COLORS[n];
  g.fillText(String(n), s / 2, s / 2 + s * 0.04);
  g.shadowBlur = 0;
  g.fillText(String(n), s / 2, s / 2 + s * 0.04);
}

/* Realistisk sjømine: stålkule med hertz-horn, sveisesøm, nagler, rust og spekulært lys. */
function drawMine(g, x, y, r, rustSeed = 1) {
  g.save();
  // slagskygge
  const sh = g.createRadialGradient(x + r * 0.15, y + r * 1.05, 0, x + r * 0.15, y + r * 1.05, r * 1.1);
  sh.addColorStop(0, 'rgba(0,0,0,.55)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = sh; g.beginPath(); g.ellipse(x + r * 0.15, y + r * 1.02, r * 1.1, r * 0.32, 0, 0, Math.PI * 2); g.fill();

  // horn
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4 + Math.PI / 8;
    const hx = Math.cos(a), hy = Math.sin(a);
    const sx = x + hx * r * 0.75, sy = y + hy * r * 0.75;
    const ex = x + hx * r * 1.22, ey = y + hy * r * 1.22;
    const stem = g.createLinearGradient(sx - hy * r * 0.1, sy + hx * r * 0.1, sx + hy * r * 0.1, sy - hx * r * 0.1);
    stem.addColorStop(0, '#15191d'); stem.addColorStop(0.5, '#5b636d'); stem.addColorStop(1, '#15191d');
    g.strokeStyle = stem; g.lineWidth = r * 0.2; g.lineCap = 'round';
    g.beginPath(); g.moveTo(sx, sy); g.lineTo(ex, ey); g.stroke();
    const capX = x + hx * r * 1.28, capY = y + hy * r * 1.28;
    const cg = g.createRadialGradient(capX - r * 0.06, capY - r * 0.07, r * 0.01, capX, capY, r * 0.18);
    cg.addColorStop(0, '#c9d0d8'); cg.addColorStop(0.35, '#7a838e'); cg.addColorStop(1, '#22272c');
    g.fillStyle = cg; g.beginPath(); g.arc(capX, capY, r * 0.165, 0, Math.PI * 2); g.fill();
  }

  // kropp
  const bg = g.createRadialGradient(x - r * 0.4, y - r * 0.45, r * 0.05, x, y, r * 1.05);
  bg.addColorStop(0, '#9aa2ac'); bg.addColorStop(0.22, '#545c66'); bg.addColorStop(0.65, '#20252b'); bg.addColorStop(1, '#08090b');
  g.fillStyle = bg; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();

  g.save(); g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.clip();
  // rust (deterministisk ut fra seed)
  let s = rustSeed * 9973;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 7; i++) {
    const rx = x + (rnd() * 2 - 1) * r * 0.8, ry = y + (rnd() * 2 - 1) * r * 0.8, rr = r * (0.12 + rnd() * 0.22);
    const rg = g.createRadialGradient(rx, ry, 0, rx, ry, rr);
    rg.addColorStop(0, 'rgba(130,64,24,.45)'); rg.addColorStop(1, 'rgba(130,64,24,0)');
    g.fillStyle = rg; g.fillRect(rx - rr, ry - rr, rr * 2, rr * 2);
  }
  // reflektert kantlys
  const rim = g.createRadialGradient(x + r * 0.55, y + r * 0.65, 0, x + r * 0.55, y + r * 0.65, r * 0.75);
  rim.addColorStop(0, 'rgba(120,150,190,.28)'); rim.addColorStop(1, 'rgba(120,150,190,0)');
  g.fillStyle = rim; g.fillRect(x - r, y - r, r * 2, r * 2);
  // sveisesøm (ekvator)
  g.strokeStyle = 'rgba(0,0,0,.65)'; g.lineWidth = r * 0.1;
  g.beginPath(); g.ellipse(x, y + r * 0.05, r * 1.0, r * 0.32, 0, 0, Math.PI); g.stroke();
  g.strokeStyle = 'rgba(200,210,225,.25)'; g.lineWidth = r * 0.035;
  g.beginPath(); g.ellipse(x, y - r * 0.02, r * 1.0, r * 0.32, 0, 0.1, Math.PI - 0.1); g.stroke();
  // nagler
  for (let k = 1; k < 9; k++) {
    const t = k / 9 * Math.PI;
    const nx = x + Math.cos(t) * r * 0.98, ny = y + r * 0.05 + Math.sin(t) * r * 0.32;
    const sz = r * 0.06 * (0.45 + 0.55 * Math.sin(t));
    const ng = g.createRadialGradient(nx - sz * 0.4, ny - sz * 0.4, 0, nx, ny, sz);
    ng.addColorStop(0, '#d8dee6'); ng.addColorStop(1, '#2a2f35');
    g.fillStyle = ng; g.beginPath(); g.arc(nx, ny, sz, 0, Math.PI * 2); g.fill();
  }
  g.restore();

  // spekulært høylys
  const sp = g.createRadialGradient(x - r * 0.38, y - r * 0.42, 0, x - r * 0.38, y - r * 0.42, r * 0.42);
  sp.addColorStop(0, 'rgba(255,255,255,.85)'); sp.addColorStop(0.3, 'rgba(255,255,255,.25)'); sp.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = sp; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  g.restore();
}

function drawCrater(g, s, seed) {
  const x = s / 2, y = s / 2;
  let q = seed * 7919;
  const rnd = () => (q = (q * 16807) % 2147483647) / 2147483647;
  const cr = g.createRadialGradient(x, y, 0, x, y, s * 0.48);
  cr.addColorStop(0, 'rgba(0,0,0,.95)'); cr.addColorStop(0.45, 'rgba(25,14,8,.85)');
  cr.addColorStop(0.8, 'rgba(60,32,14,.35)'); cr.addColorStop(1, 'rgba(60,32,14,0)');
  g.fillStyle = cr; g.beginPath();
  for (let a = 0; a <= 24; a++) {
    const ang = a / 24 * Math.PI * 2, rr = s * (0.38 + rnd() * 0.1);
    const px = x + Math.cos(ang) * rr, py = y + Math.sin(ang) * rr;
    a ? g.lineTo(px, py) : g.moveTo(px, py);
  }
  g.fill();
  // sprekker
  g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = s * 0.025; g.lineCap = 'round';
  for (let k = 0; k < 6; k++) {
    let a = rnd() * Math.PI * 2, px = x + Math.cos(a) * s * 0.15, py = y + Math.sin(a) * s * 0.15;
    g.beginPath(); g.moveTo(px, py);
    for (let j = 0; j < 3; j++) { a += rnd() * 0.8 - 0.4; px += Math.cos(a) * s * 0.09; py += Math.sin(a) * s * 0.09; g.lineTo(px, py); }
    g.stroke();
  }
  // metallfragmenter
  for (let k = 0; k < 5; k++) {
    const a = rnd() * Math.PI * 2, d = s * (0.05 + rnd() * 0.25);
    const fx_ = x + Math.cos(a) * d, fy_ = y + Math.sin(a) * d, fs = s * (0.03 + rnd() * 0.04);
    g.fillStyle = k % 2 ? '#3b4047' : '#6b727b';
    g.beginPath(); g.moveTo(fx_ - fs, fy_); g.lineTo(fx_, fy_ - fs * 0.8); g.lineTo(fx_ + fs, fy_ + fs * 0.3); g.closePath(); g.fill();
  }
}

function glowSprite(size, stops) {
  const c = mkCanvas(size, size), g = c.getContext('2d'), h = size / 2;
  const gr = g.createRadialGradient(h, h, 0, h, h, h);
  stops.forEach(([o, col]) => gr.addColorStop(o, col));
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  return c;
}

function buildSprites() {
  const S = Math.ceil(cs * dpr);
  const tile = kind => { const c = mkCanvas(S, S); drawTile(c.getContext('2d'), S, kind); return c; };
  sprites = {
    covered: tile('covered'), hover: tile('hover'), pressed: tile('pressed'), open: tile('open'),
    nums: [null],
    mine: (() => { const c = mkCanvas(S, S); drawMine(c.getContext('2d'), S / 2, S / 2, S * 0.29, 3); return c; })(),
    craters: [],
    fireHot: glowSprite(128, [[0, 'rgba(255,255,240,1)'], [0.25, 'rgba(255,230,140,.9)'], [0.55, 'rgba(255,140,40,.45)'], [1, 'rgba(255,60,0,0)']]),
    fireCool: glowSprite(128, [[0, 'rgba(255,150,40,.9)'], [0.4, 'rgba(220,70,20,.5)'], [1, 'rgba(120,20,0,0)']]),
    smoke: glowSprite(128, [[0, 'rgba(60,60,64,.85)'], [0.5, 'rgba(50,50,55,.45)'], [1, 'rgba(40,40,45,0)']]),
    ember: glowSprite(64, [[0, 'rgba(255,170,60,.9)'], [0.5, 'rgba(255,90,20,.35)'], [1, 'rgba(255,40,0,0)']]),
  };
  for (let n = 1; n <= 8; n++) { const c = mkCanvas(S, S); drawNumber(c.getContext('2d'), S, n); sprites.nums.push(c); }
  for (let k = 0; k < 4; k++) { const c = mkCanvas(S, S); drawCrater(c.getContext('2d'), S, k + 2); sprites.craters.push(c); }
}

// ================================================================ FLAGG
function drawFlag(g, x, y, s, t, appear, seed) {
  if (appear <= 0) return;
  const sc = appear < 1 ? easeOutBack(appear) : 1;
  g.save();
  g.translate(x, y + s * 0.3);
  g.scale(sc, sc);
  // fot
  g.fillStyle = 'rgba(0,0,0,.35)';
  g.beginPath(); g.ellipse(0, s * 0.02, s * 0.2, s * 0.055, 0, 0, Math.PI * 2); g.fill();
  const bg = g.createLinearGradient(0, -s * 0.06, 0, s * 0.03);
  bg.addColorStop(0, '#59616c'); bg.addColorStop(1, '#22272d');
  g.fillStyle = bg; rrect(g, -s * 0.15, -s * 0.06, s * 0.3, s * 0.08, s * 0.03); g.fill();
  // stang
  const pg = g.createLinearGradient(-s * 0.025, 0, s * 0.025, 0);
  pg.addColorStop(0, '#9aa3ae'); pg.addColorStop(0.5, '#eef2f6'); pg.addColorStop(1, '#6d7682');
  g.fillStyle = pg; g.fillRect(-s * 0.02, -s * 0.62, s * 0.04, s * 0.58);
  g.fillStyle = '#d8dde3'; g.beginPath(); g.arc(0, -s * 0.63, s * 0.035, 0, Math.PI * 2); g.fill();
  // duk (vaier)
  const top = -s * 0.6, w = s * 0.36, h = s * 0.27, N = 10, ph = t * 5.5 + seed * 6;
  const wave = i => Math.sin(ph - i * 0.75) * s * 0.03 * (i / N);
  const pts = [];
  for (let i = 0; i <= N; i++) pts.push([-w * i / N, top + (h / 2) * (i / N) + wave(i)]);
  const bot = [];
  for (let i = N; i >= 0; i--) bot.push([-w * i / N, top + h - (h / 2) * (i / N) + wave(i)]);
  g.beginPath(); g.moveTo(0, top);
  pts.forEach(p => g.lineTo(p[0], p[1]));
  bot.forEach(p => g.lineTo(p[0], p[1]));
  g.closePath();
  const fg = g.createLinearGradient(0, top, 0, top + h);
  fg.addColorStop(0, '#ff5a52'); fg.addColorStop(1, '#b3172a');
  g.fillStyle = fg; g.fill();
  // folder (skygge/lys i bølgene)
  g.save(); g.clip();
  for (let i = 0; i < N; i++) {
    const d = Math.cos(ph - i * 0.75);
    g.fillStyle = d > 0 ? `rgba(255,255,255,${0.12 * d})` : `rgba(0,0,0,${-0.22 * d})`;
    g.fillRect(-w * (i + 1) / N, top - s * 0.05, w / N + 0.5, h + s * 0.1);
  }
  g.restore();
  g.restore();
}

// ================================================================ SPILLOGIKK
function newGame(keepDiff = true) {
  const d = DIFFS[diffKey];
  cols = d.cols; rows = d.rows; mines = d.mines;
  // stående skjerm (iPad/mobil): snu brettet så det får bedre plass
  if (window.innerHeight > window.innerWidth * 1.1 && cols > rows) [cols, rows] = [rows, cols];
  cells = Array.from({ length: cols * rows }, () => ({
    mine: false, n: 0, open: false, flag: false, openT: 0, flagT: 0,
    exploded: false, wrong: false, boomT: 0, nudgeT: 0, winT: 0, seed: Math.random(),
  }));
  state = 'ready'; flagsPlaced = 0; openedCount = 0; startTime = 0; endTime = 0;
  particles = []; craters = []; pending = []; shake = 0; flashA = 0;
  overlayAt = 0; overlayFn = null;
  hover = pressed = chordCell = -1;
  hideOverlay();
  setFace('🙂');
  document.querySelectorAll('#diffs button').forEach(b => b.classList.toggle('active', b.dataset.diff === diffKey));
  layout();
  introT = performance.now();
  updateHud();
}

function placeMines(safe) {
  const total = cols * rows;
  const banned = new Set([safe]);
  if (total - 9 >= mines) neighbors(safe).forEach(k => banned.add(k));
  const pool = [];
  for (let i = 0; i < total; i++) if (!banned.has(i)) pool.push(i);
  for (let i = pool.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [pool[i], pool[j]] = [pool[j], pool[i]]; }
  for (let k = 0; k < mines; k++) cells[pool[k]].mine = true;
  for (let i = 0; i < total; i++) cells[i].n = neighbors(i).reduce((a, k) => a + (cells[k].mine ? 1 : 0), 0);
}

function reveal(i) {
  if (state === 'won' || state === 'lost') return;
  const c = cells[i];
  if (c.open || c.flag) return;
  if (state === 'ready') {
    placeMines(i);
    state = 'playing';
    startTime = performance.now();
  }
  if (c.mine) { lose(i); return; }
  const now = performance.now();
  const dist = new Map([[i, 0]]);
  const q = [i];
  let count = 0;
  for (let h = 0; h < q.length; h++) {
    const j = q[h], cj = cells[j];
    if (cj.open || cj.flag) continue;
    cj.open = true;
    cj.openT = now + Math.min(dist.get(j) * 26, 650);
    openedCount++; count++;
    if (cj.n === 0) for (const k of neighbors(j)) {
      const ck = cells[k];
      if (!dist.has(k) && !ck.open && !ck.flag && !ck.mine) { dist.set(k, dist.get(j) + 1); q.push(k); }
    }
  }
  sfx.reveal(count);
  if (count > 1) vibrate(8);
  checkWin();
}

function chord(i) {
  const c = cells[i];
  if (state !== 'playing' || !c.open || c.n === 0) return;
  const nb = neighbors(i);
  const flags = nb.filter(k => cells[k].flag).length;
  const hidden = nb.filter(k => !cells[k].open && !cells[k].flag);
  if (!hidden.length) return;
  if (flags !== c.n) {
    const now = performance.now();
    hidden.forEach(k => cells[k].nudgeT = now);
    sfx.chordFail();
    return;
  }
  for (const k of hidden) { if (state !== 'playing') break; reveal(k); }
}

function toggleFlag(i) {
  if (state === 'won' || state === 'lost') return;
  const c = cells[i];
  if (c.open) return;
  c.flag = !c.flag;
  c.flagT = performance.now();
  flagsPlaced += c.flag ? 1 : -1;
  sfx.flag(c.flag);
  vibrate(c.flag ? 18 : 8);
  updateHud();
}

function lose(i) {
  state = 'lost';
  endTime = performance.now();
  setFace('😵');
  const now = endTime;
  const c = cells[i];
  c.open = true; c.openT = now; c.exploded = true; c.boomT = now;
  explode(i, 1);
  const others = [];
  cells.forEach((cc, k) => { if (k !== i && cc.mine && !cc.flag) others.push(k); if (cc.flag && !cc.mine) cc.wrong = true; });
  const ix = i % cols, iy = (i / cols) | 0;
  others.sort((a, b) => Math.hypot(a % cols - ix, ((a / cols) | 0) - iy) - Math.hypot(b % cols - ix, ((b / cols) | 0) - iy));
  // Minene nær treffet detonerer i kjedereaksjon; resten avdekkes som synlige miner.
  const dist = k => Math.hypot(k % cols - ix, ((k / cols) | 0) - iy);
  const chain = others.filter(k => dist(k) <= 3.2).slice(0, 8);
  const shown = others.filter(k => !chain.includes(k));
  let last = now;
  chain.forEach((k, n) => { const t = now + 380 + n * 160 + Math.random() * 80; pending.push({ t, idx: k }); last = Math.max(last, t); });
  shown.forEach(k => { const c2 = cells[k]; c2.open = true; c2.openT = now + 250 + dist(k) * 45; last = Math.max(last, c2.openT); });
  const stats = store.get('stats', {});
  const s = stats[diffKey] || { played: 0, won: 0 };
  s.played++; stats[diffKey] = s; store.set('stats', stats);
  scheduleOverlay(last + 1100, () => showResult(false));
}

function checkWin() {
  if (state !== 'playing' || openedCount !== cols * rows - mines) return;
  state = 'won';
  endTime = performance.now();
  setFace('😎');
  const now = endTime;
  cells.forEach((c, k) => {
    if (c.mine && !c.flag) { c.flag = true; c.flagT = now + 300 + Math.random() * 400; }
    const x = k % cols, y = (k / cols) | 0;
    c.winT = now + 250 + (x + y) * 35;
  });
  flagsPlaced = mines; updateHud();
  sfx.win(); vibrate([20, 40, 20, 40, 60]);
  confetti();
  const secs = (endTime - startTime) / 1000;
  const best = store.get('best', {});
  const isRecord = !best[diffKey] || secs < best[diffKey];
  if (isRecord) { best[diffKey] = secs; store.set('best', best); }
  const stats = store.get('stats', {});
  const s = stats[diffKey] || { played: 0, won: 0 };
  s.played++; s.won++; stats[diffKey] = s; store.set('stats', stats);
  scheduleOverlay(now + 1500, () => showResult(true, secs, isRecord));
}

// ================================================================ PARTIKLER
function explode(i, p) {
  const x = cx(i), y = cy(i), u = cs;
  craters.push({ idx: i, t: performance.now() });
  shake = Math.min(1.4, shake + 0.75 * p);
  flashA = Math.min(0.45, flashA + 0.35 * p);
  particles.push({ type: 'flash', x, y, life: 0, max: 0.2, r: u * 3.2 * (0.6 + p * 0.4) });
  particles.push({ type: 'ring', x, y, life: 0, max: 0.5, r: u * 4.5 * (0.5 + p * 0.5) });
  const nf = Math.round(14 * (0.5 + p));
  for (let k = 0; k < nf; k++) {
    const a = rand(0, Math.PI * 2), v = rand(0.6, 2.8) * u * (0.6 + p * 0.5);
    particles.push({ type: 'fire', x: x + rand(-.2, .2) * u, y: y + rand(-.2, .2) * u, vx: Math.cos(a) * v, vy: Math.sin(a) * v - u * 0.6,
      life: 0, max: rand(0.45, 0.9), s0: rand(0.5, 0.9) * u, s1: rand(1.2, 2.0) * u * (0.6 + p * 0.4), rot: rand(0, 6) });
  }
  const ns = Math.round(46 * (0.35 + p * 0.65));
  for (let k = 0; k < ns; k++) {
    const a = rand(0, Math.PI * 2), v = rand(4, 13) * u * (0.6 + p * 0.4);
    particles.push({ type: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - u * 2, life: 0, max: rand(0.35, 1.1), w: rand(0.03, 0.07) * u });
  }
  const nd = Math.round(16 * (0.4 + p * 0.6));
  for (let k = 0; k < nd; k++) {
    const a = rand(-Math.PI, 0), v = rand(3, 9) * u;
    particles.push({ type: 'debris', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: rand(0.8, 1.6),
      sz: rand(0.05, 0.14) * u, rot: rand(0, 6), vr: rand(-14, 14), col: Math.random() < 0.5 ? '#2b3036' : '#5a4636' });
  }
  const nm = Math.round(14 * (0.5 + p * 0.5));
  for (let k = 0; k < nm; k++) {
    const a = rand(0, Math.PI * 2), v = rand(0.3, 1.4) * u;
    particles.push({ type: 'smoke', x: x + rand(-.3, .3) * u, y: y + rand(-.3, .3) * u, vx: Math.cos(a) * v, vy: Math.sin(a) * v - u * 0.5,
      life: -rand(0.05, 0.3), max: rand(1.6, 3.0), s0: rand(0.5, 0.8) * u, s1: rand(1.8, 3.2) * u * (0.6 + p * 0.4), rot: rand(0, 6), a0: rand(0.45, 0.75) });
  }
  sfx.boom(p);
  vibrate(p > 0.8 ? [60, 30, 120] : 25);
}

function confetti() {
  const cols_ = ['#ff5a52', '#ffb547', '#56d68c', '#5aa9ff', '#b78cff', '#ffffff'];
  const W = cols * cs;
  for (let k = 0; k < 140; k++) {
    particles.push({ type: 'confetti', x: rand(0, W), y: rand(-cs * 3, -cs * 0.5), vx: rand(-1, 1) * cs, vy: rand(0.5, 3) * cs,
      life: -rand(0, 0.6), max: rand(2.4, 3.6), w: rand(0.12, 0.22) * cs, h: rand(0.06, 0.1) * cs,
      rot: rand(0, 6), vr: rand(-8, 8), col: cols_[k % cols_.length], ph: rand(0, 6) });
  }
}

function updateParticles(dt, now) {
  const u = cs;
  for (const p of particles) {
    p.life += dt;
    if (p.life < 0) continue;
    switch (p.type) {
      case 'fire': p.vx *= Math.pow(0.04, dt); p.vy = p.vy * Math.pow(0.04, dt) - u * 1.2 * dt; break;
      case 'spark': p.vx *= Math.pow(0.35, dt); p.vy = p.vy * Math.pow(0.35, dt) + u * 10 * dt; break;
      case 'debris': p.vy += u * 16 * dt; p.rot += p.vr * dt; break;
      case 'smoke': p.vx *= Math.pow(0.3, dt); p.vy = p.vy * Math.pow(0.3, dt) - u * 0.25 * dt; p.rot += dt * 0.3; break;
      case 'confetti': p.vx = Math.sin(now / 400 + p.ph) * u * 1.2; p.vy = Math.min(p.vy + u * 3 * dt, u * 3.5); p.rot += p.vr * dt; break;
    }
    if (p.vx !== undefined) { p.x += p.vx * dt; p.y += p.vy * dt; }
  }
  particles = particles.filter(p => p.life < p.max);
  // røyk som siver opp fra kratre
  for (const c of craters) {
    const age = (now - c.t) / 1000;
    if (age > 0.6 && age < 7 && Math.random() < dt * 3.5 * (1 - age / 7)) {
      particles.push({ type: 'smoke', x: cx(c.idx) + rand(-.15, .15) * u, y: cy(c.idx), vx: rand(-.2, .2) * u, vy: -rand(0.4, 0.9) * u,
        life: 0, max: rand(1.5, 2.6), s0: 0.25 * u, s1: rand(0.9, 1.4) * u, rot: rand(0, 6), a0: 0.3 });
    }
  }
}

function drawParticles(g, now) {
  for (const p of particles) {
    if (p.life < 0) continue;
    const t = p.life / p.max;
    switch (p.type) {
      case 'smoke': {
        const s = p.s0 + (p.s1 - p.s0) * easeOutCubic(t);
        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = p.a0 * (t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85);
        g.save(); g.translate(p.x, p.y); g.rotate(p.rot);
        g.drawImage(sprites.smoke, -s, -s, s * 2, s * 2); g.restore();
        break;
      }
    }
  }
  g.globalCompositeOperation = 'lighter';
  for (const p of particles) {
    if (p.life < 0) continue;
    const t = p.life / p.max;
    switch (p.type) {
      case 'flash': {
        g.globalAlpha = 1 - t;
        const r = p.r * (0.5 + t * 0.7);
        g.drawImage(sprites.fireHot, p.x - r, p.y - r, r * 2, r * 2);
        break;
      }
      case 'fire': {
        const s = p.s0 + (p.s1 - p.s0) * easeOutCubic(t);
        g.globalAlpha = (1 - t) * 0.95;
        g.drawImage(t < 0.35 ? sprites.fireHot : sprites.fireCool, p.x - s, p.y - s, s * 2, s * 2);
        break;
      }
      case 'spark': {
        g.globalAlpha = 1 - t;
        const hue = 50 - t * 40;
        g.strokeStyle = `hsl(${hue},100%,${80 - t * 35}%)`;
        g.lineWidth = p.w * (1 - t * 0.5);
        g.lineCap = 'round';
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * 0.025, p.y - p.vy * 0.025); g.stroke();
        break;
      }
    }
  }
  g.globalCompositeOperation = 'source-over';
  for (const p of particles) {
    if (p.life < 0) continue;
    const t = p.life / p.max;
    if (p.type === 'ring') {
      g.globalAlpha = (1 - t) * 0.55;
      g.strokeStyle = '#ffe2b8';
      g.lineWidth = cs * 0.18 * (1 - t);
      g.beginPath(); g.arc(p.x, p.y, p.r * easeOutCubic(t), 0, Math.PI * 2); g.stroke();
    } else if (p.type === 'debris') {
      g.globalAlpha = t > 0.8 ? (1 - t) / 0.2 : 1;
      g.fillStyle = p.col;
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot);
      g.beginPath(); g.moveTo(-p.sz, -p.sz * 0.4); g.lineTo(p.sz * 0.8, -p.sz * 0.6); g.lineTo(p.sz * 0.4, p.sz * 0.7); g.closePath(); g.fill();
      g.restore();
    } else if (p.type === 'confetti') {
      g.globalAlpha = t > 0.8 ? (1 - t) / 0.2 : 1;
      g.fillStyle = p.col;
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.scale(1, Math.cos(now / 120 + p.ph));
      g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); g.restore();
    }
  }
  g.globalAlpha = 1;
}

// ================================================================ TEGNING
function drawBoard(now) {
  const W = cols * cs, H = rows * cs;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const t = now / 1000;
  const chordSet = chordCell >= 0 ? new Set(neighbors(chordCell).concat(chordCell)) : null;

  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    const x = (i % cols) * cs, y = ((i / cols) | 0) * cs;
    // intro-animasjon
    const di = now - introT - ((i % cols) + ((i / cols) | 0)) * 16;
    const intro = di >= 360 ? 1 : di <= 0 ? 0 : easeOutBack(di / 360);
    if (intro <= 0) continue;

    if (c.open) {
      ctx.drawImage(sprites.open, x, y, cs, cs);
      if (c.exploded) {
        const age = (now - c.boomT) / 1000;
        if (age >= 0) {
          ctx.drawImage(sprites.craters[(c.seed * 4) | 0], x, y, cs, cs);
          if (age < 5) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = Math.max(0, 1 - age / 5) * (0.75 + 0.25 * Math.sin(now / 90 + c.seed * 10));
            ctx.drawImage(sprites.ember, x + cs * 0.1, y + cs * 0.1, cs * 0.8, cs * 0.8);
            ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
          }
        }
      } else if (c.mine) {
        ctx.drawImage(sprites.mine, x, y, cs, cs);
      } else if (c.n) {
        const p = (now - c.openT) / REVEAL_MS;
        if (p > 0.3) {
          const s = p >= 1 ? 1 : easeOutBack((p - 0.3) / 0.7);
          ctx.drawImage(sprites.nums[c.n], x + cs * (1 - s) / 2, y + cs * (1 - s) / 2, cs * s, cs * s);
        }
      }
      // dekkplate som krymper bort
      const p = (now - c.openT) / REVEAL_MS;
      if (p < 1) {
        const k = p <= 0 ? 1 : 1 - easeInBack(p) * 1;
        const s = clamp(k, 0, 1.08);
        ctx.save();
        ctx.globalAlpha = p <= 0 ? 1 : clamp(1 - p * 0.9, 0, 1);
        ctx.translate(x + cs / 2, y + cs / 2);
        if (p > 0) ctx.rotate((c.seed - 0.5) * 0.6 * p);
        ctx.drawImage(sprites.covered, -cs * s / 2, -cs * s / 2, cs * s, cs * s);
        ctx.restore();
      }
    } else {
      let spr = sprites.covered;
      const isPressed = (i === pressed && !c.flag) || (chordSet && chordSet.has(i) && !c.flag);
      if (isPressed) spr = sprites.pressed;
      else if (i === hover && state !== 'won' && state !== 'lost') spr = sprites.hover;
      let ox = 0;
      if (c.nudgeT && now - c.nudgeT < 300) ox = Math.sin((now - c.nudgeT) / 22) * cs * 0.06 * (1 - (now - c.nudgeT) / 300);
      const s = intro;
      ctx.drawImage(spr, x + ox + cs * (1 - s) / 2, y + cs * (1 - s) / 2, cs * s, cs * s);
      if (c.flag) {
        drawFlag(ctx, x + cs * 0.56 + ox, y + cs / 2, cs, t, clamp((now - c.flagT) / 260, 0, 1), c.seed);
        if (c.wrong) {
          ctx.strokeStyle = '#ff3b3b'; ctx.lineWidth = cs * 0.09; ctx.lineCap = 'round';
          ctx.shadowColor = '#ff0000'; ctx.shadowBlur = cs * 0.2;
          const m = cs * 0.22;
          ctx.beginPath(); ctx.moveTo(x + m, y + m); ctx.lineTo(x + cs - m, y + cs - m);
          ctx.moveTo(x + cs - m, y + m); ctx.lineTo(x + m, y + cs - m); ctx.stroke();
          ctx.shadowBlur = 0;
        }
      }
    }
    // seiersglans
    if (c.winT && now > c.winT && now - c.winT < 600) {
      const p = (now - c.winT) / 600;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.sin(p * Math.PI) * 0.35;
      ctx.fillStyle = '#9fe8ff';
      rrect(ctx, x + cs * 0.06, y + cs * 0.06, cs * 0.88, cs * 0.88, cs * 0.15); ctx.fill();
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
  }

  // lang-trykk-indikator
  if (touch && !touch.fired && touch.idx >= 0 && touch.moved !== true) {
    const p = (now - touch.t) / LONG_PRESS_MS;
    if (p > 0.15 && p < 1) {
      const i = touch.idx;
      ctx.strokeStyle = flagMode ? '#ffffff' : '#ff5a52';
      ctx.lineWidth = cs * 0.08; ctx.lineCap = 'round';
      ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.arc(cx(i), cy(i), cs * 0.42, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ((p - 0.15) / 0.85)); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
}

function drawFx(now) {
  const W = fx.width / dpr, H = fx.height / dpr;
  fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  fctx.clearRect(0, 0, W, H);
  if (flashA > 0.001) {
    fctx.fillStyle = `rgba(255,200,140,${flashA * 0.5})`;
    fctx.fillRect(0, 0, W, H);
  }
  if (!particles.length) return;
  const r = canvas.getBoundingClientRect();
  fctx.save();
  fctx.translate(r.left, r.top);
  drawParticles(fctx, now);
  fctx.restore();
}

// ================================================================ LOOP
let last = performance.now();
let wasShaking = false;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (pending.length) {
    pending.sort((a, b) => a.t - b.t);
    while (pending.length && pending[0].t <= now) {
      const ev = pending.shift();
      const c = cells[ev.idx];
      c.open = true; c.openT = now; c.exploded = true; c.boomT = now;
      explode(ev.idx, rand(0.35, 0.6));
    }
  }
  updateParticles(dt, now);
  if (state === 'playing') timerEl.textContent = pad3((now - startTime) / 1000);
  flashA = Math.max(0, flashA - dt * 2.2);
  if (shake > 0) {
    shake = Math.max(0, shake - dt * 2.4);
    const a = shake * shake * cs * 0.35;
    wrap.style.transform = `translate(${rand(-a, a).toFixed(1)}px,${rand(-a, a).toFixed(1)}px) rotate(${rand(-a, a) * 0.03}deg)`;
    wasShaking = true;
  } else if (wasShaking) { wrap.style.transform = ''; wasShaking = false; }
  if (overlayFn && now >= overlayAt) { const f = overlayFn; overlayFn = null; f(); }
  drawBoard(now);
  drawFx(now);
  requestAnimationFrame(frame);
}

// ================================================================ LAYOUT
function layout() {
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  const header = $('#top').offsetHeight + $('#hud').offsetHeight + $('#tools').offsetHeight;
  const availW = window.innerWidth - 24 - 22;
  const availH = window.innerHeight - header - 22 - 60;
  cs = Math.floor(Math.min(availW / cols, availH / rows));
  cs = clamp(cs, 22, 64);
  const W = cols * cs, H = rows * cs;
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  fx.width = Math.round(window.innerWidth * dpr); fx.height = Math.round(window.innerHeight * dpr);
  buildSprites();
}

// ================================================================ HUD / UI
function updateHud() {
  mineCountEl.textContent = pad3(mines - flagsPlaced);
  if (state === 'ready') timerEl.textContent = '000';
  else if (state !== 'playing') timerEl.textContent = pad3((endTime - startTime) / 1000);
}
function setFace(f) { faceBtn.textContent = f; }
function setFlagMode(on) {
  flagMode = on;
  flagBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  flagBtn.querySelector('.ti').textContent = on ? '🚩' : '⛏️';
  flagBtn.querySelector('.tl').textContent = on ? 'Flagg' : 'Grav';
}
function setSound(on) {
  soundOn = on; store.set('sound', on);
  soundBtn.querySelector('.ti').textContent = on ? '🔊' : '🔇';
  if (on) sfx.ensure();
}
function scheduleOverlay(t, fn) { overlayAt = t; overlayFn = fn; }
function hideOverlay() { overlay.hidden = true; }
function showOverlay(title, html) {
  $('#ovTitle').innerHTML = title;
  $('#ovBody').innerHTML = html;
  overlay.hidden = false;
}
function fmt(secs) { return secs < 100 ? secs.toFixed(2).replace('.', ',') + ' s' : Math.round(secs) + ' s'; }
function showResult(won, secs, record) {
  const stats = store.get('stats', {})[diffKey] || { played: 0, won: 0 };
  const best = store.get('best', {})[diffKey];
  const pct = stats.played ? Math.round(100 * stats.won / stats.played) : 0;
  if (won) {
    showOverlay('🎉 Brettet er ryddet!',
      `<div class="big">${fmt(secs)}</div>${record ? '<div class="rec">★ Ny rekord på ' + DIFFS[diffKey].label.toLowerCase() + '!</div>' : `Rekord: ${fmt(best)}`}
       <div style="margin-top:8px">Vunnet ${stats.won} av ${stats.played} (${pct} %)</div>`);
  } else {
    showOverlay('💥 BOOM!',
      `Du trådte på en mine.<br>${best ? 'Rekord: ' + fmt(best) + '<br>' : ''}Vunnet ${stats.won} av ${stats.played} (${pct} %)`);
  }
}
function showStats() {
  const best = store.get('best', {}), stats = store.get('stats', {});
  const rows_ = Object.entries(DIFFS).map(([k, d]) => {
    const s = stats[k] || { played: 0, won: 0 };
    return `<tr><td><b>${d.label}</b><br><small>${s.won}/${s.played} vunnet</small></td><td>${best[k] ? fmt(best[k]) : '–'}</td></tr>`;
  }).join('');
  showOverlay('🏆 Rekorder', `<table>${rows_}</table>`);
}
function setHint() {
  hintEl.textContent = isTouchDevice
    ? 'Trykk: grav · Hold inne: flagg · Trykk på tall: åpne naboer'
    : 'Venstreklikk: grav · Høyreklikk: flagg · Klikk på tall: åpne naboer · N: nytt spill · F: flaggmodus';
}

// ================================================================ INPUT
function cellAt(e) {
  const r = canvas.getBoundingClientRect();
  const x = Math.floor((e.clientX - r.left) / (r.width / cols));
  const y = Math.floor((e.clientY - r.top) / (r.height / rows));
  if (x < 0 || y < 0 || x >= cols || y >= rows) return -1;
  return y * cols + x;
}
const active = () => state === 'ready' || state === 'playing';

function primaryAction(i) {
  const c = cells[i];
  if (c.open) chord(i);
  else if (flagMode) toggleFlag(i);
  else reveal(i);
}

canvas.addEventListener('contextmenu', e => e.preventDefault());

canvas.addEventListener('pointerdown', e => {
  sfx.ensure();
  const i = cellAt(e);
  if (i < 0 || !active()) return;
  canvas.setPointerCapture(e.pointerId);
  if (e.pointerType === 'mouse') {
    mouseButtons = e.buttons;
    if (e.button === 2 && !(e.buttons & 1)) { toggleFlag(i); return; }
    if (e.button === 1 || (e.buttons & 3) === 3) { chordGesture = true; chordCell = i; pressed = -1; setFace('😮'); return; }
    if (e.button === 0) {
      if (cells[i].open) chordCell = i; else pressed = i;
      setFace('😮');
    }
  } else {
    if (touch) return; // ett trykk av gangen
    touch = { id: e.pointerId, idx: i, x: e.clientX, y: e.clientY, t: performance.now(), fired: false, moved: false };
    if (!cells[i].open) pressed = i; else chordCell = i;
    touch.timer = setTimeout(() => {
      if (!touch || touch.moved || touch.fired) return;
      touch.fired = true;
      pressed = -1; chordCell = -1;
      // hold inne = motsatt av gjeldende modus
      const c = cells[touch.idx];
      if (!c.open) { flagMode ? reveal(touch.idx) : toggleFlag(touch.idx); }
      vibrate(30);
    }, LONG_PRESS_MS);
  }
});

canvas.addEventListener('pointermove', e => {
  const i = cellAt(e);
  if (e.pointerType === 'mouse') {
    hover = i;
    if (!active()) return;
    // andre knapp trykket mens første holdes → pointermove (ikke pointerdown) i Pointer Events
    if ((e.buttons & 3) === 3 && !chordGesture) { chordGesture = true; pressed = -1; setFace('😮'); }
    if (chordGesture) chordCell = i;
    else if (e.buttons & 1) {
      if (i >= 0 && cells[i].open) { chordCell = i; pressed = -1; }
      else { pressed = i; chordCell = -1; }
    }
  } else if (touch && e.pointerId === touch.id) {
    if (Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 12) {
      touch.moved = true; pressed = -1; chordCell = -1; clearTimeout(touch.timer);
    }
  }
});

canvas.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hover = -1; });

function endPointer(e, cancelled) {
  if (e.pointerType === 'mouse') {
    const i = cellAt(e);
    if (!cancelled && active() && i >= 0) {
      if (chordGesture) {
        chord(i);
      } else if (e.button === 0) {
        if (cells[i].open) chord(i); else if (flagMode) toggleFlag(i); else reveal(i);
      }
    }
    if (e.buttons === 0) chordGesture = false;
    pressed = -1; chordCell = -1;
    if (active()) setFace('🙂');
  } else if (touch && e.pointerId === touch.id) {
    clearTimeout(touch.timer);
    const t = touch; touch = null;
    pressed = -1; chordCell = -1;
    if (!cancelled && !t.fired && !t.moved && active()) primaryAction(t.idx);
  }
}
canvas.addEventListener('pointerup', e => endPointer(e, false));
canvas.addEventListener('pointercancel', e => endPointer(e, true));

// Hindre at iOS zoomer/scroller ved dobbelttrykk på brettet
canvas.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
document.addEventListener('gesturestart', e => e.preventDefault());

faceBtn.addEventListener('click', () => { sfx.ensure(); newGame(); });
document.querySelectorAll('#diffs button').forEach(b => b.addEventListener('click', () => {
  diffKey = b.dataset.diff; store.set('diff', diffKey); newGame();
}));
flagBtn.addEventListener('click', () => setFlagMode(!flagMode));
soundBtn.addEventListener('click', () => setSound(!soundOn));
statsBtn.addEventListener('click', showStats);
$('#ovNew').addEventListener('click', () => newGame());
$('#ovClose').addEventListener('click', hideOverlay);
overlay.addEventListener('click', e => { if (e.target === overlay) hideOverlay(); });

window.addEventListener('keydown', e => {
  if (e.key === 'F2' || e.key === 'n' || e.key === 'N') { e.preventDefault(); newGame(); }
  else if (e.key === 'f' || e.key === 'F') setFlagMode(!flagMode);
  else if (e.key === 'Escape') hideOverlay();
  else if (e.key === '1') { diffKey = 'beginner'; store.set('diff', diffKey); newGame(); }
  else if (e.key === '2') { diffKey = 'intermediate'; store.set('diff', diffKey); newGame(); }
  else if (e.key === '3') { diffKey = 'expert'; store.set('diff', diffKey); newGame(); }
});

let resizeTO = 0, lastPortrait = window.innerHeight > window.innerWidth * 1.1;
window.addEventListener('resize', () => {
  clearTimeout(resizeTO);
  resizeTO = setTimeout(() => {
    const portrait = window.innerHeight > window.innerWidth * 1.1;
    // snu brettet ved rotasjon hvis spillet ikke er i gang
    if (portrait !== lastPortrait && state === 'ready') { lastPortrait = portrait; newGame(); return; }
    lastPortrait = portrait;
    layout();
  }, 120);
});

// ================================================================ START
setSound(soundOn);
setFlagMode(false);
setHint();
newGame();
requestAnimationFrame(frame);

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// eksponert for testing
window.__ms = { get state() { return state; }, get cells() { return cells; }, reveal, toggleFlag, chord, newGame, get cols() { return cols; } };
})();
