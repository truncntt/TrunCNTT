// Draws every profile card (light + dark) into profile/cards/ and writes README.md.
// Style: a terminal session. Everything is built from squares and monospace text.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as icons from 'simple-icons';

const require = createRequire(import.meta.url);
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '..');
const cardsDir = path.join(dir, 'cards');
const config = JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8'));

const exists = (p) => access(p).then(() => true, () => false);

// ---------------------------------------------------------------- data
const dataFile = path.join(dir, 'data', 'github.json');
const real = (await exists(dataFile)) ? JSON.parse(await readFile(dataFile, 'utf8')) : null;
const SAMPLE = !real;
const data = real ?? sampleData();

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function sampleData() {
  const r = rng(42);
  const days = [];
  const end = new Date(Date.UTC(2026, 11, 19));
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 52 * 7 - end.getUTCDay());
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const v = r();
    days.push({ date: d.toISOString().slice(0, 10), count: v < 0.35 ? 0 : Math.floor(v * v * 12) });
  }
  return {
    login: config.username,
    followers: 12,
    stats: { commits: 640, pullRequests: 48, issues: 9, stars: 15, repos: 20 },
    allTimeContributions: 2100,
    languages: [
      { name: 'PHP', color: '#4F5D95', size: 40 }, { name: 'Vue', color: '#41b883', size: 22 },
      { name: 'TypeScript', color: '#3178c6', size: 16 }, { name: 'C#', color: '#178600', size: 12 },
      { name: 'HTML', color: '#e34c26', size: 6 }, { name: 'CSS', color: '#563d7c', size: 4 },
    ],
    calendar: { total: days.reduce((s, d) => s + d.count, 0), days },
  };
}

// ---------------------------------------------------------------- fonts
const fontFile = (subset, weight) =>
  require.resolve(`@fontsource/jetbrains-mono/files/jetbrains-mono-${subset}-${weight}-normal.woff2`);
const fontBuf = {};
for (const sub of ['latin', 'vietnamese']) for (const w of [400, 700]) fontBuf[`${sub}-${w}`] = await readFile(fontFile(sub, w));

const isLatin = (cp) => cp <= 0xff || (cp >= 0x2000 && cp <= 0x206f);
const uRange = (chars) => [...chars].map((c) => 'U+' + c.codePointAt(0).toString(16).toUpperCase()).join(',');

async function fontCss(charsByWeight) {
  let css = '';
  for (const [w, set] of Object.entries(charsByWeight)) {
    const chars = [...set].filter((c) => c.trim());
    const groups = { latin: chars.filter((c) => isLatin(c.codePointAt(0))), vietnamese: chars.filter((c) => !isLatin(c.codePointAt(0))) };
    for (const [sub, list] of Object.entries(groups)) {
      if (!list.length) continue;
      const out = await subsetFont(fontBuf[`${sub}-${w}`], list.join(''), { targetFormat: 'woff2' });
      css += `@font-face{font-family:JBM;font-weight:${w};src:url(data:font/woff2;base64,${out.toString('base64')}) format('woff2');unicode-range:${uRange(list)}}`;
    }
  }
  return css;
}

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FS = 20; // base font size
const CW = 0.6; // JetBrains Mono advance width per em
const fmt = (n) => n.toLocaleString('en-US');
const hash7 = (s) => createHash('sha1').update(s).digest('hex').slice(0, 7);

function wrap(text, max) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if ((line + ' ' + word).trim().length > max) { lines.push(line); line = word; } else line = (line + ' ' + word).trim();
  }
  if (line) lines.push(line);
  return lines;
}

/** One card being drawn: collects text glyphs and keyframes. */
class Card {
  constructor(w, h, theme, period = 12) {
    Object.assign(this, { w, h, c: theme, T: period, chars: { 400: new Set(), 700: new Set() }, kf: new Map(), css: '' });
    this.clearStart = period - 1.4;
    this.clearEnd = period - 0.8;
  }
  p(s) { return Math.min(100, Math.max(0, (s / this.T) * 100)).toFixed(2); }

  /** Returns a class that animates an element in at time `start` (seconds), holds, then clears. */
  anim(kind, start, dur = 0.35) {
    start = Math.round(start * 20) / 20;
    const key = `${kind}${start}`;
    if (!this.kf.has(key)) {
      const name = `k${this.kf.size}`;
      const a = this.p(start), b = this.p(start + dur), c = this.p(this.clearStart), d = this.p(this.clearEnd);
      const from = {
        print: 'opacity:0', fade: 'opacity:0',
        pop: 'opacity:0;transform:scale(.2)',
        drop: 'opacity:0;transform:translateY(-60px)',
        flip: 'opacity:0;transform:scaleX(0)',
        growY: 'transform:scaleY(0)', growX: 'transform:scaleX(0)',
      }[kind];
      const to = { print: 'opacity:1', fade: 'opacity:1', pop: 'opacity:1;transform:scale(1)', drop: 'opacity:1;transform:translateY(0)', flip: 'opacity:1;transform:scaleX(1)', growY: 'transform:scaleY(1)', growX: 'transform:scaleX(1)' }[kind];
      const out = kind.startsWith('grow') ? 'opacity:0' : 'opacity:0';
      const ease = kind === 'print' ? 'step-end' : 'cubic-bezier(.2,.8,.3,1.2)';
      const mid = kind === 'print' ? `${a}%{${from}}${(+a + 0.01).toFixed(2)}%,${c}%{${to}}` : `${a}%{${from};animation-timing-function:${ease}}${b}%,${c}%{${to}}`;
      this.css += `@keyframes ${name}{0%{${from}}${mid}${d}%,100%{${out}}}.${name}{animation:${name} ${this.T}s linear infinite}`;
      this.kf.set(key, name);
    }
    return this.kf.get(key) + (kind === 'print' || kind === 'fade' ? '' : ` t-${kind}`);
  }

  text(x, y, str, { fill = this.c.text, size = FS, weight = 400, anchor, cls = '', extra = '' } = {}) {
    for (const ch of String(str)) this.chars[weight].add(ch);
    return `<text x="${x}" y="${y}" font-size="${size}"${weight !== 400 ? ` font-weight="${weight}"` : ''} fill="${fill}"${anchor ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''}${extra}>${esc(str)}</text>`;
  }

  /** Colored segments on one line, all printed at once. segs: [[text, color, weight?], ...] */
  line(x, y, segs, start, size = FS) {
    let out = '', cx = x;
    for (const [s, fill, weight = 400] of segs) {
      out += this.text(cx, y, s, { fill, weight, size });
      cx += s.length * size * CW;
    }
    return `<g class="${this.anim('print', start)}">${out}</g>`;
  }

  /** Prompt + typed command. Returns [svg, endTime]. */
  command(x, y, cmd, start, perChar = 0.045) {
    const c = this.c;
    const promptSegs = [[`${config.username}@${config.host}`, c.prompt, 700], [':', c.text], ['~', c.path, 700], ['$ ', c.text]];
    let out = this.line(x, y, promptSegs, start);
    let cx = x + promptSegs.reduce((s, [t]) => s + t.length, 0) * FS * CW;
    let t = start + 0.25;
    for (const ch of cmd) {
      if (ch !== ' ') out += this.text(cx, y, ch, { cls: this.anim('print', t) });
      cx += FS * CW;
      t += perChar;
    }
    return [out, t + 0.2];
  }

  async svg(title, body, alt) {
    const c = this.c;
    const bar = 40;
    const dots = ['#FF5F57', '#FEBC2E', '#28C840'].map((col, i) => `<circle cx="${24 + i * 22}" cy="${bar / 2}" r="6.5" fill="${col}"/>`).join('');
    const ttl = this.text(this.w / 2, 26, title, { fill: c.muted, size: 15, anchor: 'middle' });
    const sample = this.sample ? this.text(this.w - 18, 26, '[ sample data ]', { fill: c.warn, size: 14, anchor: 'end' }) : '';
    const fonts = await fontCss(this.chars);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-label="${esc(alt)}">
<title>${esc(alt)}</title>
<style>${fonts}
text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}
.t-pop,.t-flip,.t-drop{transform-box:fill-box;transform-origin:center}
.t-growY{transform-box:fill-box;transform-origin:top}
.t-growX{transform-box:fill-box;transform-origin:left}
.cursor{animation:blink 1s step-end infinite}@keyframes blink{50%{opacity:0}}
${this.css}
@media (prefers-reduced-motion: reduce){*{animation:none!important}}
</style>
<rect x="0.5" y="0.5" width="${this.w - 1}" height="${this.h - 1}" rx="12" fill="${c.bg}" stroke="${c.border}"/>
<path d="M0.5 ${bar}V12.5a12 12 0 0 1 12-12h${this.w - 25}a12 12 0 0 1 12 12V${bar}Z" fill="${c.bar}"/>
<line x1="0.5" y1="${bar}" x2="${this.w - 0.5}" y2="${bar}" stroke="${c.border}"/>
${dots}${ttl}${sample}
${body}
</svg>`;
  }
}

// ---------------------------------------------------------------- icons
function iconFor(key, size, color) {
  const map = { github: 'siGithub' };
  const si = icons[map[key] ?? 'si' + key[0].toUpperCase() + key.slice(1)];
  const s = size / 24;
  if (si) return `<g transform="scale(${s})"><path d="${si.path}" fill="${color}"/></g>`;
  // Simple line icons for logos simple-icons doesn't ship.
  const lineW = (w) => `fill="none" stroke="${color}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
  const line = lineW(1.8);
  const shapes = {
    csharp: `<path d="M12 2l8.7 5v10L12 22l-8.7-5V7z" ${line}/><path d="M13.5 9.2a3.4 3.4 0 1 0 0 5.6" ${line}/><path d="M15.6 10.3v3.6M17.6 10.3v3.6M14.9 11.1h3.4M14.9 13.1h3.4" ${lineW(1.2)}/>`,
    sqlserver: `<ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" ${line}/><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" ${line}/>`,
    linkedin: `<rect x="3" y="3" width="18" height="18" rx="3" ${line}/><path d="M8 10v7M8 7v.01M12 17v-4a2 2 0 0 1 4 0v4M12 10v7" ${line}/>`,
  };
  return `<g transform="scale(${s})">${shapes[key] ?? `<path d="M8 6l-5 6 5 6M16 6l5 6-5 6" ${line}/>`}</g>`;
}

// Icons in a theme-appropriate tone: use the brand colour unless it's too close to the background.
function brandColor(key, c, dark) {
  const si = icons['si' + key[0].toUpperCase() + key.slice(1)];
  if (!si) return c.text;
  const hex = si.hex;
  const lum = (parseInt(hex.slice(0, 2), 16) * 299 + parseInt(hex.slice(2, 4), 16) * 587 + parseInt(hex.slice(4, 6), 16) * 114) / 1000;
  if (dark && lum < 60) return c.text;
  if (!dark && lum > 215) return c.text;
  return '#' + hex;
}

// ---------------------------------------------------------------- avatar
async function avatarGrid(n) {
  const candidates = [config.photo && path.resolve(dir, config.photo), path.join(dir, 'data', 'avatar.png')].filter(Boolean);
  for (const file of candidates) {
    if (!(await exists(file))) continue;
    let img = sharp(file);
    const meta = await img.metadata();
    if (config.photoCrop) {
      const { left, top, size } = config.photoCrop;
      const k = meta.width / (config.photoCrop.sourceWidth ?? meta.width);
      img = img.extract({ left: Math.round(left * k), top: Math.round(top * k), width: Math.round(size * k), height: Math.round(size * k) });
    }
    const { data: px } = await img.resize(n, n, { fit: 'cover', position: 'attention' }).greyscale().normalise().raw().toBuffer({ resolveWithObject: true });
    return [...px].map((v) => v / 255);
  }
  return null;
}

// ---------------------------------------------------------------- cards
const C = config;
const calDays = data.calendar.days;

function streaks(days) {
  let longest = { len: 0, start: null, end: null }, run = 0, runStart = null;
  days.forEach((d, i) => {
    if (d.count > 0) {
      if (!run) runStart = i;
      run++;
      if (run > longest.len) longest = { len: run, start: runStart, end: i };
    } else run = 0;
  });
  // current: ends today or yesterday
  let i = days.length - 1;
  if (days[i]?.count === 0) i--;
  let cur = 0;
  const curEnd = i;
  while (i >= 0 && days[i].count > 0) { cur++; i--; }
  return { longest, current: { len: cur, start: cur ? curEnd - cur + 1 : null, end: cur ? curEnd : null } };
}

const shortDate = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

async function header(theme, dark) {
  const k = new Card(1280, 450, theme, 13);
  k.sample = SAMPLE;
  const c = theme;
  let [body, t] = k.command(40, 82, 'neofetch', 0.2);
  // avatar as squares
  const N = 30, cell = 10, gap = 1, ax = 40, ay = 104;
  const grid = await avatarGrid(N);
  if (grid) {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const v = grid[y * N + x];
      const level = Math.max(0, Math.min(4, Math.floor((dark ? v : 1 - v) * 5)));
      body += `<rect x="${ax + x * (cell + gap)}" y="${ay + y * (cell + gap)}" width="${cell}" height="${cell}" rx="2" fill="${c.squares[level]}" class="${k.anim('pop', t + (x + y) * 0.022)}"/>`;
    }
  } else {
    // fallback: the initial in a 5x7 pixel font on a contribution-style grid
    const glyph = ['11111', '00100', '00100', '00100', '00100', '00100', '00100'];
    const r = rng(7);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const gx = Math.floor((x - 5) / 4), gy = Math.floor((y - 1) / 4);
      const on = gx >= 0 && gx < 5 && gy >= 0 && gy < 7 && glyph[gy][gx] === '1';
      body += `<rect x="${ax + x * (cell + gap)}" y="${ay + y * (cell + gap)}" width="${cell}" height="${cell}" rx="2" fill="${c.squares[on ? 4 : Math.floor(r() * 2)]}" class="${k.anim('pop', t + (x + y) * 0.022)}"/>`;
    }
  }
  // info column
  const ix = 400;
  let y = 128;
  t += 0.6;
  const user = `${C.username}@${C.host}`;
  body += k.line(ix, y, [[C.username, c.prompt, 700], ['@', c.text], [C.host, c.prompt, 700]], t);
  y += 22;
  body += k.line(ix, y, [['-'.repeat(user.length), c.muted]], (t += 0.1));
  const years = new Date().getUTCFullYear() - C.codingSince;
  const rows = [
    ['Name', C.name],
    ['Role', C.role],
    ['Location', C.location],
    ['Focus', C.focus],
    ['Stack', C.stack.slice(0, 5).map((s) => s.name).join(', ')],
    ['Uptime', `${years}+ years (since ${C.codingSince})`],
    ['Activity', `${fmt(data.calendar.total)} contributions in the last year`],
  ];
  for (const [key, val] of rows) {
    y += 32;
    body += k.line(ix, y, [[key, c.key, 700], [': ', c.text], [val, c.text]], (t += 0.18));
  }
  y += 26;
  t += 0.2;
  const pal = [c.err, c.warn, c.prompt, c.path, c.key, ...c.squares.slice(1).reverse()];
  pal.slice(0, 8).forEach((col, i) => {
    body += `<rect x="${ix + i * 34}" y="${y}" width="30" height="30" rx="4" fill="${col}" class="${k.anim('pop', t + i * 0.07)}"/>`;
  });
  return k.svg(`${user}: ~`, body, `${C.name} — ${C.role}, ${C.location}`);
}

async function about(theme) {
  const n = C.about.length;
  const k = new Card(1280, 120 + n * 44 + 20, theme, 12);
  const c = theme;
  let [body, t] = k.command(40, 82, 'git log --graph --oneline --decorate', 0.2);
  const y0 = 130, gx = 52;
  body += `<rect x="${gx - 1.5}" y="${y0 - 6}" width="3" height="${(n - 1) * 44 + 12}" fill="${c.prompt}" class="${k.anim('growY', t + 0.1, n * 0.35)}"/>`;
  C.about.forEach((e, i) => {
    const y = y0 + i * 44;
    const st = t + 0.15 + i * 0.35;
    body += `<rect x="${gx - 7}" y="${y - 13}" width="14" height="14" rx="3" fill="${i === 0 ? c.warn : c.prompt}" class="${k.anim('pop', st)}"/>`;
    const segs = [[hash7(e.message), c.warn], [' ', c.text]];
    if (i === 0) segs.push(['(', c.warn], ['HEAD -> ', c.path, 700], ['main', c.prompt, 700], [') ', c.warn]);
    segs.push([e.message, c.text], ['  · ' + e.when, c.muted]);
    body += k.line(gx + 24, y, segs, st);
  });
  return k.svg('git log', body, `About ${C.name}: ` + C.about.map((e) => `${e.message} (${e.when})`).join('; '));
}

async function stack(theme, dark) {
  const per = 8, rows = Math.ceil(C.stack.length / per);
  const tw = 140, th = 112, gap = 10;
  const k = new Card(1280, 110 + rows * (th + gap) + 20, theme, 12);
  const c = theme;
  let [body, t] = k.command(40, 82, 'ls ~/.stack', 0.2);
  const x0 = (1280 - (per * tw + (per - 1) * gap)) / 2;
  C.stack.forEach((s, i) => {
    const x = x0 + (i % per) * (tw + gap), y = 108 + Math.floor(i / per) * (th + gap);
    const col = brandColor(s.icon, c, dark);
    body += `<g class="${k.anim('flip', t + i * 0.12, 0.45)}"><rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="8" fill="${c.bar}" stroke="${c.border}"/>`
      + `<g transform="translate(${x + tw / 2 - 20} ${y + 18})">${iconFor(s.icon, 40, col)}</g>`
      + k.text(x + tw / 2, y + 90, s.name, { size: 16, anchor: 'middle', fill: c.text }) + '</g>';
  });
  return k.svg('~/.stack', body, `Tech stack: ${C.stack.map((s) => s.name).join(', ')}`);
}

async function stats(theme) {
  const k = new Card(630, 380, theme, 12);
  k.sample = SAMPLE;
  const c = theme;
  let [body, t] = k.command(30, 82, 'gh stats --all-time', 0.2);
  const items = [['commits', data.stats.commits], ['PRs', data.stats.pullRequests], ['issues', data.stats.issues], ['stars', data.stats.stars], ['repos', data.stats.repos]];
  const maxLog = Math.log10(Math.max(...items.map(([, v]) => v), 10) + 1);
  const sq = 14, sg = 4, maxSq = 18;
  items.forEach(([label, v], i) => {
    const y = 140 + i * 48;
    const st = t + i * 0.3;
    body += k.line(30, y, [[label.padEnd(8), c.key, 700]], st);
    const n = v > 0 ? Math.max(1, Math.round((Math.log10(v + 1) / maxLog) * maxSq)) : 0;
    for (let j = 0; j < maxSq; j++) {
      const lvl = j < n ? Math.min(4, 1 + Math.floor((j / maxSq) * 4)) : 0;
      body += `<rect x="${140 + j * (sq + sg)}" y="${y - 14}" width="${sq}" height="${sq}" rx="3" fill="${c.squares[lvl]}" class="${k.anim(j < n ? 'drop' : 'fade', st + 0.1 + j * 0.04)}"/>`;
    }
    body += k.text(600, y, fmt(v), { anchor: 'end', weight: 700, fill: c.text, cls: k.anim('pop', st + 0.1 + n * 0.04) });
  });
  body += k.text(30, 362, 'log scale · public data', { size: 13, fill: c.muted });
  return k.svg('gh stats', body, `GitHub stats: ${items.map(([l, v]) => `${fmt(v)} ${l}`).join(', ')}`);
}

async function languages(theme) {
  const k = new Card(630, 380, theme, 12);
  k.sample = SAMPLE;
  const c = theme;
  let [body, t] = k.command(30, 82, 'gh linguist', 0.2);
  const total = data.languages.reduce((s, l) => s + l.size, 0) || 1;
  let top = data.languages.slice(0, 6).map((l) => ({ ...l, pct: (l.size / total) * 100 }));
  const rest = 100 - top.reduce((s, l) => s + l.pct, 0);
  if (rest > 0.5) top.push({ name: 'Other', color: c.muted, pct: rest });
  // largest-remainder rounding to exactly 100 squares
  const counts = top.map((l) => Math.floor(l.pct));
  const order = top.map((l, i) => [l.pct - Math.floor(l.pct), i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; counts.reduce((a, b) => a + b, 0) < 100; i++) counts[order[i % order.length][1]]++;
  const cells = counts.flatMap((n, i) => Array(n).fill(top[i].color || c.muted));
  const s = 22, g = 4, x0 = 30, y0 = 106;
  cells.forEach((col, i) => {
    const x = i % 10, y = Math.floor(i / 10);
    body += `<rect x="${x0 + x * (s + g)}" y="${y0 + y * (s + g)}" width="${s}" height="${s}" rx="4" fill="${col}" class="${k.anim('pop', t + i * 0.025)}"/>`;
  });
  top.forEach((l, i) => {
    const y = 128 + i * 34, st = t + 0.3 + i * 0.2;
    body += `<rect x="320" y="${y - 14}" width="16" height="16" rx="3" fill="${l.color || c.muted}" class="${k.anim('pop', st)}"/>`;
    body += k.line(346, y, [[l.name.padEnd(12).slice(0, 12), c.text], [(l.pct.toFixed(1) + '%').padStart(6), c.muted]], st);
  });
  return k.svg('languages', body, `Languages by code size: ${top.map((l) => `${l.name} ${l.pct.toFixed(1)}%`).join(', ')}`);
}

async function streak(theme) {
  const k = new Card(1280, 340, theme, 14);
  k.sample = SAMPLE;
  const c = theme;
  let [body, t] = k.command(40, 82, 'git calendar --last-year', 0.2);
  const days = calDays;
  const { longest, current } = streaks(days);
  const first = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const max = Math.max(...days.map((d) => d.count), 1);
  const lvl = (n) => (n === 0 ? 0 : Math.min(4, 1 + Math.floor((n / max) * 3.999)));
  const s = 14, g = 3, x0 = 40, y0 = 130;
  let lastMonth = -1, lastLabelX = -99;
  days.forEach((d, i) => {
    const idx = i + first, col = Math.floor(idx / 7), row = idx % 7;
    const x = x0 + col * (s + g), y = y0 + row * (s + g);
    const m = new Date(d.date + 'T00:00:00Z').getUTCMonth();
    if (row === 0 || i === 0) {
      if (m !== lastMonth && col < 52 && x - lastLabelX > 40) {
        body += k.text(x, y0 - 10, new Date(d.date + 'T00:00:00Z').toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 13, fill: c.muted });
        lastMonth = m;
        lastLabelX = x;
      }
    }
    body += `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="3" fill="${c.squares[lvl(d.count)]}" class="${k.anim('pop', t + col * 0.03)}"/>`;
  });
  // longest streak lights up one day at a time
  const lt = t + 53 * 0.03 + 0.5;
  if (longest.len) {
    const step = Math.min(0.12, 4 / longest.len);
    for (let i = longest.start; i <= longest.end; i++) {
      const idx = i + first, col = Math.floor(idx / 7), row = idx % 7;
      body += `<rect x="${x0 + col * (s + g) - 1.5}" y="${y0 + row * (s + g) - 1.5}" width="${s + 3}" height="${s + 3}" rx="4" fill="${c.warn}" stroke="${c.bg}" stroke-width="1" class="${k.anim('pop', lt + (i - longest.start) * step, 0.25)}"/>`;
    }
  }
  // legend
  const ly = y0 + 7 * (s + g) + 22;
  body += k.text(x0, ly + 2, 'less', { size: 13, fill: c.muted });
  c.squares.forEach((col, i) => (body += `<rect x="${x0 + 44 + i * (s + g)}" y="${ly - 11}" width="${s}" height="${s}" rx="3" fill="${col}"/>`));
  body += k.text(x0 + 44 + 5 * (s + g) + 6, ly + 2, 'more', { size: 13, fill: c.muted });
  body += `<rect x="${x0 + 250}" y="${ly - 11}" width="${s}" height="${s}" rx="3" fill="${c.warn}"/>`;
  body += k.text(x0 + 272, ly + 2, 'longest streak', { size: 13, fill: c.muted });
  // side stats
  const sx = 990;
  const range = (r) => (r.len ? `${shortDate(days[r.start].date)} - ${shortDate(days[r.end].date)}` : 'no streak yet');
  const blocks = [
    ['total', `${fmt(data.calendar.total)}`, `${shortDate(days[0].date)} - now`],
    ['current streak', `${current.len} day${current.len === 1 ? '' : 's'}`, range(current)],
    ['longest streak', `${longest.len} day${longest.len === 1 ? '' : 's'}`, range(longest)],
  ];
  blocks.forEach(([label, val, sub], i) => {
    const y = 128 + i * 64, st = lt + 0.2 + i * 0.25;
    body += `<g class="${k.anim('fade', st)}">` + k.text(sx, y, label, { size: 14, fill: c.muted })
      + k.text(sx, y + 26, val, { size: 24, weight: 700, fill: i === 2 ? c.warn : c.prompt })
      + k.text(sx, y + 46, sub, { size: 12, fill: c.muted }) + '</g>';
  });
  return k.svg('contributions', body, `${fmt(data.calendar.total)} contributions in the last year. Current streak ${current.len} days, longest streak ${longest.len} days.`);
}

async function projectsHead(theme) {
  const k = new Card(1280, 130, theme, 12);
  const c = theme;
  let [body, t] = k.command(40, 82, 'ls -la ~/projects', 0.2);
  body += k.line(40, 112, [[`total ${C.projects.length}`, c.muted], ['  ·  pinned work, click a card to open the repo', c.muted]], t);
  return k.svg('~/projects', body, 'Projects');
}

async function project(theme, p, i) {
  const k = new Card(630, 230, theme, 12);
  const c = theme;
  let [body, t] = k.command(26, 82, 'cat README.md', 0.2 + i * 0.15);
  body += k.line(26, 120, [['# ', c.muted], [p.name, c.path, 700]], t);
  wrap(p.description, 46).slice(0, 2).forEach((ln, j) => (body += k.line(26, 152 + j * 26, [[ln, c.text]], t + 0.15 + j * 0.1)));
  const langColor = data.languages.find((l) => l.name === p.language)?.color || data.repos?.find((r) => r.name === p.name)?.color || c.muted;
  const y = 206, st = t + 0.5;
  body += `<circle cx="34" cy="${y - 6}" r="7" fill="${langColor}" class="${k.anim('pop', st)}"/>`;
  body += k.line(48, y, [[p.language, c.muted]], st);
  let x = 48 + (p.language.length + 2) * 15 * CW + 20;
  p.tags.forEach((tag, j) => {
    const w = (tag.length + 2) * 15 * CW + 6;
    body += `<g class="${k.anim('pop', st + 0.15 + j * 0.12)}"><rect x="${x}" y="${y - 19}" width="${w}" height="26" rx="13" fill="${c.bar}" stroke="${c.border}"/>`
      + k.text(x + w / 2, y - 1, tag, { size: 15, fill: c.key, anchor: 'middle' }) + '</g>';
    x += w + 8;
  });
  return k.svg(`~/projects/${p.name}`, body, `${p.name}: ${p.description} (${p.language}; ${p.tags.join(', ')})`);
}

async function linkCard(theme, l, i, dark) {
  const k = new Card(300, 100, theme, 12);
  const c = theme;
  const col = brandColor(l.icon, c, dark);
  let body = `<g class="${k.anim('pop', 0.4 + i * 0.15)}"><g transform="translate(36 52)">${iconFor(l.icon, 30, col)}</g>`
    + k.text(82, 76, l.label, { size: 22, weight: 700, fill: c.text }) + k.text(270, 76, '->', { size: 20, fill: c.muted, anchor: 'end' }) + '</g>';
  // no title text in bar for tiny cards
  return (await k.svg('', body, `${l.label} link`)).replace(/<text x="150" y="26"[^>]*><\/text>/, '');
}

async function footer(theme) {
  const k = new Card(1280, 230, theme, 12);
  const c = theme;
  let [body, t] = k.command(40, 82, 'git push origin main', 0.2);
  const objs = 40;
  body += k.line(40, 116, [[`Enumerating objects: ${objs}, done.`, c.muted]], t);
  t += 0.25;
  body += k.line(40, 148, [['Writing objects: ', c.muted]], t);
  const bx = 40 + 'Writing objects: '.length * FS * CW, s = 14, g = 4;
  for (let i = 0; i < objs; i++) body += `<rect x="${bx + i * (s + g)}" y="${134}" width="${s}" height="${s}" rx="3" fill="${c.squares[1 + Math.min(3, Math.floor(i / 10))]}" class="${k.anim('pop', t + 0.1 + i * 0.06)}"/>`;
  t += 0.2 + objs * 0.06;
  body += k.line(bx + objs * (s + g) + 8, 148, [['100% (40/40)', c.muted]], t);
  t += 0.3;
  body += k.line(40, 186, [['Everything up-to-date', c.prompt, 700]], t);
  t += 0.3;
  body += k.line(40, 214, [[`${C.username}@${C.host}`, c.prompt, 700], [':', c.text], ['~', c.path, 700], ['$ ', c.text]], t);
  const cx = 40 + `${C.username}@${C.host}:~$ `.length * FS * CW;
  body += `<g class="${k.anim('print', t)}"><rect x="${cx}" y="198" width="12" height="20" fill="${c.text}" class="cursor"/></g>`;
  return k.svg('git push', body, 'git push origin main: Everything up-to-date');
}

// ---------------------------------------------------------------- render
await mkdir(cardsDir, { recursive: true });
const written = [];
async function both(name, fn) {
  for (const mode of ['light', 'dark']) {
    const svg = await fn(C.theme[mode], mode === 'dark');
    const file = `${name}-${mode}.svg`;
    await writeFile(path.join(cardsDir, file), svg);
    written.push([file, svg]);
  }
}

await both('header', header);
await both('about', about);
await both('stack', (t, d) => stack(t, d));
await both('stats', stats);
await both('languages', languages);
await both('streak', streak);
await both('projects', projectsHead);
for (const [i, p] of C.projects.entries()) await both(`project-${i + 1}`, (t) => project(t, p, i));
for (const [i, l] of C.links.entries()) await both(`link-${i + 1}`, (t, d) => linkCard(t, l, i, d));
await both('footer', footer);

// ---------------------------------------------------------------- README
const altOf = (name) => {
  const svg = written.find(([f]) => f === `${name}-light.svg`)[1];
  return svg.match(/aria-label="([^"]*)"/)[1];
};
const pic = (name, width, href) => {
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${altOf(name)}"></picture>`;
  return href ? `<a href="${esc(href)}">${img}</a>` : img;
};

const readme = `<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->
<div align="center">

${pic('header', '100%', `https://github.com/${C.username}`)}

${pic('about', '100%')}

${pic('stack', '100%')}

${pic('stats', '49%')} ${pic('languages', '49%')}

${pic('streak', '100%')}

${pic('projects', '100%')}

${C.projects.map((p, i) => pic(`project-${i + 1}`, '49%', p.link)).reduce((acc, s, i) => acc + s + (i % 2 ? '\n\n' : ' '), '')}${C.links.map((l, i) => pic(`link-${i + 1}`, '23%', l.url)).join(' ')}

${pic('footer', '100%')}

</div>
`;
await writeFile(path.join(root, 'README.md'), readme);

// ---------------------------------------------------------------- local preview page
const section = (mode, bg, fg) => `<section style="background:${bg};color:${fg}"><h2>${mode}</h2><div class="readme">${readme
  .replace(/<!--.*?-->/s, '')
  .replace(/<picture><source[^>]*><img src="profile\/cards\/([\w-]+)-light\.svg"/g, (_, n) => `<picture><img src="cards/${n}-${mode}.svg"`)}</div></section>`;
const preview = `<!doctype html><meta charset="utf-8"><title>Profile preview</title>
<style>body{margin:0;font-family:system-ui}section{padding:24px 0}h2{width:830px;margin:0 auto 12px;font:600 14px system-ui;opacity:.6;text-transform:uppercase}
.readme{width:830px;margin:0 auto;text-align:center}.readme p{margin:0 0 12px}.readme img{vertical-align:top}.readme a{text-decoration:none}</style>
${section('light', '#ffffff', '#1f2328')}${section('dark', '#0d1117', '#e6edf3')}`;
await writeFile(path.join(dir, 'preview.html'), preview.replace(/\n\n/g, '<p></p>'));

const kb = written.reduce((s, [, v]) => s + v.length, 0) / 1024;
console.log(`render: wrote ${written.length} SVGs (${kb.toFixed(0)} KB total)${SAMPLE ? ' using SAMPLE data' : ''}, README.md and profile/preview.html`);
