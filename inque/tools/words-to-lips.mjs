#!/usr/bin/env node
// Timed words -> "lips" lines for a show script.
//
// Any transcriber that gives a start and an end time for each word will do
// (ElevenLabs Scribe, Whisper with word timestamps, ...). Run it on the vocals
// alone if you can split them from the music: the timings come out tighter.
//
//   node tools/words-to-lips.mjs words.json                 print lips lines, one per sung phrase
//   node tools/words-to-lips.mjs words.json --from 23.9 --to 39     only that stretch
//   node tools/words-to-lips.mjs words.json --lead 0.08     open the mouth this long before each word (default 0.08)
//
// words.json may be  [{ text, start, end }, ...]   or  { words: [...] }
//              or    { segments: [{ words: [[start, end, "word"], ...] }] }
//
// The output has no words in it, only mouth shapes and lengths:
//   0:08.88  lips ee:0.18 -:0.14 eh:0.31 ee:0.13 ...
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { syllables } from '../core/lipsync.mjs';
import { formatTime } from '../core/showlang.mjs';

const onsetShape = c => (/[mbp]/.test(c) ? 'mm' : /[fv]/.test(c) ? 'fv' : /^(l|th)/.test(c) ? 'l' : /[wq]/.test(c) ? 'oo' : null);

/** Whatever the transcriber wrote -> [{ text, t0, t1 }] in seconds, in time order. */
export function readWords(data) {
  const out = [];
  const one = w => {
    if (Array.isArray(w)) out.push({ t0: +w[0], t1: +w[1], text: String(w[2]) });
    else if (w && (w.type === undefined || w.type === 'word')) out.push({ t0: +(w.t0 ?? w.start), t1: +(w.t1 ?? w.end), text: String(w.text ?? w.word ?? '') });
  };
  if (Array.isArray(data)) data.forEach(one);
  else if (Array.isArray(data.words)) data.words.forEach(one);
  else if (Array.isArray(data.segments)) for (const s of data.segments) (s.words || []).forEach(one);
  return out.filter(w => w.text.trim() && Number.isFinite(w.t0) && Number.isFinite(w.t1)).sort((a, b) => a.t0 - b.t0);
}

/** Words -> phrases: a new one after . ? ! or a pause longer than gap seconds. */
export function phrasesOf(words, gap = 0.45) {
  const out = [];
  let cur = [];
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    if (!next || /[.?!]$/.test(w.text.trim()) || next.t0 - w.t1 > gap) { out.push(cur); cur = []; }
  });
  return out;
}

/**
 * One phrase of timed words -> [{ t, mouth }] (t in ms; mouth null = closed), ending with a closed entry.
 * opts.lead: seconds the mouth opens ahead of each word.  opts.has(name): is that shape in the library?
 */
export function shapesForWords(words, opts = {}) {
  const lead = Math.round((opts.lead ?? 0.08) * 1000);
  const has = opts.has || (() => true);
  const pick = (...names) => names.find(n => n === null || has(n)) ?? null;
  const ws = words.map(w => ({ text: w.text, t0: Math.round(w.t0 * 1000) - lead, t1: Math.round(w.t1 * 1000) }));
  ws.forEach((w, i) => {
    if (i && w.t0 < ws[i - 1].t0 + 40) w.t0 = ws[i - 1].t0 + 40;           // words squeezed on top of each other
    if (w.t1 < w.t0 + 60) w.t1 = w.t0 + 60;
    if (i && ws[i - 1].t1 > w.t0) ws[i - 1].t1 = w.t0;
  });
  const out = [];
  const add = (t, mouth) => {
    t = Math.round(t);
    const last = out[out.length - 1];
    if (last && last.t >= t) { last.mouth = mouth; return; }
    if (!last || last.mouth !== mouth) out.push({ t, mouth });
  };
  ws.forEach((w, wi) => {
    const next = ws[wi + 1];
    const syls = syllables(w.text.replace(/[^A-Za-z'-]/g, ''));
    if (!syls.length) return;
    // a short pause before the next word is still the same breath: hold the note through it
    const joined = !!next && next.t0 - w.t1 < 100;
    const end = joined ? next.t0 : w.t1;
    const dur = end - w.t0, n = syls.length;
    // even syllables, unless the word is long enough that its last syllable must be a held note
    const each = dur / n > 600 ? 350 : dur / n;
    let t = w.t0;
    syls.forEach((syl, si) => {
      const len = si === n - 1 ? end - t : each;
      let start = t, stop = t + len;
      const first = onsetShape(syl.onset);
      if (first && len >= 120) { add(start, pick(first, 'mm', 'rest')); start += Math.min(70, len * 0.25); }
      if (/[mbp]/.test(syl.coda) && len >= 220) stop -= Math.min(70, len * 0.2);
      const shape = s => (s === 'ah' && len >= 600 ? pick('big', 'ah') : pick(s, 'ah'));
      const a = shape(syl.shapes[0]);
      const before = out[out.length - 1];
      if (before && before.mouth === a && len >= 150) {                     // the same shape again: a quick narrowing so the new note shows
        add(start, pick(a === 'big' ? 'ah' : a === 'ah' ? 'eh' : 'mm', 'rest'));
        start += Math.min(60, len * 0.2);
      }
      add(start, a);
      if (syl.shapes.length > 1) add(start + (stop - start) * 0.62, shape(syl.shapes[1]));
      else if (a === 'big' && len >= 900) add(start + (stop - start) * 0.72, pick('ah'));   // a long belt relaxes a little
      if (stop < t + len) add(stop, pick('mm', 'rest'));
      t += len;
    });
    if (!joined) add(end, null);
  });
  if (out.length && out[out.length - 1].mouth !== null) add(ws[ws.length - 1].t1, null);
  // a shape shorter than three video frames is only a flicker: let the one before it run on
  for (let i = out.length - 2; i > 0; i--) if (out[i + 1].t - out[i].t < 50 && out[i].mouth !== null) out.splice(i, 1);
  for (let i = out.length - 1; i > 0; i--) if (out[i].mouth === out[i - 1].mouth) out.splice(i, 1);
  return out;
}

/**
 * A phrase -> show-script lines. Long phrases are split where the mouth closes, so each line stays short
 * and carries its own start time.  opts.maxShapes: shapes per line before looking for a split (default 14).
 */
export function lipsLines(words, opts = {}) {
  const shapes = shapesForWords(words, opts);
  const max = opts.maxShapes ?? 14;
  const lines = [];
  let run = [];
  const flush = endT => {
    while (run.length && run[0].mouth === null) run.shift();
    if (!run.length) return;
    const t0 = Math.round(run[0].t / 10) * 10;
    let prev = t0;
    const parts = run.map((s, i) => {
      const stop = Math.round((i + 1 < run.length ? run[i + 1].t : endT) / 10) * 10;
      const len = Math.max(0, stop - prev); prev = Math.max(prev, stop);
      return len ? `${s.mouth ?? '-'}:${(len / 1000).toFixed(2)}` : '';
    }).filter(Boolean);
    if (parts.length) lines.push({ t0, t1: prev, text: `${formatTime(t0)}  lips ${parts.join(' ')}` });
    run = [];
  };
  shapes.forEach((s, i) => {
    const next = shapes[i + 1];
    if (s.mouth === null && (!next || (run.length >= max && next.t - s.t >= 120))) { flush(s.t); return; }
    run.push(s);
  });
  flush(shapes.length ? shapes[shapes.length - 1].t : 0);
  return lines;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => { const i = args.indexOf('--' + name); return i < 0 ? fallback : +args.splice(i, 2)[1]; };
  const from = opt('from', -Infinity), to = opt('to', Infinity), lead = opt('lead', 0.08);
  if (!args[0]) { console.error('usage: node tools/words-to-lips.mjs words.json [--from s] [--to s] [--lead 0.08]'); process.exit(1); }
  const words = readWords(JSON.parse(fs.readFileSync(args[0], 'utf8'))).filter(w => w.t0 >= from && w.t1 <= to);
  if (!words.length) { console.error('no timed words found in that file'); process.exit(1); }
  for (const phrase of phrasesOf(words)) {
    for (const line of lipsLines(phrase, { lead })) console.log(line.text);
    console.log('');
  }
}
