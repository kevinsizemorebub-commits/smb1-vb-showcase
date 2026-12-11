// INQUE Studio: preview, perform, tap lyrics, edit the script, repaint drawings, export.
// Everything the preview shows is drawn by core/compose.mjs, the same model the
// emulator tests hold the real C64 engine to.
import { ENGINE, FACES, SHOWS } from './assets.gen.mjs';
import { parseFace, replaceArt, pixelsToCells } from '../core/facelib.mjs';
import { joinFaces } from '../core/build.mjs';
import { buildBlob, buildPrg } from '../core/blob.mjs';
import { compose, cellsToPixels } from '../core/compose.mjs';
import { C64_RGB, C64_COLORS } from '../core/c64.mjs';
import { REG, NREG, FX } from '../core/registers.mjs';
import { compileShow, parseShow, regsAt, formatTime, parseTime, TRACK_NAMES } from '../core/showlang.mjs';
import { resolveAction, defaultRegs } from '../core/actions.mjs';
import { visemesForAudio } from '../core/lipsync.mjs';
import { TeensyROM } from '../core/trlink.mjs';
import { zip } from '../core/zip.mjs';
import { d64 } from '../core/d64.mjs';

// Keep getting a finger's events after it slides off the control. Some browsers
// refuse this for a pointer they no longer track; the control still works without it.
function capture(el, e) { try { el.setPointerCapture(e.pointerId); } catch { /* not needed */ } }


const $ = id => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  }
  for (const kid of kids) n.append(kid);
  return n;
}
const engineBytes = Uint8Array.from(atob(ENGINE), c => c.charCodeAt(0));
const inFrame = !!(window.claude && typeof window.claude.use === 'function');
const BUILT_IN_FACE = joinFaces(FACES);
const MACROS = new Set(['blink', 'nod', 'shake', 'wiggle', 'bob', 'float', 'sing', 'say']);

// ---------------------------------------------------------------- saved state
const LS_KEY = 'inque-studio-1';
const S = { shows: SHOWS.map(s => ({ ...s })), cur: 0, lyrics: '', face: null };
try {
  const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
  if (saved && Array.isArray(saved.shows) && saved.shows.length) Object.assign(S, { shows: saved.shows, cur: Math.min(saved.cur | 0, saved.shows.length - 1), lyrics: saved.lyrics || '', face: saved.face || null });
} catch { /* no storage here: carry on without it */ }
// A newer studio can carry a show this saved copy has never had (or a newer text of one that was never
// edited here): add it, in its place in the running order. Returns true if anything changed.
const hashText = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };
function mergeBuiltIns() {
  let any = false;
  SHOWS.forEach((b, i) => {
    const h = hashText(b.text);
    const mine = S.shows.find(s => s.id === b.id) || S.shows.find(s => !s.orig && s.name === b.name);
    if (!mine) {
      if (S.shows.length < 15) { const at = Math.min(i, S.shows.length); S.shows.splice(at, 0, { ...b, orig: h }); S.cur = at; any = true; }
    } else if (mine.orig && mine.orig !== h && hashText(mine.text) === mine.orig) { mine.text = b.text; mine.orig = h; any = true; }
  });
  return any;
}
S.shows.forEach(s => { const b = SHOWS.find(x => x.id === s.id); if (b && !s.orig && s.text === b.text) s.orig = hashText(b.text); });
mergeBuiltIns();
let saveTimer = 0;
function changed(what = 'show') {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch { /* fine */ }
    cloud.push(what);
  }, 600);
}

// ---------------------------------------------------------------- the project
let lib = null, compiledAll = [], compiled = null, blob = null, prg = null, buildError = '', faceError = '';
let libText = null;
const faceText = () => S.face ?? BUILT_IN_FACE;
function rebuild() {
  const text = faceText();
  if (text !== libText) {
    try { lib = parseFace(text); libText = text; faceError = ''; buildPads(); buildKeys(); fillDrawNames(); } catch (e) {
      faceError = e.message;
      if (!lib) { S.face = null; lib = parseFace(BUILT_IN_FACE); libText = BUILT_IN_FACE; buildPads(); buildKeys(); fillDrawNames(); }
    }
  }
  compiledAll = S.shows.map(s => compileShow(s.text, lib));
  compiled = compiledAll[S.cur];
  try {
    blob = buildBlob(lib, compiledAll.map(c => ({ events: c.events, loop: c.meta.loop, duration: c.duration })));
    prg = buildPrg(engineBytes, blob.bytes); buildError = '';
  } catch (e) { prg = null; buildError = e.message; }
  showErrors(); showFacts(); $('brief').value = brief();
  $('face-error').textContent = faceError;
  stripDirty = true;
}
let rebuildTimer = 0;
const rebuildSoon = () => { clearTimeout(rebuildTimer); rebuildTimer = setTimeout(rebuild, 220); };

// ---------------------------------------------------------------- clock and song
const audio = $('audio');
let hasAudio = false, audioMs = 0, peaks = null, mono = null, monoRate = 0;
const clock = { playing: false, base: 0, started: 0 };
const now = () => (hasAudio ? audio.currentTime * 1000 : clock.playing ? clock.base + performance.now() - clock.started : clock.base);
const playing = () => (hasAudio ? !audio.paused : clock.playing);
const totalMs = () => Math.max(compiled ? compiled.duration + 1500 : 0, audioMs, 10000);
function play() {
  clearManual();
  if (hasAudio) audio.play().catch(() => toast('The browser would not start the sound. Tap Play again.'));
  else { if (clock.base >= totalMs() - 50) clock.base = 0; clock.started = performance.now(); clock.playing = true; }
}
function pause() {
  if (hasAudio) audio.pause(); else { clock.base = now(); clock.playing = false; }
}
function seek(ms) {
  ms = Math.max(0, Math.min(totalMs(), ms));
  if (hasAudio) audio.currentTime = ms / 1000; else { clock.base = ms; clock.started = performance.now(); }
}
$('play').addEventListener('click', () => (playing() ? pause() : play()));
$('rewind').addEventListener('click', () => seek(0));
let recording = false;
$('rec').addEventListener('click', () => {
  recording = !recording;
  $('rec').setAttribute('aria-pressed', recording);
  $('rec').textContent = recording ? 'Recording' : 'Record';
  $('monitor-note').textContent = recording ? 'Recording your moves' : '';
});
$('song').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  pause();
  audio.src = URL.createObjectURL(file);
  hasAudio = true; audioMs = 0; peaks = null; mono = null;
  $('song-label').textContent = file.name.length > 26 ? file.name.slice(0, 24) + '…' : file.name;
  $('song-hint').textContent = 'Reading the sound…';
  audio.addEventListener('loadedmetadata', () => { audioMs = (audio.duration || 0) * 1000; stripDirty = true; }, { once: true });
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    ctx.close?.();
    // Keep a small mono copy: enough to draw the wave and to follow loudness.
    const step = Math.max(1, Math.floor(buf.sampleRate / 11025)), n = Math.floor(buf.length / step);
    mono = new Float32Array(n); monoRate = buf.sampleRate / step;
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < step; k++) s += d[i * step + k]; mono[i] += s / step / buf.numberOfChannels; }
    }
    const per = Math.floor(monoRate / 100);
    peaks = new Float32Array(Math.floor(n / per));
    for (let i = 0; i < peaks.length; i++) { let m = 0; for (let k = 0; k < per; k++) m = Math.max(m, Math.abs(mono[i * per + k])); peaks[i] = m; }
    audioMs = buf.duration * 1000;
    $('song-hint').textContent = `${formatTime(audioMs)} long. It stays on this device.`;
  } catch { $('song-hint').textContent = 'It plays, but the wave picture could not be made from this file.'; }
  stripDirty = true;
});

// ---------------------------------------------------------------- what is on screen right now
const manual = new Map();                 // register -> value set by hand (until Play or "Back to the script")
const held = new Map();                   // key -> { ops, t0, wall, line }
let overlay = null;                       // a one-off move (nod, blink...) played by hand: { events, start, base }
let shown = new Uint8Array(NREG), shownKey = '';
function clearManual() { manual.clear(); overlay = null; $('manual-hint').textContent = ''; }
$('reset-face').addEventListener('click', clearManual);

function opsFor(line) {
  const [name, ...args] = line.trim().split(/[\s,]+/);
  return resolveAction(name.toLowerCase(), args, lib);
}
function applyOps(regs, ops) {
  for (const o of ops) {
    if (o.reg === undefined) continue;
    if (o.val !== undefined) regs[o.reg] = o.val; else if (o.on !== undefined) regs[o.reg] |= o.on; else if (o.off !== undefined) regs[o.reg] &= ~o.off;
  }
}
function currentRegs(t) {
  const regs = regsAt(compiled.events, t, lib);
  for (const [r, v] of manual) regs[r] = v;
  if (overlay) {
    const dt = performance.now() - overlay.start;
    if (dt > overlay.length) overlay = null;
    else { const o = regsAt(overlay.events, dt, lib); for (let r = 0; r < NREG; r++) if (o[r] !== overlay.base[r]) regs[r] = (r === REG.FACE_X || r === REG.FACE_Y || r >= REG.MOUTH_Y && r <= REG.BROW_RY) ? (regs[r] + o[r] - overlay.base[r]) & 255 : o[r]; }
  }
  for (const h of held.values()) applyOps(regs, h.ops);
  return regs;
}

/** A tap: write it into the script when recording, otherwise just show it. */
function act(line) {
  const name = line.split(/\s+/)[0];
  if (recording) { addLine(`${formatTime(now())}  ${line}`); return; }
  if (MACROS.has(name)) {
    const c = compileShow(`0 ${line}`, lib);
    if (!c.errors.length) overlay = { events: c.events, start: performance.now(), length: c.duration + 30, base: defaultRegs(lib) };
    return;
  }
  const regs = currentRegs(now());
  let ops;
  try { ops = opsFor(line); } catch (e) { toast(e.message); return; }
  const before = Uint8Array.from(regs);
  applyOps(regs, ops);
  for (let r = 0; r < NREG; r++) if (regs[r] !== before[r] || ops.some(o => o.reg === r)) manual.set(r, regs[r]);
  $('manual-hint').textContent = 'Set by hand. Play, or this button, returns to the script.';
}
function holdStart(key, line) {
  if (held.has(key)) return;
  try { held.set(key, { ops: opsFor(line), t0: now(), wall: performance.now(), line }); } catch (e) { toast(e.message); }
}
function holdEnd(key) {
  const h = held.get(key);
  if (!h) return;
  held.delete(key);
  if (recording) {
    const dur = Math.max(70, playing() ? now() - h.t0 : performance.now() - h.wall);
    addLine(`${formatTime(h.t0)}-${formatTime(h.t0 + dur)}  ${h.line}`);
  }
}
const history = [];
function addLine(line) {
  const show = S.shows[S.cur];
  show.text = show.text.replace(/\s*$/, '\n') + line + '\n';
  history.push(line);
  $('script').value = show.text;
  changed(); rebuild();
  return line;
}
function removeLine(line) {
  const show = S.shows[S.cur], at = show.text.lastIndexOf(line + '\n');
  if (at < 0) return false;
  show.text = show.text.slice(0, at) + show.text.slice(at + line.length + 1);
  $('script').value = show.text; changed(); rebuild();
  return true;
}

// ---------------------------------------------------------------- drawing the stage
const stage = $('stage'), sctx = stage.getContext('2d');
const stageImg = sctx.createImageData(80, 50);
const rgb = i => C64_RGB[i & 15];
function paint(ctx, img, regs, extra) {
  const scr = compose(lib, regs, extra), pix = cellsToPixels(scr);
  for (let i = 0; i < pix.length; i++) { const c = rgb(pix[i]); img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]; img.data[i * 4 + 3] = 255; }
  return scr;
}
const blink = { next: performance.now() + 2500, until: 0 };
const flakes = Array.from({ length: 24 }, (_, i) => ({ x: (i * 37) % 80, y: (i * 23) % 50 }));
let snowAt = 0;
function frame() {
  const t = now(), pn = performance.now();
  // A looping show comes round at its "end" time, exactly as it does on the C64.
  if (!hasAudio && clock.playing && compiled.meta.loop && t >= Math.max(100, compiled.duration)) seek(0);
  else if (!hasAudio && clock.playing && t >= totalMs()) { clock.base = totalMs(); clock.playing = false; }
  const regs = currentRegs(t);
  if (regs[REG.FX] & FX.AUTOBLINK) { if (pn > blink.next) { blink.until = pn + 110; blink.next = pn + 2000 + Math.random() * 4000; } } else blink.until = 0;
  if ((regs[REG.FX] & FX.SNOW) && pn - snowAt > 66) {
    snowAt = pn;
    flakes.forEach((f, i) => { f.y += 1 + (i & 1 && Math.random() < 0.5 ? 1 : 0); if (f.y >= 50) { f.y = 0; f.x = Math.floor(Math.random() * 80); } else if (Math.random() < 0.12) f.x = Math.max(0, Math.min(79, f.x + (Math.random() < 0.5 ? -1 : 1))); });
  }
  const scr = paint(sctx, stageImg, regs, { blink: pn < blink.until, snow: flakes });
  const b = rgb(scr.border);
  sctx.fillStyle = `rgb(${b[0]},${b[1]},${b[2]})`; sctx.fillRect(0, 0, 96, 66);
  sctx.putImageData(stageImg, 8, 8);
  $('clock').textContent = formatTime(t);
  const isPlaying = playing();
  if ($('play').textContent !== (isPlaying ? 'Pause' : 'Play')) $('play').textContent = isPlaying ? 'Pause' : 'Play';
  const key = regs.join();
  if (key !== shownKey) { shownKey = key; shown = regs; lightPads(); link.mirror(regs); }
  drawStrips(t);
  tapper.show();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- timeline strips
const TRACK_COLOR = { expr: '#b783d6', brows: '#8d9bff', eyes: '#6fd6cf', mouth: '#e58fc0', move: '#f0b04a', props: '#9fd67a', scene: '#7fb6ff' };
let stripDirty = true, lastStripT = -1;
function fit(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1), w = Math.round(canvas.clientWidth * dpr), h = Math.round(+canvas.getAttribute('height') * dpr);
  if (canvas.width !== w || canvas.dataset.h !== String(h)) { canvas.width = w; canvas.height = h; canvas.dataset.h = h; canvas.style.height = canvas.getAttribute('height') + 'px'; }
  return { ctx: canvas.getContext('2d'), w, h, dpr };
}
const SPAN_BEFORE = 3000, SPAN_AFTER = 7000;
function drawStrips(t) {
  if (!stripDirty && Math.abs(t - lastStripT) < 8) return;
  stripDirty = false; lastStripT = t;
  // the next few seconds, one row per kind of cue
  {
    const { ctx, w, h, dpr } = fit($('detail'));
    ctx.clearRect(0, 0, w, h);
    const t0 = t - SPAN_BEFORE, span = SPAN_BEFORE + SPAN_AFTER, X = ms => (ms - t0) / span * w;
    const foot = 16 * dpr, rowH = (h - foot) / TRACK_NAMES.length;
    if (peaks) {
      ctx.fillStyle = 'rgba(157,152,189,0.28)';
      const i0 = Math.max(0, Math.floor(t0 / 10)), i1 = Math.min(peaks.length, Math.ceil((t0 + span) / 10));
      for (let i = i0; i < i1; i++) { const a = peaks[i] * (h - foot) * 0.5; ctx.fillRect(X(i * 10), (h - foot) / 2 - a, Math.max(1, w / span * 10), a * 2); }
    }
    ctx.font = `${10 * dpr}px ui-monospace, Menlo, monospace`; ctx.textBaseline = 'middle';
    TRACK_NAMES.forEach((name, r) => {
      ctx.fillStyle = 'rgba(255,255,255,0.03)'; if (r % 2) ctx.fillRect(0, r * rowH, w, rowH);
      for (const m of compiled.marks) {
        if (m.track !== name) continue;
        const a = m.t0, b = m.t1 ?? m.t0;
        if (b < t0 || a > t0 + span) continue;
        const x0 = X(a), x1 = Math.max(X(b), x0 + 3 * dpr);
        ctx.fillStyle = TRACK_COLOR[name]; ctx.globalAlpha = m.t1 === undefined ? 1 : 0.8;
        ctx.fillRect(x0, r * rowH + 2 * dpr, x1 - x0, rowH - 4 * dpr); ctx.globalAlpha = 1;
        const label = m.label.replace(/^(mouth|eyes|brows|expr|scene) /, '');
        ctx.save(); ctx.beginPath(); ctx.rect(x0, r * rowH, m.t1 === undefined ? 90 * dpr : x1 - x0, rowH); ctx.clip();
        ctx.fillStyle = m.t1 === undefined ? TRACK_COLOR[name] : '#14121f';
        ctx.fillText(label, x0 + (m.t1 === undefined ? 5 : 3) * dpr, r * rowH + rowH / 2 + dpr); ctx.restore();
      }
      ctx.fillStyle = 'rgba(157,152,189,0.75)'; ctx.fillText(name, 4 * dpr, r * rowH + rowH / 2 + dpr);
    });
    ctx.fillStyle = '#9d98bd';
    for (let s = Math.ceil(t0 / 1000); s * 1000 < t0 + span; s++) if (s >= 0) { ctx.fillRect(X(s * 1000), h - foot, dpr, 4 * dpr); ctx.fillText(formatTime(s * 1000).slice(0, -3), X(s * 1000) + 3 * dpr, h - foot / 2 + dpr); }
    ctx.fillStyle = '#e6e3f4'; ctx.fillRect(X(t) - dpr, 0, 2 * dpr, h);
  }
  // the whole show
  {
    const { ctx, w, h, dpr } = fit($('overview'));
    ctx.clearRect(0, 0, w, h);
    const total = totalMs(), X = ms => ms / total * w;
    if (peaks) { ctx.fillStyle = 'rgba(157,152,189,0.45)'; const per = Math.max(1, Math.floor(peaks.length / w)); for (let x = 0; x < w; x++) { let m = 0; const i = Math.floor(x / w * (total / 10)); for (let k = 0; k < per && i + k < peaks.length; k++) m = Math.max(m, peaks[i + k]); ctx.fillRect(x, h / 2 - m * h / 2, 1, Math.max(1, m * h)); } }
    for (const m of compiled.marks) { ctx.fillStyle = TRACK_COLOR[m.track]; ctx.globalAlpha = 0.85; const y = (TRACK_NAMES.indexOf(m.track) / TRACK_NAMES.length) * h; ctx.fillRect(X(m.t0), y, Math.max(dpr, X((m.t1 ?? m.t0)) - X(m.t0)), h / TRACK_NAMES.length); }
    ctx.globalAlpha = 1; ctx.fillStyle = '#e6e3f4'; ctx.fillRect(X(t) - dpr, 0, 2 * dpr, h);
  }
}
function scrub(canvas, toTime) {
  let grab = null;
  canvas.addEventListener('pointerdown', e => { capture(canvas, e); grab = { x: e.clientX, t: now() }; toTime(e, grab, true); });
  canvas.addEventListener('pointermove', e => { if (grab) toTime(e, grab, false); });
  const end = () => { grab = null; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
}
scrub($('overview'), e => { const r = $('overview').getBoundingClientRect(); seek((e.clientX - r.left) / r.width * totalMs()); });
scrub($('detail'), (e, grab, first) => { if (first) return; const r = $('detail').getBoundingClientRect(); seek(grab.t - (e.clientX - grab.x) / r.width * (SPAN_BEFORE + SPAN_AFTER)); });
window.addEventListener('resize', () => { stripDirty = true; });

// ---------------------------------------------------------------- pads
let padList = [], keyHints = new Map();
function thumb(regs, crop, scale = 1) {
  const full = document.createElement('canvas'); full.width = 80; full.height = 50;
  const fctx = full.getContext('2d'), img = fctx.createImageData(80, 50);
  paint(fctx, img, regs, {}); fctx.putImageData(img, 0, 0);
  const c = document.createElement('canvas'); c.width = crop.w * scale; c.height = crop.h * scale;
  const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false;
  ctx.drawImage(full, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height);
  return c;
}
function buildPads() {
  const host = $('pads'); host.textContent = ''; padList = [];
  const base = () => { const r = defaultRegs(lib); r[REG.FX] = 0; return r; };
  const withOps = line => { const r = base(); try { applyOps(r, opsFor(line)); } catch { /* shown as is */ } return r; };
  const P = lib.parts, WHOLE = { x: 0, y: 0, w: 80, h: 50 };
  const clampBox = b => { const x = Math.max(0, b.x), y = Math.max(0, b.y); return { x, y, w: Math.min(80 - x, b.w), h: Math.min(50 - y, b.h) }; };
  const mouthBox = clampBox({ x: P.mouth.x - 2, y: P.mouth.y - 1, w: P.mouth.w + 4, h: P.mouth.h + 2 });
  const eyeBox = clampBox({ x: P.eyeL.x - 2, y: P.eyeL.y - 1, w: P.eyeR.x + P.eyeR.w - P.eyeL.x + 4, h: P.eyeL.h + 2 });
  const browBox = clampBox({ x: P.browL.x - 2, y: P.browL.y - 1, w: P.browR.x + P.browR.w - P.browL.x + 4, h: P.browL.h + 2 });

  const group = (title, hint, pads) => {
    const grid = el('div', { class: 'pads' });
    for (const p of pads) {
      const b = el('button', { type: 'button', class: 'pad' + (p.canvas ? '' : ' word') });
      if (p.canvas) b.append(p.canvas);
      b.append(el('span', { text: p.label }));
      const k = keyHints.get(p.line); if (k) b.append(el('span', { class: 'key', text: k }));
      if (p.hold) {
        const id = 'pad:' + p.line;
        b.addEventListener('pointerdown', e => { e.preventDefault(); capture(b, e); b.classList.add('on'); holdStart(id, p.line); });
        const up = () => { b.classList.remove('on'); holdEnd(id); };
        b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
        b.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); holdStart(id, p.line); } });
        b.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') holdEnd(id); });
        b.addEventListener('contextmenu', e => e.preventDefault());
      } else b.addEventListener('click', () => act(typeof p.line === 'function' ? p.line() : p.line));
      if (p.on) padList.push({ b, on: p.on });
      grid.append(b);
    }
    host.append(el('div', { class: 'group' }, el('div', { class: 'group-head' }, el('h2', { text: title }), el('span', { class: 'hint', text: hint })), grid));
  };

  group('Faces', 'tap', Object.keys(lib.exprs).map(n => ({ label: n, line: `expr ${n}`, canvas: thumb(withOps(`expr ${n}`), WHOLE) })));
  group('Mouth', 'hold for as long as the sound', lib.mouth.map((e, i) => ({ label: e.name, line: `mouth ${e.name}`, hold: true, canvas: thumb(withOps(`mouth ${e.name}`), mouthBox, 2), on: r => r[REG.MOUTH] === i })));
  group('Eyes', 'tap', [
    ...lib.eye.map((e, i) => ({ label: e.name, line: `eyes ${e.name}`, canvas: thumb(withOps(`eyes ${e.name}`), eyeBox, 2), on: r => r[REG.EYE_L] === i && r[REG.EYE_R] === i })),
    { label: 'Blink', line: 'blink' }, { label: 'At her', line: 'expr ather' }, { label: 'To the front', line: 'expr front' }, { label: 'Look left', line: 'look left' }, { label: 'Look right', line: 'look right' },
    { label: 'Look up', line: 'look up' }, { label: 'Look down', line: 'look down' }, { label: 'Look ahead', line: 'look center' }]);
  group('Brows', 'tap', [
    ...lib.brow.map((e, i) => ({ label: e.name, line: `brows ${e.name}`, canvas: thumb(withOps(`brows ${e.name}`), browBox, 2), on: r => r[REG.BROW_L] === i && r[REG.BROW_R] === i })),
    { label: 'Brows up', line: 'browy -2' }, { label: 'Brows level', line: 'browy 0' }, { label: 'Brows down', line: 'browy 2' }, { label: 'Wiggle', line: 'wiggle 2' }]);
  group('Head', 'tap', [{ label: 'Nod', line: 'nod 2' }, { label: 'Shake', line: 'shake 2' }, { label: 'Bob to the beat', line: 'bob 0.5 1 for 4' }, { label: 'Lean left', line: 'face -3 0' }, { label: 'Lean right', line: 'face 3 0' }, { label: 'Centre', line: 'face 0 0' }]);
  const free = lib.prop.map((e, i) => ({ e, i })).filter(p => p.i > 0 && !p.e.flags.attach);
  group('Props', 'tap to show, tap again to hide', [
    ...free.map(({ e, i }) => ({ label: e.name, canvas: thumb((() => { const r = base(); r[REG.FX] = FX.HIDE_FACE; r[REG.PROP1] = i; r[REG.PROP1_X] = 12 - (e.img.w >> 1); r[REG.PROP1_Y] = 10 - (e.img.h >> 1); return r; })(), { x: 0, y: 0, w: 24, h: 20 }, 2),
      line: () => (shown[REG.PROP1] === i ? 'prop1 off' : `prop1 ${e.name} ${Math.max(0, 68 - (e.img.w >> 1))} ${Math.max(0, 8 - (e.img.h >> 1))}`), on: r => r[REG.PROP1] === i || r[REG.PROP2] === i || r[REG.PROP3] === i })),
    { label: 'Float a note', line: 'float 2 note 62 24 68 2' }, { label: 'Float a heart', line: 'float 2 heart 60 24 66 2' }, { label: 'Float a star', line: 'float 2 star 6 26 10 4' }]);
  group('Scenes and weather', 'tap to show, tap again for the face', [
    ...lib.scenes.map((e, i) => ({ label: e.name, canvas: thumb((() => { const r = base(); r[REG.SCENE] = i + 1; return r; })(), WHOLE), line: () => (shown[REG.SCENE] === i + 1 ? 'scene off' : `scene ${e.name}`), on: r => r[REG.SCENE] === i + 1 })),
    { label: 'Snow', line: () => `snow ${shown[REG.FX] & FX.SNOW ? 'off' : 'on'}`, on: r => !!(r[REG.FX] & FX.SNOW) },
    { label: 'Face over scene', line: () => `faceover ${shown[REG.FX] & FX.FACE_OVER_SCENE ? 'off' : 'on'}`, on: r => !!(r[REG.FX] & FX.FACE_OVER_SCENE) },
    { label: 'Blink by itself', line: () => `autoblink ${shown[REG.FX] & FX.AUTOBLINK ? 'off' : 'on'}`, on: r => !!(r[REG.FX] & FX.AUTOBLINK) }]);
  lightPads();
}
function lightPads() { for (const p of padList) p.b.classList.toggle('on', p.on(shown) || p.b.matches(':active')); }

// The computer keyboard works like the C64's: the bindings come from the face library.
let keyMap = new Map();
function buildKeys() {
  keyMap = new Map(); keyHints = new Map();
  const names = { SPACE: ' ', RETURN: 'Enter', UP: 'ArrowUp', DOWN: 'ArrowDown', LEFT: 'ArrowLeft', RIGHT: 'ArrowRight' };
  for (const k of lib.keys) {
    const lines = k.actions.map(a => a.replace('=', ' ').replace(/,/g, ' ')).filter(l => !l.startsWith('show '));
    if (!lines.length) continue;
    const key = names[k.key] ?? (k.key.length === 1 ? k.key.toLowerCase() : k.key);
    keyMap.set(key, { hold: k.hold, lines });
    if (lines.length === 1) keyHints.set(lines[0], k.key === 'SPACE' ? 'space' : k.key);
  }
  buildPads();
}
const typing = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.closest?.('.pad, .btn, [role="tab"]');
window.addEventListener('keydown', e => {
  if (typing(e) || e.repeat || e.metaKey || e.ctrlKey || e.altKey || !$('dialog').hidden) return;
  const k = keyMap.get(e.key.length === 1 ? e.key.toLowerCase() : e.key);
  if (!k) return;
  e.preventDefault();
  if (k.hold) holdStart('key:' + e.key, k.lines[0]);
  else for (const line of k.lines) {
    const m = /^(snow|autoblink|faceover|hideface) toggle$/.exec(line);
    const bit = m && { snow: FX.SNOW, autoblink: FX.AUTOBLINK, faceover: FX.FACE_OVER_SCENE, hideface: FX.HIDE_FACE }[m[1]];
    if (m) act(`${m[1]} ${shown[REG.FX] & bit ? 'off' : 'on'}`);
    else if (line === 'scene next') act(shown[REG.SCENE] >= lib.scenes.length ? 'scene off' : `scene ${lib.scenes[shown[REG.SCENE]].name}`);
    else act(line);
  }
});
window.addEventListener('keyup', e => holdEnd('key:' + e.key));

// ---------------------------------------------------------------- lyrics
const tapper = {
  idx: 0, down: null, last: '',
  lines: () => S.lyrics.split('\n').map(l => l.trim()).filter(Boolean),
  show() {
    const lines = this.lines(), key = lines[this.idx] + '|' + lines[this.idx + 1] + '|' + lines.length;
    if (key === this.last) return;
    this.last = key;
    $('tap-now').textContent = lines[this.idx] ?? (lines.length ? 'That was the last line.' : 'Type his lines above first.');
    $('tap-next').textContent = lines[this.idx + 1] ? 'Next: ' + lines[this.idx + 1] : '';
  },
};
$('lyrics').value = S.lyrics;
$('lyrics').addEventListener('input', e => { S.lyrics = e.target.value; tapper.idx = Math.min(tapper.idx, tapper.lines().length); changed('settings'); });
const tapBtn = $('tap');
function tapDown(e) {
  e.preventDefault();
  if (tapper.down) return;
  if (!tapper.lines()[tapper.idx]) return;
  if (!playing()) { toast('Press Play first, then hold this for each line he sings.'); return; }
  tapper.down = { t0: now() }; tapBtn.classList.add('down');
}
function tapUp() {
  const d = tapper.down; tapper.down = null; tapBtn.classList.remove('down');
  if (!d) return;
  const t1 = now();
  if (t1 - d.t0 < 120) { toast('Hold it for as long as he sings the line.'); return; }
  addLine(`${formatTime(d.t0)}-${formatTime(t1)}  sing ${tapper.lines()[tapper.idx]}`);
  tapper.idx++;
}
tapBtn.addEventListener('pointerdown', e => { capture(tapBtn, e); tapDown(e); });
tapBtn.addEventListener('pointerup', tapUp); tapBtn.addEventListener('pointercancel', tapUp);
tapBtn.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) tapDown(e); });
tapBtn.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') tapUp(); });
tapBtn.addEventListener('contextmenu', e => e.preventDefault());
$('tap-undo').addEventListener('click', () => {
  for (let i = history.length - 1; i >= 0; i--) if (/\ssing /.test(history[i])) { if (removeLine(history[i])) tapper.idx = Math.max(0, tapper.idx - 1); history.splice(i, 1); return; }
  toast('Nothing to undo.');
});
$('tap-skip').addEventListener('click', () => { tapper.idx = Math.min(tapper.lines().length, tapper.idx + 1); });
$('tap-restart').addEventListener('click', () => { tapper.idx = 0; });
$('auto-go').addEventListener('click', () => {
  const a = parseTime($('auto-from').value.trim()), b = parseTime($('auto-to').value.trim()), note = $('auto-note');
  if (!mono) { note.textContent = 'Choose the song file first.'; return; }
  if (a === null || b === null || b <= a) { note.textContent = 'Give a start and an end time, such as 0:12.0 and 0:20.0.'; return; }
  const v = visemesForAudio(mono, monoRate, a / 1000, b / 1000).filter(x => x.mouth === null || lib.ids.mouth[x.mouth] !== undefined);
  let n = 0;
  const show = S.shows[S.cur];
  let add = `# mouths from the sound, ${formatTime(a)} to ${formatTime(b)}\n`;
  for (let i = 0; i + 1 < v.length; i++) if (v[i].mouth) { add += `${formatTime(v[i].t)}-${formatTime(v[i + 1].t)}  mouth ${v[i].mouth}\n`; n++; }
  if (!n) { note.textContent = 'That stretch is too quiet to follow.'; return; }
  show.text = show.text.replace(/\s*$/, '\n') + add;
  $('script').value = show.text; changed(); rebuild();
  note.textContent = `Added ${n} mouth shapes. They are at the end of the script.`;
});

// ---------------------------------------------------------------- script
function showErrors() {
  const list = $('errors'); list.textContent = '';
  if (!compiled.errors.length) { list.append(el('li', { class: 'ok', text: `No problems. ${formatTime(compiled.duration)} long, ${compiled.events.length} changes.` })); return; }
  for (const e of compiled.errors.slice(0, 30))
    list.append(el('li', {}, el('button', { type: 'button', text: `Line ${e.line}: ${e.message}`, onclick: () => {
      const ta = $('script'), lines = ta.value.split('\n'); let pos = 0;
      for (let i = 0; i < e.line - 1; i++) pos += lines[i].length + 1;
      ta.focus(); ta.setSelectionRange(pos, pos + (lines[e.line - 1] || '').length);
      ta.scrollTop = Math.max(0, (e.line - 4) * 19.5);
    } })));
}
$('script').addEventListener('input', e => { S.shows[S.cur].text = e.target.value; changed(); rebuildSoon(); });
$('sort').addEventListener('click', () => {
  const { lines } = parseShow(S.shows[S.cur].text);
  const head = [], blocks = []; let pending = [], seen = false;
  for (const l of lines) {
    if (l.kind === 'cmd') { seen = true; blocks.push({ t: l.t0, lines: [...pending, l.rel ? l.raw.replace(/^\s*\+\S+/, formatTime(l.t0)) : l.raw] }); pending = []; }
    else if (!seen && l.kind !== 'error') head.push(l.raw); else pending.push(l.raw);
  }
  blocks.sort((p, q) => p.t - q.t);
  S.shows[S.cur].text = [...head, ...blocks.flatMap(b => b.lines), ...pending].join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s*$/, '\n');
  $('script').value = S.shows[S.cur].text; changed(); rebuild();
});
async function copyText(text, from) {
  try { await navigator.clipboard.writeText(text); toast('Copied.'); } catch { from.focus(); from.select(); toast('Select all and copy from the box.'); }
}
$('copy-script').addEventListener('click', () => copyText(S.shows[S.cur].text, $('script')));
$('open-script').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  S.shows[S.cur].text = (await f.text()).replace(/\r/g, ''); $('script').value = S.shows[S.cur].text; changed(); rebuild(); e.target.value = '';
});
$('ref').textContent = `TIME, then WHAT HAPPENS. One per line. Lines starting with # are notes.

  0:12.50            mouth ah              at one moment (minutes:seconds, or plain seconds)
  0:12.5-0:14.0      mouth oh              for a stretch; afterwards it goes back
  0:20               eyes closed for 0.3   the same, written with "for"
  +0.5               expr joy              half a second after the line above

SINGING AND TALKING (the mouth shapes are worked out from the words)
  0:30.0-0:33.5      sing Have your-self a mer-ry lit-tle Christ-mas
  1:02-1:04          say Hello everybody!
  hyphen = split syllables     ~ = hold the note     / = short rest
  0:16.24            lips ah:0.2 ee:0.15 -:0.1 oh:0.4     exact mouth shapes, each with its length
                     in seconds (- is closed). With a time range instead, they stretch to fit it.

FACE        expr <name>      mouth <name>     eyes <name>     brows <name>
            eyel / eyer / browl / browr <name>      for one side only
LOOKING     look left|right|up|down|center    look <x> <y>
            expr ather = look at Barbara      expr front = back to the audience
MOVES       blink     nod 2     shake 2     wiggle 2     bob <seconds per beat> <depth>
            face <x> <y> (whole face)   jaw <y>   browy <y>
PROPS       prop1 <name> <x> <y>    prop1 off    (also prop2, prop3; x 0-79, y 0-49)
            float 1 note 62 24 68 2      drifts from x,y to x,y over the stretch
SCENES      scene <name>    scene off    faceover on|off (face on top of a scene)
            snow on|off     autoblink on|off
SETTINGS    title <name>    loop on    offset 0.15 (shift everything later, in seconds)
            end             at the time the show should finish`;

// shows
function fillShows() {
  const sel = $('show-select'); sel.textContent = '';
  S.shows.forEach((s, i) => sel.append(el('option', { value: i, text: `${i + 1}. ${s.name.replace(/\.show$/, '')}` })));
  sel.value = S.cur; $('script').value = S.shows[S.cur].text;
}
$('show-select').addEventListener('change', e => { S.cur = +e.target.value; $('script').value = S.shows[S.cur].text; seek(0); changed('settings'); rebuild(); });
function ask(label, value = '') {
  return new Promise(resolve => {
    $('dialog-label').textContent = label; $('dialog-input').value = value; $('dialog').hidden = false; $('dialog-input').focus(); $('dialog-input').select();
    const done = v => { $('dialog').hidden = true; $('dialog-form').onsubmit = null; $('dialog-cancel').onclick = null; resolve(v); };
    $('dialog-form').onsubmit = e => { e.preventDefault(); done($('dialog-input').value.trim() || null); };
    $('dialog-cancel').onclick = () => done(null);
  });
}
$('show-new').addEventListener('click', async () => {
  if (S.shows.length >= 15) { toast('The C64 program holds 15 shows at most.'); return; }
  const name = await ask('Name of the new show'); if (!name) return;
  S.shows.push({ id: 's' + Date.now().toString(36), name, text: `title ${name}\n\n0:00.0  expr happy\n0:00.0  autoblink on\n` });
  S.cur = S.shows.length - 1; fillShows(); seek(0); changed(); rebuild();
});
$('show-rename').addEventListener('click', async () => {
  const name = await ask('Name of this show', S.shows[S.cur].name.replace(/\.show$/, '')); if (!name) return;
  S.shows[S.cur].name = name; fillShows(); changed(); rebuild();
});

// ---------------------------------------------------------------- drawings
const ed = { entry: null, grid: [], cols: 0, rows: 0, cell: 16, ink: 'c', colors: null };
const INK = [['.', 'empty'], ['c', 'A'], ['p', 'B'], ['k', 'black'], ['w', 'white'], ['r', 'red'], ['t', 'cyan'], ['v', 'purple'], ['g', 'green'], ['b', 'blue'], ['y', 'yellow']];
const inkColor = ch => { const c = ed.colors || lib.colors; return rgb(ch === '.' ? c.bg : ch === 'c' ? c.a : ch === 'p' ? c.b : 'kwrtvgby'.indexOf(ch)); };
function entriesOf(kind) { return kind === 'scene' ? lib.scenes : kind === 'prop' ? lib.prop.slice(1) : lib[kind]; }
function fillDrawNames() {
  const sel = $('draw-name'); if (!sel) return;
  const keep = sel.value; sel.textContent = '';
  for (const e of entriesOf($('draw-kind').value)) sel.append(el('option', { value: e.name, text: e.name }));
  if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
  loadDrawing();
}
function loadDrawing() {
  const kind = $('draw-kind').value, e = entriesOf(kind).find(x => x.name === $('draw-name').value);
  ed.entry = e; if (!e) return;
  const box = kind === 'scene' ? { w: 80, h: 50 } : kind === 'prop' ? { w: Math.max(e.img.w + 4 * e.scale, 12 * e.scale), h: Math.max(e.img.h + 4 * e.scale, 12 * e.scale) } : lib.parts[{ eye: 'eyeL', brow: 'browL', mouth: 'mouth' }[kind]];
  ed.cols = Math.floor(box.w / e.scale); ed.rows = Math.floor(box.h / e.scale);
  ed.grid = Array.from({ length: ed.rows }, (_, y) => Array.from({ length: ed.cols }, (_, x) => { const ch = (e.rows[y] || '')[x] || '.'; return ch === ' ' || ch === '0' ? '.' : ch === '1' ? 'c' : ch === '2' ? 'p' : ch.toLowerCase(); }));
  ed.colors = kind === 'scene' ? e.colors : null;
  $('draw-note').textContent = kind === 'eye' || kind === 'brow' ? 'Drawn for the left side; the right side is its mirror image.' : kind === 'scene' ? 'A scene fills the whole 80 × 50 screen.' : kind === 'prop' ? 'A prop can be placed anywhere on screen.' : 'The mouth sits in the lower middle of the face.';
  buildPalette(); drawEditor();
}
function buildPalette() {
  const host = $('palette'); host.textContent = '';
  for (const [ch, name] of INK) {
    const c = inkColor(ch);
    host.append(el('button', { type: 'button', class: 'swatch', role: 'radio', 'aria-checked': ch === ed.ink, 'aria-label': name, style: `background: rgb(${c[0]},${c[1]},${c[2]})`, text: ch === '.' ? '×' : ch === 'c' || ch === 'p' ? name : '',
      onclick: () => { ed.ink = ch; buildPalette(); } }));
  }
}
function drawEditor() {
  const c = $('editor'), wrap = c.parentElement;
  ed.cell = Math.max(5, Math.min(30, Math.floor((wrap.clientWidth || 320) / ed.cols)));
  c.width = ed.cols * ed.cell; c.height = ed.rows * ed.cell; c.style.width = c.width + 'px'; c.style.height = c.height + 'px';
  const ctx = c.getContext('2d');
  for (let y = 0; y < ed.rows; y++) for (let x = 0; x < ed.cols; x++) { const k = inkColor(ed.grid[y][x]); ctx.fillStyle = `rgb(${k[0]},${k[1]},${k[2]})`; ctx.fillRect(x * ed.cell, y * ed.cell, ed.cell, ed.cell); }
  if (ed.cell >= 8) { ctx.fillStyle = 'rgba(255,255,255,0.09)'; for (let x = 1; x < ed.cols; x++) ctx.fillRect(x * ed.cell, 0, 1, c.height); for (let y = 1; y < ed.rows; y++) ctx.fillRect(0, y * ed.cell, c.width, 1); }
}
{
  const c = $('editor'); let painting = false;
  const put = e => { const r = c.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / ed.cell), y = Math.floor((e.clientY - r.top) / ed.cell); if (x >= 0 && y >= 0 && x < ed.cols && y < ed.rows && ed.grid[y][x] !== ed.ink) { ed.grid[y][x] = ed.ink; drawEditor(); } };
  c.addEventListener('pointerdown', e => { painting = true; capture(c, e); put(e); });
  c.addEventListener('pointermove', e => { if (painting) put(e); });
  const stop = () => { painting = false; }; c.addEventListener('pointerup', stop); c.addEventListener('pointercancel', stop);
}
$('draw-kind').addEventListener('change', fillDrawNames);
$('draw-name').addEventListener('change', loadDrawing);
const gridRows = () => { const rows = ed.grid.map(r => r.join('').replace(/\.+$/, '')); while (rows.length > 1 && rows[rows.length - 1] === '') rows.pop(); return rows.map(r => r || '.'); };
function useFace(text, note) {
  try { parseFace(text); } catch (e) { toast(e.message); return false; }
  S.face = text === BUILT_IN_FACE ? null : text; $('face-text').value = text; changed('face'); rebuild();
  if (note) toast(note);
  return true;
}
function clashNote(kind, name) {
  const e = entriesOf(kind).find(x => x.name === name); if (!e) return '';
  const n = pixelsToCells(e.img).clashes;
  return n ? ` ${n} block${n > 1 ? 's hold' : ' holds'} two special colours; the C64 shows one per 2 × 2 block.` : '';
}
$('draw-save').addEventListener('click', () => {
  if (!ed.entry) return;
  const kind = $('draw-kind').value, name = ed.entry.name;
  if (useFace(replaceArt(faceText(), ed.entry, gridRows()))) { $('draw-name').value = name; loadDrawing(); toast('Kept.' + clashNote(kind, name)); if (kind !== 'scene' && kind !== 'prop') act(`${kind === 'eye' ? 'eyes' : kind === 'brow' ? 'brows' : 'mouth'} ${name}`); }
});
$('draw-saveas').addEventListener('click', () => {
  const name = $('draw-newname').value.trim().toLowerCase(), kind = $('draw-kind').value;
  if (!/^[a-z][a-z0-9_]*$/.test(name)) { toast('A name needs letters or digits and must start with a letter.'); return; }
  if (!ed.entry) return;
  const text = faceText(), head = text.split('\n')[ed.entry.lineNo - 1].trim().split(/\s+/);
  head[kind === 'scene' || kind === 'prop' ? 1 : 2] = name;
  if (useFace(text.replace(/\s*$/, '\n\n') + head.join(' ') + '\n' + gridRows().join('\n') + '\n', `Added ${name}.`)) { $('draw-name').value = name; $('draw-newname').value = ''; loadDrawing(); }
});
$('face-apply').addEventListener('click', () => { if (useFace($('face-text').value.replace(/\r/g, ''), 'Library updated.')) $('face-error').textContent = ''; });
$('face-reset').addEventListener('click', () => useFace(BUILT_IN_FACE, 'Back to the built-in library.'));

// ---------------------------------------------------------------- AI
function brief(request = '') {
  const names = list => list.map(e => e.name).join(', ');
  return `You are animating INQUE, a pixel-art robot face shown on a real Commodore 64. He is an animatronic singer.
Write a show script: plain text, one line per cue, a time first and then what happens.

FORMAT
  0:12.50          mouth ah                    one moment (minutes:seconds.hundredths)
  0:12.5-0:14.0    eyes closed                 a stretch of time; afterwards it returns to what it was
  0:30.0-0:33.5    sing Have your-self a mer-ry lit-tle Christ-mas
                   ("sing" picks mouth shapes from the words and spreads them over the stretch.
                    hyphen = syllable break, ~ = hold the note, / = short rest. Use one line per sung phrase.)
  0:16.24          lips ah:0.2 ee:0.15 -:0.1 oh:0.4
                   (exact mouth shapes one after another, each with its length in seconds; - is closed.
                    Existing "lips" lines were timed from the recording: keep them unless asked to change them.)
  # a note         lines starting with # are ignored
Commands: expr, mouth, eyes, eyel, eyer, brows, browl, browr, look left|right|up|down|center, blink,
nod <n>, shake <n>, wiggle <n>, bob <seconds per beat> <depth>, face <x> <y>, browy <y>,
prop1|prop2|prop3 <name> <x> <y> (or off), float <1-3> <prop> <x1> <y1> <x2> <y2>, scene <name>|off,
faceover on|off, snow on|off, autoblink on|off, end. The screen is 80 wide and 50 high.

WHAT EXISTS
  expressions: ${Object.keys(lib.exprs).join(', ')}
  mouths: ${names(lib.mouth)}
  eyes: ${names(lib.eye)}
  brows: ${names(lib.brow)}
  props: ${names(lib.prop.slice(1))}
  scenes: ${names(lib.scenes)}

STAGING
  INQUE stands to the left of Barbara. "expr ather" makes him look at her (to the right);
  "expr front" returns his eyes to the audience. Neither changes his mouth, so both work mid-line.
  Keep his face alive between sung lines: glances, brow moves, a nod on the beat, an occasional smile.
  Use scenes and props sparingly, between his lines, never while he is singing unless it is a frame
  scene (lights, holly, candy) with "faceover on".

HIS LINES (lyrics, if given)
${S.lyrics.trim() || '(none typed yet)'}

THE SCRIPT SO FAR
${S.shows[S.cur].text.trim()}

${request ? 'REQUEST\n' + request + '\n\n' : ''}Answer with script lines only, no explanation. Keep existing lines unless asked to change them.`;
}
$('brief-copy').addEventListener('click', () => copyText(brief(), $('brief')));
if (inFrame) window.claude.use('sample').then(sample => {
  if (!sample) return;
  $('ask-box').hidden = false;
  let busy = false;
  $('ask-go').addEventListener('click', async () => {
    const want = $('ask').value.trim();
    if (!want || busy) return;
    busy = true; $('ask-note').textContent = 'Thinking…'; $('ask-out').hidden = false; $('ask-out').value = '';
    try {
      const r = await sample(brief(want), { onText: ({ text }) => { $('ask-out').value = text; }, cache: false });
      $('ask-out').value = r.text.replace(/^```\w*\n?|```\s*$/g, '');
      const check = compileShow($('ask-out').value, lib);
      $('ask-note').textContent = check.errors.length ? `${check.errors.length} line(s) need fixing after you add them (the Script tab lists them).` : 'Looks valid.';
      $('ask-actions').hidden = false;
    } catch (e) { $('ask-note').textContent = e && e.code === 'rate_limited' ? 'Too many requests just now. Try again in a minute.' : 'Claude could not answer here. Use the brief below instead.'; }
    busy = false;
  });
  $('ask-add').addEventListener('click', () => { const s = S.shows[S.cur]; s.text = s.text.replace(/\s*$/, '\n\n') + $('ask-out').value.trim() + '\n'; $('script').value = s.text; changed(); rebuild(); toast('Added to the script.'); });
  $('ask-replace').addEventListener('click', () => { S.shows[S.cur].text = $('ask-out').value.trim() + '\n'; $('script').value = S.shows[S.cur].text; changed(); rebuild(); toast('Script replaced.'); });
}).catch(() => {});

// ---------------------------------------------------------------- C64
function showFacts() {
  const f = $('facts'); f.textContent = '';
  const row = (k, v) => f.append(el('dt', { text: k }), el('dd', { text: v }));
  if (prg) { row('Program', `${prg.length.toLocaleString()} bytes`); row('Room left', `${blob.free.toLocaleString()} bytes`); } else row('Problem', buildError);
  compiledAll.forEach((c, i) => row(`Show ${i + 1}${['', ' (F1)', ' (F3)', ' (F5)'][i + 1] || ''}`, `${S.shows[i].name.replace(/\.show$/, '')}, ${formatTime(c.duration)}${c.meta.loop ? ', loops' : ''}${c.errors.length ? `, ${c.errors.length} line(s) with problems` : ''}`));
  $('dl-zip').disabled = $('dl-prg').disabled = $('dl-d64').disabled = !prg;
}
$('c64-keys').append(
  el('li', { text: 'F1, F3 and F5 start shows 1, 2 and 3. F7 stops. A switch or relay across the fire line of control port 1 also starts show 1, so your show controller can cue him.' }),
  el('li', { text: 'A S D F G H J K L are mouth shapes while held. Space blinks. 1 to 0 are expressions. P looks at Barbara, Return looks to the front.' }),
  el('li', { text: 'M steps through the scenes, comma returns to the face. N is snow, Y puts the Santa hat on, U takes it off.' }),
  el('li', { text: 'From a TeensyROM: copy inque.prg to its SD card and start it from the menu. From a Pi1541: put inque.d64 on its card, then LOAD"INQUE",8 and RUN.' }));
function files() {
  const out = [{ name: 'inque.prg', data: prg }, { name: 'inque.d64', data: d64('INQUE', prg) }];
  S.shows.forEach((s, i) => out.push({ name: `shows/${i + 1}-${s.name.replace(/\.show$/, '').replace(/[^\w-]+/g, '-')}.show.txt`, data: s.text }));
  if (S.face) out.push({ name: 'face/library.face.txt', data: S.face });
  out.push({ name: 'READ-ME.txt', data: 'INQUE for the Commodore 64\n\ninque.prg   the program. TeensyROM: copy it to the SD card and start it from the menu.\ninque.d64   the same program on a disk image. Pi1541: put it on the card, then LOAD"INQUE",8 and RUN.\nshows/      the show scripts this program was made from.\n\nKeys: F1 F3 F5 start shows 1 2 3, F7 stops. A S D F G H J K L mouths, SPACE blink, 1-0 expressions.\n' });
  return out;
}
function saveLocal(name, data) {
  const a = el('a', { href: URL.createObjectURL(new Blob([data])), download: name }); document.body.append(a); a.click(); a.remove();
}
if (!inFrame) {
  $('dl-prg').hidden = $('dl-d64').hidden = $('save-script').hidden = false;
  $('dl-prg').addEventListener('click', () => saveLocal('inque.prg', prg));
  $('dl-d64').addEventListener('click', () => saveLocal('inque.d64', d64('INQUE', prg)));
  $('save-script').addEventListener('click', () => saveLocal(S.shows[S.cur].name.replace(/\.show$/, '') + '.show', S.shows[S.cur].text));
} else {
  $('dl-note').textContent = 'Checking whether this view can save files…';
  window.claude.use('downloads').then(dl => {
    if (!dl) { $('dl-note').textContent = 'This view cannot save files. Open the studio on a computer, or ask Claude for the program file.'; return; }
    $('dl-note').textContent = 'The zip holds inque.prg, a disk image for the Pi1541 and your show scripts.';
    const save = async (filename, data) => { try { await dl.save({ filename, data }); } catch (e) { if (e && e.code !== 'declined') toast(e.code === 'host_unavailable' ? 'This app cannot save files. Open the studio in a browser.' : 'The file could not be saved here.'); } };
    $('dl-zip').hidden = $('save-script').hidden = false;
    $('dl-zip').addEventListener('click', () => save('inque-c64.zip', zip(files())));
    $('save-script').addEventListener('click', () => save(S.shows[S.cur].name.replace(/\.show$/, '').replace(/[^\w-]+/g, '-') + '-show.txt', S.shows[S.cur].text));
  }).catch(() => { $('dl-note').textContent = 'This view cannot save files.'; });
}

// A TeensyROM on a USB cable (Chrome or Edge on a computer, outside the Claude app)
const link = {
  tr: null, live: false, sending: false, last: '',
  mirror(regs) {
    if (!this.tr || !this.live || this.sending) return;
    const key = regs.join(); if (key === this.last) return;
    this.sending = true; this.last = key;
    this.tr.setRegs(regs).catch(e => { this.live = false; $('tr-live').setAttribute('aria-pressed', 'false'); $('tr-status').textContent = e.message; }).finally(() => { this.sending = false; });
  },
};
if (!inFrame && 'serial' in navigator) {
  $('serial-note').textContent = 'With the TeensyROM+ on a USB cable, this page can send the program and move the real face as you perform. Needs TeensyROM firmware 0.8 or newer.';
  $('tr-connect').hidden = false;
  $('tr-connect').addEventListener('click', async () => {
    try {
      const port = await navigator.serial.requestPort(); await port.open({ baudRate: 2000000 });
      const reader = port.readable.getReader(), writer = port.writable.getWriter();
      let chunks = [], size = 0, wake = null;
      (async () => { for (;;) { const { value, done } = await reader.read(); if (done) break; chunks.push(value); size += value.length; wake?.(); } })().catch(() => {});
      link.tr = new TeensyROM({
        write: b => writer.write(b),
        async read(n, timeout) {
          const end = performance.now() + timeout;
          while (size < n && performance.now() < end) await new Promise(r => { const t = setTimeout(r, Math.max(1, end - performance.now())); wake = () => { clearTimeout(t); r(); }; });
          wake = null;
          const out = new Uint8Array(Math.min(n, size)); let o = 0;
          while (o < out.length) { const c = chunks[0], k = Math.min(c.length, out.length - o); out.set(c.subarray(0, k), o); o += k; if (k === c.length) chunks.shift(); else chunks[0] = c.subarray(k); }
          size -= out.length; return out;
        },
        async flush() { await new Promise(r => setTimeout(r, 30)); chunks = []; size = 0; },
      });
      const v = await link.tr.version();
      $('tr-status').textContent = v.split('\n')[0] + ((await link.tr.faceRunning()) ? '. INQUE is running.' : '. Send the program to start INQUE.');
      $('tr-send').hidden = $('tr-live').hidden = false;
    } catch (e) { $('tr-status').textContent = e.name === 'NotFoundError' ? 'No port chosen.' : `Could not connect: ${e.message}`; }
  });
  $('tr-send').addEventListener('click', async () => {
    if (!prg) return;
    $('tr-status').textContent = 'Sending…';
    try { await link.tr.install(prg); $('tr-status').textContent = 'INQUE is running on the C64.'; } catch (e) { $('tr-status').textContent = e.message; }
  });
  $('tr-live').addEventListener('click', () => { link.live = !link.live; link.last = ''; $('tr-live').setAttribute('aria-pressed', link.live); });
} else {
  $('serial-note').textContent = inFrame
    ? 'To send the program over USB and move the real face live, open the copy of this studio in the project folder (dist/inque-studio.html) with Chrome or Edge on a computer. Inside the Claude app a page cannot reach USB devices.'
    : 'This browser cannot reach USB serial devices. Chrome and Edge on a computer can.';
}

// ---------------------------------------------------------------- shared copy (Claude reads and writes it too)
const cloud = {
  db: null, ready: false, sent: new Map(), busy: false, again: false,
  async start() {
    if (!inFrame) return;
    const chip = $('save-chip');
    try { this.db = await window.claude.use('db'); } catch { this.db = null; }
    if (!this.db) return;
    const timer = setTimeout(() => { if (!this.ready) { chip.textContent = 'Saved on this device (cloud not reached)'; chip.classList.add('warn'); } }, 10000);
    this.db.collection('shows').onSnapshot(snap => {
      if (snap.metadata.fromCache) return;
      clearTimeout(timer); chip.classList.remove('warn');
      const remote = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(d => typeof d.text === 'string').sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      if (!this.ready) {
        this.ready = true;
        if (remote.length) { this.take(remote); if (mergeBuiltIns()) { fillShows(); rebuild(); } }
        this.push('show');                                                  // store what is new here (everything, on a first visit)
      } else if (!this.busy && remote.length && remote.some(r => this.sent.get(r.id) !== r.text + '\n' + r.name + '\n' + (r.order ?? 0))) this.take(remote, true);
      chip.textContent = 'Saved to your Claude account';
    }, () => { clearTimeout(timer); chip.textContent = 'Saved on this device'; this.db = null; });
    this.db.doc('studio/settings').get().then(s => { if (s.exists) { const d = s.data(); if (typeof d.lyrics === 'string' && !S.lyrics) { S.lyrics = d.lyrics; $('lyrics').value = d.lyrics; } if (typeof d.face === 'string' && d.face && !S.face) useFace(d.face); } }).catch(() => {});
  },
  take(remote, live) {
    const focused = document.activeElement === $('script');
    S.shows = remote.map(r => ({ id: r.id, name: r.name || r.id, text: r.text, ...(r.orig ? { orig: r.orig } : {}) }));
    for (const r of remote) this.sent.set(r.id, r.text + '\n' + (r.name || r.id) + '\n' + (r.order ?? 0));
    S.cur = Math.min(S.cur, S.shows.length - 1);
    fillShows(); rebuild();
    if (live && !focused) toast('The show was updated from your Claude account.');
  },
  async push(what) {
    if (!this.db || !this.ready) return;
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      if (what === 'settings' || what === 'face') await this.db.doc('studio/settings').set({ lyrics: S.lyrics, face: S.face || '', cur: S.cur });
      for (const [i, s] of S.shows.entries()) {
        s.id ||= 's' + (i + 1);
        const key = s.text + '\n' + s.name + '\n' + i;
        if (this.sent.get(s.id) === key) continue;
        this.sent.set(s.id, key);
        await this.db.doc('shows/' + s.id).set({ name: s.name, text: s.text, order: i, ...(s.orig ? { orig: s.orig } : {}) });
      }
    } catch { $('save-chip').textContent = 'Saved on this device'; }
    this.busy = false;
    if (this.again) { this.again = false; this.push(what); }
  },
};

// ---------------------------------------------------------------- tabs, toast, start
for (const tab of document.querySelectorAll('[role="tab"]')) tab.addEventListener('click', () => {
  for (const t of document.querySelectorAll('[role="tab"]')) { const on = t === tab; t.setAttribute('aria-selected', on); $('tab-' + t.dataset.tab).hidden = !on; }
  if (tab.dataset.tab === 'draw') drawEditor();
});
let toastTimer = 0;
function toast(text) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200); }

S.shows.forEach((s, i) => { s.id ||= 's' + (i + 1); });
$('save-chip').textContent = inFrame ? 'Saved on this device' : 'Saved in this browser';
fillShows();
rebuild();
$('face-text').value = faceText();
requestAnimationFrame(frame);
cloud.start();
