// Draws every profile card (light + dark) into profile/cards/ and writes README.md.
// Style: a light code editor (tabs, line numbers, syntax colours, status bar). Squares for all charts.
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
const FS = 18; // base font size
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

const LH = 30; // code line height
const TITLE_H = 34, TABS_H = 36, STATUS_H = 26;

/** One card being drawn: collects text glyphs and keyframes. */
class Card {
  constructor(w, h, theme, period = 12) {
    Object.assign(this, { w, h, c: theme, T: period, chars: { 400: new Set(), 700: new Set() }, kf: new Map(), css: '' });
    this.clearStart = period - 1.4;
    this.clearEnd = period - 0.8;
  }
  p(s) { return Math.min(100, Math.max(0, (s / this.T) * 100)).toFixed(2); }

  /** Returns a class that animates an element in at `start` seconds, holds, then clears before the loop restarts. */
  anim(kind, start, dur = 0.35) {
    start = Math.round(start * 20) / 20;
    const key = `${kind}${start}${dur}`;
    if (!this.kf.has(key)) {
      const name = `k${this.kf.size}`;
      const a = this.p(start), b = this.p(start + dur), c = this.p(this.clearStart), d = this.p(this.clearEnd);
      const from = {
        print: 'opacity:0', fade: 'opacity:0',
        pop: 'opacity:0;transform:scale(.2)',
        rise: 'opacity:0;transform:translateY(10px)',
        flip: 'opacity:0;transform:scaleX(0)',
        growY: 'transform:scaleY(0)', growX: 'transform:scaleX(0)',
      }[kind];
      const to = { print: 'opacity:1', fade: 'opacity:1', pop: 'opacity:1;transform:scale(1)', rise: 'opacity:1;transform:translateY(0)', flip: 'opacity:1;transform:scaleX(1)', growY: 'transform:scaleY(1)', growX: 'transform:scaleX(1)' }[kind];
      const ease = 'cubic-bezier(.2,.8,.3,1.15)';
      const mid = kind === 'print' ? `${a}%{${from}}${(+a + 0.01).toFixed(2)}%,${c}%{${to}}` : `${a}%{${from};animation-timing-function:${ease}}${b}%,${c}%{${to}}`;
      this.css += `@keyframes ${name}{0%{${from}}${mid}${d}%,100%{opacity:0}}.${name}{animation:${name} ${this.T}s linear infinite}`;
      this.kf.set(key, name);
    }
    return this.kf.get(key) + (['print', 'fade'].includes(kind) ? '' : ` t-${kind}`);
  }

  text(x, y, str, { fill = this.c.text, size = FS, weight = 400, anchor, cls = '', italic = false } = {}) {
    for (const ch of String(str)) this.chars[weight].add(ch);
    return `<text x="${x}" y="${y}" font-size="${size}"${weight !== 400 ? ` font-weight="${weight}"` : ''}${italic ? ' font-style="italic"' : ''} fill="${fill}"${anchor ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''}>${esc(str)}</text>`;
  }

  /** Tokens on one line: [[text, role|#colour, weight?], ...]. Returns [svg, endX]. */
  tokens(x, y, toks, size = FS) {
    let out = '', cx = x;
    for (const [s, role = 'text', weight = 400] of toks) {
      const fill = role.startsWith('#') ? role : this.c[role] ?? this.c.text;
      if (s.trim()) out += this.text(cx, y, s, { fill, weight, size, italic: role === 'com' });
      cx += s.length * size * CW;
    }
    return [out, cx];
  }

  line(x, y, toks, start, size = FS) {
    const [out] = this.tokens(x, y, toks, size);
    return `<g class="${this.anim('print', start)}">${out}</g>`;
  }

  /** Code block with a line-number gutter. Each line appears after the previous one. */
  code(x, y, lines, start, step = 0.16, { firstLine = 1, cursor = true } = {}) {
    let out = '', t = start, endX = x + 56;
    lines.forEach((toks, i) => {
      const ly = y + i * LH;
      const [svg, ex] = this.tokens(x + 56, ly, toks);
      out += `<g class="${this.anim('print', t)}">${this.text(x + 36, ly, String(firstLine + i), { fill: this.c.gutter, size: 15, anchor: 'end' })}${svg}</g>`;
      endX = ex;
      t += step;
    });
    const ly = y + (lines.length - 1) * LH;
    if (cursor) out += `<g class="${this.anim('print', t)}"><rect x="${endX + 2}" y="${ly - 16}" width="2" height="21" fill="${this.c.text}" class="cursor"/></g>`;
    return [out, t];
  }

  /** Prompt + typed command for the integrated terminal. Returns [svg, endTime]. */
  command(x, y, cmd, start, perChar = 0.045) {
    const toks = [[`${config.username}@${config.host}`, 'ok', 700], [':', 'text'], ['~', 'prop', 700], ['$ ', 'text']];
    let out = this.line(x, y, toks, start);
    let cx = x + toks.reduce((s, [t]) => s + t.length, 0) * FS * CW;
    let t = start + 0.25;
    for (const ch of cmd) {
      if (ch !== ' ') out += this.text(cx, y, ch, { cls: this.anim('print', t) });
      cx += FS * CW;
      t += perChar;
    }
    return [out, t + 0.2];
  }

  tab(x, name, icon, active, y = TITLE_H) {
    const c = this.c, size = 13;
    const w = 26 + 22 + name.length * size * CW + (active ? 34 : 18);
    let out = `<rect x="${x}" y="${y}" width="${w}" height="${TABS_H}" fill="${active ? c.bg : c.chrome}"/>`;
    if (active) out += `<rect x="${x}" y="${y}" width="${w}" height="2" fill="${c.accent}"/>`;
    out += `<line x1="${x + w}" y1="${y}" x2="${x + w}" y2="${y + TABS_H}" stroke="${c.border}"/>`;
    if (icon) out += this.text(x + 14, y + 23, icon[0], { size: 11, weight: 700, fill: icon[1] });
    out += this.text(x + 26 + (icon ? 22 : 0) - (icon ? 0 : 22), y + 23, name, { size, fill: active ? c.text : c.muted });
    if (active) out += this.text(x + w - 18, y + 23, 'x', { size: 13, fill: c.muted, anchor: 'middle' });
    return [out, w];
  }

  /** Editor window: title bar, tab strip, optional status bar. */
  async svg(alt, body, { title = '', tabs = [], status = null, bare = false } = {}) {
    const c = this.c, w = this.w, h = this.h;
    let chrome = '';
    if (!bare) {
      const dots = ['#FF5F57', '#FEBC2E', '#28C840'].map((col, i) => `<circle cx="${20 + i * 20}" cy="${TITLE_H / 2}" r="6" fill="${col}"/>`).join('');
      chrome += `<path d="M0.5 ${TITLE_H + (tabs.length ? TABS_H : 0)}V10.5a10 10 0 0 1 10-10h${w - 21}a10 10 0 0 1 10 10V${TITLE_H + (tabs.length ? TABS_H : 0)}Z" fill="${c.chrome}"/>`;
      chrome += dots + this.text(w / 2, 22, title, { size: 13, fill: c.muted, anchor: 'middle' });
      if (this.sample) chrome += this.text(w - 16, 22, 'sample data', { size: 12, fill: c.warn, anchor: 'end' });
      if (tabs.length) {
        chrome += `<line x1="0.5" y1="${TITLE_H + TABS_H - 0.5}" x2="${w - 0.5}" y2="${TITLE_H + TABS_H - 0.5}" stroke="${c.border}"/>`;
        let x = 0.5;
        for (const tb of tabs) {
          if (tb.at != null) x = tb.at;
          const [svg, tw] = this.tab(x, tb.name, tb.icon, tb.active);
          chrome += svg;
          x += tw;
        }
      } else {
        chrome += `<line x1="0.5" y1="${TITLE_H}" x2="${w - 0.5}" y2="${TITLE_H}" stroke="${c.border}"/>`;
      }
      if (status) {
        chrome += `<path d="M0.5 ${h - STATUS_H}H${w - 0.5}V${h - 10.5}a10 10 0 0 1-10 10H10.5a10 10 0 0 1-10-10Z" fill="${c.status}"/>`;
        let x = 14;
        for (const s of status.left ?? []) { chrome += this.text(x, h - 8, s, { size: 13, fill: c.statusText }); x += s.length * 13 * CW + 22; }
        x = w - 14;
        for (const s of status.right ?? []) { chrome += this.text(x, h - 8, s, { size: 13, fill: c.statusText, anchor: 'end' }); x -= s.length * 13 * CW + 22; }
      }
    }
    const fonts = await fontCss(this.chars);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(alt)}">
<title>${esc(alt)}</title>
<style>${fonts}
text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}
.t-pop,.t-flip,.t-rise{transform-box:fill-box;transform-origin:center}
.t-growY{transform-box:fill-box;transform-origin:top}
.t-growX{transform-box:fill-box;transform-origin:left}
.cursor{animation:blink 1s step-end infinite}@keyframes blink{50%{opacity:0}}
${this.css}
@media (prefers-reduced-motion: reduce){*{animation:none!important}}
</style>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="10" fill="${c.bg}"/>
${chrome}
${body}
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="10" fill="none" stroke="${c.border}"/>
</svg>`;
  }
}

const ICON = {
  ts: ['TS', '#3178C6'], json: ['{}', '#B08800'], md: ['MD', '#0969DA'], img: ['IMG', '#8250DF'],
  git: ['GIT', '#F05033'], ext: ['EXT', '#1A7F37'], svg: ['SVG', '#BF8700'], sh: ['$_', '#57606A'],
};

// ---------------------------------------------------------------- icons
function iconFor(key, size, color) {
  const si = icons['si' + key[0].toUpperCase() + key.slice(1)];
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

// Brand colour unless it's too close to the background.
function brandColor(key, c, dark) {
  const si = icons['si' + key[0].toUpperCase() + key.slice(1)];
  if (!si) return c.text;
  const hex = si.hex;
  const lum = (parseInt(hex.slice(0, 2), 16) * 299 + parseInt(hex.slice(2, 4), 16) * 587 + parseInt(hex.slice(4, 6), 16) * 114) / 1000;
  if (dark && lum < 70) return c.text;
  if (!dark && lum > 200) return c.text;
  return '#' + hex;
}

// ---------------------------------------------------------------- avatar
async function avatarGrid(n) {
  const candidates = [config.photo && path.resolve(dir, config.photo), path.join(dir, 'data', 'avatar.png')].filter(Boolean);
  for (const file of candidates) {
    if (!(await exists(file))) continue;
    let img = sharp(file);
    const meta = await img.metadata();
    if (config.photoCrop && !config.photo) {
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
const str = (s) => [`"${s}"`, 'str'];
const P = (s) => [s, 'text'];

function streaks(days) {
  let longest = { len: 0, start: null, end: null }, run = 0, runStart = null;
  days.forEach((d, i) => {
    if (d.count > 0) {
      if (!run) runStart = i;
      run++;
      if (run > longest.len) longest = { len: run, start: runStart, end: i };
    } else run = 0;
  });
  let i = days.length - 1;
  if (days[i]?.count === 0) i--;
  let cur = 0;
  const curEnd = i;
  while (i >= 0 && days[i].count > 0) { cur++; i--; }
  return { longest, current: { len: cur, start: cur ? curEnd - cur + 1 : null, end: cur ? curEnd : null } };
}

const shortDate = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const ident = (s) => s.replace(/[^A-Za-z0-9_]/g, '_');
const branchStatus = (extra = []) => ({ left: ['main', '0 errors', ...extra] });

async function header(theme, dark) {
  const k = new Card(1280, 470, theme, 13);
  k.sample = SAMPLE;
  const c = theme;
  const split = 840;
  const years = new Date().getUTCFullYear() - C.codingSince;
  const lines = [
    [[`// Hi there, I'm ${C.name}. Welcome to my GitHub!`, 'com']],
    [['export const ', 'kw'], [ident(C.username), 'fn'], [' = {', 'text']],
    [['  name', 'prop'], P(': '), str(C.name), P(',')],
    [['  role', 'prop'], P(': '), str(C.role), P(',')],
    [['  location', 'prop'], P(': '), str(C.location), P(',')],
    [['  focus', 'prop'], P(': '), str(C.focus), P(',')],
    [['  stack', 'prop'], P(': ['), ...C.stack.slice(0, 5).flatMap((s, i) => [str(s.name), P(i < 4 ? ', ' : '')]), P('],')],
    [['  codingSince', 'prop'], P(': '), [String(C.codingSince), 'num'], P(', '), [`// ${years}+ years`, 'com']],
    [['  contributions', 'prop'], P(': '), [String(data.calendar.total), 'num'], P(', '), ['// last 12 months', 'com']],
    [['};', 'text']],
  ];
  let [body, t] = k.code(16, 102, lines, 0.3, 0.18);
  // split pane divider + avatar preview
  body += `<line x1="${split}" y1="${TITLE_H}" x2="${split}" y2="${k.h - STATUS_H}" stroke="${c.border}"/>`;
  const N = 30, cell = 10, gap = 1, size = N * (cell + gap) - gap;
  const ax = split + (k.w - split - size) / 2, ay = TITLE_H + TABS_H + (k.h - TITLE_H - TABS_H - STATUS_H - size) / 2;
  const grid = await avatarGrid(N);
  const r = rng(7);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let level;
    if (grid) {
      const v = grid[y * N + x];
      level = Math.max(0, Math.min(4, Math.floor((dark ? v : 1 - v) * 5)));
    } else {
      const gx = Math.floor((x - 5) / 4), gy = Math.floor((y - 1) / 4);
      const glyph = ['11111', '00100', '00100', '00100', '00100', '00100', '00100'];
      level = gx >= 0 && gx < 5 && gy >= 0 && gy < 7 && glyph[gy][gx] === '1' ? 4 : Math.floor(r() * 2);
    }
    body += `<rect x="${ax + x * (cell + gap)}" y="${ay + y * (cell + gap)}" width="${cell}" height="${cell}" rx="2" fill="${c.squares[level]}" class="${k.anim('pop', 0.4 + (x + y) * 0.03)}"/>`;
  }
  return k.svg(`${C.name}: ${C.role}, ${C.location}. ${data.calendar.total} contributions in the last year.`, body, {
    title: `${ident(C.username)}.ts - ${C.username}`,
    tabs: [
      { name: `${ident(C.username)}.ts`, icon: ICON.ts, active: true },
      { name: 'stack.json', icon: ICON.json },
      { name: 'README.md', icon: ICON.md },
      { name: 'avatar.png', icon: ICON.img, active: true, at: split },
    ],
    status: { left: ['main', '0 errors', `${fmt(data.calendar.total)} contributions`], right: ['TypeScript', 'UTF-8', 'Ln 10, Col 3'] },
  });
}

async function about(theme) {
  const n = C.about.length;
  const rowH = 42, y0 = 156;
  const k = new Card(1280, y0 + (n - 1) * rowH + 24 + STATUS_H + 10, theme, 12);
  const c = theme;
  const colDate = 1010, colHash = 1180;
  let body = '';
  // column header
  body += k.text(28, 104, 'GRAPH', { size: 12, weight: 700, fill: c.muted });
  body += k.text(110, 104, 'DESCRIPTION', { size: 12, weight: 700, fill: c.muted });
  body += k.text(colDate, 104, 'DATE', { size: 12, weight: 700, fill: c.muted });
  body += k.text(colHash, 104, 'COMMIT', { size: 12, weight: 700, fill: c.muted });
  body += `<line x1="16" y1="118" x2="${k.w - 16}" y2="118" stroke="${c.border}"/>`;
  const gx = 50, t = 0.4;
  body += `<rect x="${gx - 1.5}" y="${y0 - 6}" width="3" height="${(n - 1) * rowH}" fill="${c.prop}" class="${k.anim('growY', t, n * 0.3)}"/>`;
  C.about.forEach((e, i) => {
    const y = y0 + i * rowH, st = t + 0.1 + i * 0.3;
    let row = '';
    if (i === 0) row += `<rect x="12" y="${y - 26}" width="${k.w - 24}" height="${rowH - 4}" rx="6" fill="${c.sel}"/>`;
    row += `<circle cx="${gx}" cy="${y - 6}" r="${i === 0 ? 8 : 6}" fill="${c.bg}" stroke="${c.prop}" stroke-width="3"/>`;
    let x = 110;
    if (i === 0) {
      const bw = 'HEAD -> main'.length * 14 * CW + 18;
      row += `<rect x="${x}" y="${y - 22}" width="${bw}" height="24" rx="12" fill="${c.bg}" stroke="${c.prop}"/>` + k.text(x + 9, y - 5, 'HEAD -> main', { size: 14, weight: 700, fill: c.prop });
      x += bw + 12;
    }
    const m = e.message.match(/^(\w+)(\([^)]*\))?(:)(.*)$/);
    const toks = m ? [[m[1], 'kw', 700], [m[2] ?? '', 'fn'], [':', 'text'], [m[4], 'text']] : [[e.message, 'text']];
    row += k.tokens(x, y, toks)[0];
    row += k.text(colDate, y, e.when, { size: 15, fill: c.muted });
    row += k.text(colHash, y, hash7(e.message), { size: 15, fill: c.const });
    body += `<g class="${k.anim('rise', st)}">${row}</g>`;
  });
  return k.svg(`About ${C.name}: ` + C.about.map((e) => `${e.message} (${e.when})`).join('; '), body, {
    title: `Git Graph - ${C.username}`,
    tabs: [{ name: 'Git Graph', icon: ICON.git, active: true }, { name: 'CHANGELOG.md', icon: ICON.md }],
    status: { left: ['main', `${n} commits shown`], right: ['Git Graph'] },
  });
}

async function stack(theme, dark) {
  const per = 8, rows = Math.ceil(C.stack.length / per);
  const tw = 142, th = 112, gap = 10, top = 122;
  const k = new Card(1280, top + rows * (th + gap) + 8 + STATUS_H, theme, 12);
  const c = theme;
  let body = k.text(28, 104, 'INSTALLED', { size: 12, weight: 700, fill: c.muted });
  body += `<rect x="108" y="90" width="${String(C.stack.length).length * 8 + 16}" height="18" rx="9" fill="${c.status}"/>` + k.text(108 + (String(C.stack.length).length * 8 + 16) / 2, 104, String(C.stack.length), { size: 12, weight: 700, fill: c.statusText, anchor: 'middle' });
  const x0 = (1280 - (per * tw + (per - 1) * gap)) / 2;
  C.stack.forEach((s, i) => {
    const x = x0 + (i % per) * (tw + gap), y = top + Math.floor(i / per) * (th + gap);
    const col = brandColor(s.icon, c, dark);
    body += `<g class="${k.anim('flip', 0.3 + i * 0.1, 0.45)}"><rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="8" fill="${c.chrome}" stroke="${c.border}"/>`
      + `<g transform="translate(${x + tw / 2 - 20} ${y + 18})">${iconFor(s.icon, 40, col)}</g>`
      + k.text(x + tw / 2, y + 90, s.name, { size: 15, anchor: 'middle', fill: c.text }) + '</g>';
  });
  return k.svg(`Tech stack: ${C.stack.map((s) => s.name).join(', ')}`, body, {
    title: 'Extensions - Installed',
    tabs: [{ name: 'Extensions: Installed', icon: ICON.ext, active: true }],
    status: { left: ['main', `${C.stack.length} extensions`], right: ['All up to date'] },
  });
}

async function stats(theme) {
  const k = new Card(630, 380, theme, 12);
  k.sample = SAMPLE;
  const c = theme;
  const items = [['commits', data.stats.commits], ['pullRequests', data.stats.pullRequests], ['issues', data.stats.issues], ['stars', data.stats.stars], ['repos', data.stats.repos]];
  const lines = [[P('{')], ...items.map(([key, v], i) => [P('  '), [`"${key}"`, 'prop'], P(': '), [String(v), 'num'], P(i < items.length - 1 ? ',' : '')]), [P('}')], [['// log scale, public repos', 'com']]];
  let [body, t] = k.code(8, 102, lines, 0.3, 0.15);
  const maxLog = Math.log10(Math.max(...items.map(([, v]) => v), 10) + 1);
  const sq = 12, sg = 3, maxSq = 13, bx = 630 - 22 - maxSq * (sq + sg) + sg;
  items.forEach(([, v], i) => {
    const y = 102 + (i + 1) * LH;
    const n = v > 0 ? Math.max(1, Math.round((Math.log10(v + 1) / maxLog) * maxSq)) : 0;
    for (let j = 0; j < maxSq; j++) {
      const lvl = j < n ? Math.min(4, 1 + Math.floor((j / maxSq) * 4)) : 0;
      body += `<rect x="${bx + j * (sq + sg)}" y="${y - 12}" width="${sq}" height="${sq}" rx="3" fill="${c.squares[lvl]}" class="${k.anim('pop', 0.5 + i * 0.15 + j * 0.05)}"/>`;
    }
  });
  return k.svg(`GitHub stats: ${items.map(([l, v]) => `${fmt(v)} ${l}`).join(', ')}`, body, {
    title: 'stats.jsonc',
    tabs: [{ name: 'stats.jsonc', icon: ICON.json, active: true }],
    status: { left: ['main'], right: ['JSON with Comments'] },
  });
}

async function languages(theme) {
  const k = new Card(630, 380, theme, 12);
  k.sample = SAMPLE;
  const c = theme;
  const total = data.languages.reduce((s, l) => s + l.size, 0) || 1;
  const top = data.languages.slice(0, 6).map((l) => ({ ...l, pct: (l.size / total) * 100 }));
  const rest = 100 - top.reduce((s, l) => s + l.pct, 0);
  if (rest > 0.5) top.push({ name: 'Other', color: c.gutter, pct: rest });
  const counts = top.map((l) => Math.floor(l.pct));
  const order = top.map((l, i) => [l.pct - Math.floor(l.pct), i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; counts.reduce((a, b) => a + b, 0) < 100; i++) counts[order[i % order.length][1]]++;
  const cells = counts.flatMap((n, i) => Array(n).fill(top[i].color || c.gutter));
  const s = 21, g = 4, x0 = 26, y0 = 90;
  let body = '';
  cells.forEach((col, i) => {
    const x = i % 10, y = Math.floor(i / 10);
    body += `<rect x="${x0 + x * (s + g)}" y="${y0 + y * (s + g)}" width="${s}" height="${s}" rx="4" fill="${col}" class="${k.anim('pop', 0.3 + i * 0.025)}"/>`;
  });
  top.forEach((l, i) => {
    const y = 112 + i * 33, st = 0.5 + i * 0.2;
    body += `<g class="${k.anim('rise', st)}"><rect x="306" y="${y - 13}" width="15" height="15" rx="3" fill="${l.color || c.gutter}"/>`
      + k.tokens(332, y, [[l.name.padEnd(12).slice(0, 12), 'text'], [(l.pct.toFixed(1) + '%').padStart(6), 'muted']], 17)[0] + '</g>';
  });
  return k.svg(`Languages by code size: ${top.map((l) => `${l.name} ${l.pct.toFixed(1)}%`).join(', ')}`, body, {
    title: 'Preview languages.md',
    tabs: [{ name: 'Preview languages.md', icon: ICON.md, active: true }],
    status: { left: ['main'], right: ['1 square = 1%'] },
  });
}

async function streak(theme) {
  const k = new Card(1280, 336, theme, 14);
  k.sample = SAMPLE;
  const c = theme;
  const days = calDays;
  const { longest, current } = streaks(days);
  const first = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const max = Math.max(...days.map((d) => d.count), 1);
  const lvl = (n) => (n === 0 ? 0 : Math.min(4, 1 + Math.floor((n / max) * 3.999)));
  const s = 14, g = 3, x0 = 28, y0 = 112;
  let body = '', lastMonth = -1, lastLabelX = -99;
  const t = 0.3;
  days.forEach((d, i) => {
    const idx = i + first, col = Math.floor(idx / 7), row = idx % 7;
    const x = x0 + col * (s + g), y = y0 + row * (s + g);
    const m = new Date(d.date + 'T00:00:00Z').getUTCMonth();
    if ((row === 0 || i === 0) && m !== lastMonth && col < 52 && x - lastLabelX > 40) {
      body += k.text(x, y0 - 10, new Date(d.date + 'T00:00:00Z').toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 13, fill: c.muted });
      lastMonth = m;
      lastLabelX = x;
    }
    body += `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="3" fill="${c.squares[lvl(d.count)]}" class="${k.anim('pop', t + col * 0.03)}"/>`;
  });
  const lt = t + 53 * 0.03 + 0.4;
  if (longest.len) {
    const step = Math.min(0.12, 4 / longest.len);
    for (let i = longest.start; i <= longest.end; i++) {
      const idx = i + first, col = Math.floor(idx / 7), row = idx % 7;
      body += `<rect x="${x0 + col * (s + g) - 1.5}" y="${y0 + row * (s + g) - 1.5}" width="${s + 3}" height="${s + 3}" rx="4" fill="${c.const}" stroke="${c.bg}" class="${k.anim('pop', lt + (i - longest.start) * step, 0.25)}"/>`;
    }
  }
  const ly = y0 + 7 * (s + g) + 24;
  body += k.text(x0, ly + 2, 'less', { size: 13, fill: c.muted });
  c.squares.forEach((col, i) => (body += `<rect x="${x0 + 44 + i * (s + g)}" y="${ly - 11}" width="${s}" height="${s}" rx="3" fill="${col}"/>`));
  body += k.text(x0 + 44 + 5 * (s + g) + 6, ly + 2, 'more', { size: 13, fill: c.muted });
  body += `<rect x="${x0 + 250}" y="${ly - 11}" width="${s}" height="${s}" rx="3" fill="${c.const}"/>`;
  body += k.text(x0 + 272, ly + 2, 'longest streak', { size: 13, fill: c.muted });
  const sx = 990;
  body += `<line x1="${sx - 26}" y1="${TITLE_H + TABS_H + 14}" x2="${sx - 26}" y2="${k.h - STATUS_H - 14}" stroke="${c.border}"/>`;
  const range = (r) => (r.len ? `${shortDate(days[r.start].date)} - ${shortDate(days[r.end].date)}` : 'no streak yet');
  const blocks = [
    ['TOTAL', `${fmt(data.calendar.total)}`, `${shortDate(days[0].date)} - now`, 'ok'],
    ['CURRENT STREAK', `${current.len} day${current.len === 1 ? '' : 's'}`, range(current), 'prop'],
    ['LONGEST STREAK', `${longest.len} day${longest.len === 1 ? '' : 's'}`, range(longest), 'const'],
  ];
  blocks.forEach(([label, val, sub, role], i) => {
    const y = 104 + i * 66, st = 0.4 + i * 0.25;
    body += `<g class="${k.anim('rise', st)}">` + k.text(sx, y, label, { size: 12, weight: 700, fill: c.muted })
      + k.text(sx, y + 27, val, { size: 24, weight: 700, fill: c[role] })
      + k.text(sx, y + 47, sub, { size: 12, fill: c.muted }) + '</g>';
  });
  return k.svg(`${fmt(data.calendar.total)} contributions in the last year. Current streak ${current.len} days, longest streak ${longest.len} days.`, body, {
    title: 'Preview contributions.svg',
    tabs: [{ name: 'Preview contributions.svg', icon: ICON.svg, active: true }],
    status: { left: ['main', `${fmt(data.calendar.total)} contributions`], right: ['last 12 months'] },
  });
}

async function projectsHead(theme) {
  const k = new Card(1280, 150, theme, 12);
  const lines = [
    [['// ', 'com'], [`${C.projects.length} pinned repositories. Click a card to open it on GitHub.`, 'com']],
    [['import ', 'kw'], P('{ '), ...C.projects.flatMap((p, i) => [[ident(p.name), 'fn'], P(i < C.projects.length - 1 ? ', ' : '')]), P(' } '), ['from ', 'kw'], str('./projects')],
  ];
  const [body] = k.code(16, 102, lines, 0.3, 0.25);
  return k.svg('Projects', body, { title: 'projects/index.ts', tabs: [{ name: 'index.ts', icon: ICON.ts, active: true }] });
}

async function project(theme, p, i) {
  const k = new Card(630, 232, theme, 12);
  const c = theme;
  const desc = wrap(p.description, 46).slice(0, 2);
  const lines = [[['# ', 'prop', 700], [p.name, 'prop', 700]], ...desc.map((d) => [P(d)])];
  while (lines.length < 3) lines.push([P('')]);
  let [body, t] = k.code(8, 102, lines, 0.3 + i * 0.15, 0.15, { cursor: false });
  if (p.private) {
    const w = 'Private'.length * 13 * CW + 18;
    body += `<g class="${k.anim('pop', 0.4 + i * 0.15)}"><rect x="${630 - 18 - w}" y="${102 - 17}" width="${w}" height="22" rx="11" fill="none" stroke="${c.border}"/>` + k.text(630 - 18 - w / 2, 102 - 2, 'Private', { size: 13, fill: c.muted, anchor: 'middle' }) + '</g>';
  }
  const langColor = data.languages.find((l) => l.name === p.language)?.color || data.repos?.find((r) => r.name === p.name)?.color || c.gutter;
  const y = 102 + 3 * LH + 8, st = t;
  body += `<g class="${k.anim('print', st)}">${k.text(44, y, '4', { fill: c.gutter, size: 15, anchor: 'end' })}</g>`;
  body += `<circle cx="72" cy="${y - 6}" r="7" fill="${langColor}" class="${k.anim('pop', st)}"/>`;
  body += k.line(86, y, [[p.language, 'muted']], st, 16);
  let x = 86 + p.language.length * 16 * CW + 16;
  p.tags.forEach((tag, j) => {
    const w = tag.length * 14 * CW + 20;
    body += `<g class="${k.anim('pop', st + 0.15 + j * 0.12)}"><rect x="${x}" y="${y - 19}" width="${w}" height="26" rx="13" fill="${c.sel}"/>`
      + k.text(x + w / 2, y - 1, tag, { size: 14, fill: c.prop, anchor: 'middle' }) + '</g>';
    x += w + 8;
  });
  return k.svg(`${p.name}: ${p.description} (${p.language}; ${p.tags.join(', ')})${p.private ? ' - private repository' : ''}`, body, {
    title: `${p.name}/README.md`,
    tabs: [{ name: 'README.md', icon: ICON.md, active: true }],
  });
}

async function linkCard(theme, l, i, dark) {
  const k = new Card(300, 84, theme, 12);
  const c = theme;
  const col = brandColor(l.icon, c, dark);
  const body = `<rect x="0.5" y="0.5" width="299" height="3" rx="1.5" fill="${c.accent}"/>`
    + `<g class="${k.anim('pop', 0.4 + i * 0.15)}"><g transform="translate(26 26)">${iconFor(l.icon, 32, col)}</g>`
    + k.text(74, 51, l.label, { size: 22, weight: 700, fill: c.text }) + k.text(276, 51, '->', { size: 20, fill: c.muted, anchor: 'end' }) + '</g>';
  return k.svg(`${l.label} link`, body, { bare: true });
}

async function footer(theme) {
  const k = new Card(1280, 290, theme, 12);
  const c = theme;
  let [body, t] = k.command(28, 104, 'git push origin main', 0.3);
  const objs = 40;
  body += k.line(28, 134, [[`Enumerating objects: ${objs}, done.`, 'muted']], t);
  t += 0.25;
  body += k.line(28, 164, [['Writing objects: ', 'muted']], t);
  const bx = 28 + 'Writing objects: '.length * FS * CW, s = 13, g = 4;
  for (let i = 0; i < objs; i++) body += `<rect x="${bx + i * (s + g)}" y="${152}" width="${s}" height="${s}" rx="3" fill="${c.squares[1 + Math.min(3, Math.floor(i / 10))]}" class="${k.anim('pop', t + 0.1 + i * 0.06)}"/>`;
  t += 0.2 + objs * 0.06;
  body += k.line(bx + objs * (s + g) + 8, 164, [['100% (40/40), done.', 'muted']], t);
  t += 0.3;
  body += k.line(28, 198, [['Everything up-to-date', 'ok', 700]], t);
  t += 0.3;
  body += k.line(28, 232, [[`${C.username}@${C.host}`, 'ok', 700], [':', 'text'], ['~', 'prop', 700], ['$ ', 'text']], t);
  const cx = 28 + `${C.username}@${C.host}:~$ `.length * FS * CW;
  body += `<g class="${k.anim('print', t)}"><rect x="${cx}" y="216" width="10" height="20" fill="${c.text}" class="cursor"/></g>`;
  // panel tabs instead of file tabs
  let panel = '';
  let x = 20;
  for (const [name, active] of [['PROBLEMS', false], ['OUTPUT', false], ['TERMINAL', true]]) {
    panel += k.text(x, TITLE_H + 24, name, { size: 12, weight: 700, fill: active ? c.text : c.muted });
    if (active) panel += `<rect x="${x}" y="${TITLE_H + TABS_H - 3}" width="${name.length * 12 * CW}" height="2" fill="${c.accent}"/>`;
    x += name.length * 12 * CW + 28;
  }
  panel += k.text(1260, TITLE_H + 24, 'bash', { size: 12, fill: c.muted, anchor: 'end' });
  panel += `<line x1="0.5" y1="${TITLE_H + TABS_H - 0.5}" x2="1279.5" y2="${TITLE_H + TABS_H - 0.5}" stroke="${c.border}"/>`;
  return k.svg('git push origin main: Everything up-to-date', panel + body, {
    title: `Terminal - ${C.username}`,
    status: { left: ['main', 'synced'], right: ['Thanks for visiting!'] },
  });
}

// ---------------------------------------------------------------- render
await mkdir(cardsDir, { recursive: true });
const written = [];
async function both(name, fn) {
  for (const mode of ['light', 'dark']) {
    const dark = mode === 'dark' && C.themeMode === 'auto';
    const svg = await fn(dark ? C.theme.dark : C.theme.light, dark);
    const file = `${name}-${mode}.svg`;
    await writeFile(path.join(cardsDir, file), svg);
    written.push([file, svg]);
  }
}

await both('header', header);
await both('about', about);
await both('stack', stack);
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
