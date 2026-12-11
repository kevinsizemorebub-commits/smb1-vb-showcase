// The show script: plain text, one timed instruction per line.
//
//     0:12.50        mouth ah                  set something at a time (m:ss.s or seconds)
//     0:13.00-0:15.5 sing Jin-gle bells        a stretch of time; afterwards things go back
//     +0.40          eyes closed for 0.15      "+" = after the previous line; "for" = a stretch
//     0:16.20        lips ah:0.2 ee:0.15 -:0.1  exact mouth shapes, each with its length in seconds
//
// compileShow() turns a script into the register events the C64 engine plays.
import { REG, NREG, toByte } from './registers.mjs';
import { resolveAction, defaultRegs, ActionError, ACTION_NAMES } from './actions.mjs';
import { visemesForText } from './lipsync.mjs';

const META = ['title', 'audio', 'loop', 'offset'];
export const MACRO_NAMES = ['blink', 'sing', 'say', 'lips', 'bob', 'nod', 'shake', 'wiggle', 'float', 'end'];
export const COMMAND_NAMES = [...ACTION_NAMES.filter(n => n !== 'show'), ...MACRO_NAMES];

/** "83.25" or "1:23.25" -> ms, or null. */
export function parseTime(token) {
  const m = /^(?:(\d+):)?(\d+(?:\.\d*)?|\.\d+)$/.exec(token);
  return m ? Math.round(((+m[1] || 0) * 60 + +m[2]) * 1000) : null;
}

export function formatTime(ms) {
  ms = Math.max(0, Math.round(ms));
  const m = Math.floor(ms / 60000), s = (ms - m * 60000) / 1000;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

/** Text -> lines. Never throws: a line that cannot be read becomes kind "error". */
export function parseShow(text) {
  const meta = { title: '', audio: '', loop: false, offset: 0 };
  const lines = [];
  let prevStart = 0;
  text.replace(/\r/g, '').split('\n').forEach((raw, idx) => {
    const line = { n: idx + 1, raw, kind: 'blank' };
    lines.push(line);
    let body = raw.trim();
    if (!body) return;
    if (body.startsWith('#')) { line.kind = 'comment'; return; }
    const hash = body.search(/\s#/);
    if (hash >= 0) body = body.slice(0, hash).trim();
    const first = body.split(/\s+/, 1)[0];
    const afterFirst = body.slice(first.length).trim();
    if (META.includes(first.toLowerCase())) {
      line.kind = 'meta';
      const key = first.toLowerCase();
      if (key === 'loop') meta.loop = /^(on|yes|1|true)$/i.test(afterFirst);
      else if (key === 'offset') meta.offset = Math.round((parseFloat(afterFirst) || 0) * 1000);
      else meta[key] = afterFirst;
      return;
    }
    const fail = message => { line.kind = 'error'; line.message = message; };
    let t0, t1;
    if (first.startsWith('+')) {
      const d = parseTime(first.slice(1));
      if (d === null) return fail(`"${first}" is not a time. Use seconds (12.5), minutes (1:02.5) or +0.5 for "after the previous line"`);
      t0 = prevStart + d; line.rel = true;
    } else if (first.includes('-')) {
      const [a, b] = first.split('-');
      t0 = parseTime(a); t1 = parseTime(b);
      if (t0 === null || t1 === null) return fail(`"${first}" is not a time range. Write it like 12.0-14.5`);
      if (t1 <= t0) return fail('the end of a time range must be after its start');
    } else {
      t0 = parseTime(first);
      if (t0 === null) return fail(`a line starts with its time, such as 12.5 or 1:02.5. "${first}" is not one`);
    }
    let rest = afterFirst;
    const dur = /\s+for\s+(\d+(?:\.\d*)?|\.\d+)s?$/i.exec(rest);
    if (dur) {
      if (t1 !== undefined) return fail('give a time range or "for", not both');
      t1 = t0 + Math.round(+dur[1] * 1000);
      rest = rest.slice(0, dur.index);
      if (t1 <= t0) return fail('"for" needs a time longer than zero');
    }
    const cmd = rest.split(/\s+/, 1)[0].toLowerCase();
    if (!cmd) return fail('there is a time but nothing to do at it');
    line.kind = 'cmd';
    line.t0 = t0; line.t1 = t1; line.cmd = cmd;
    line.rest = rest.slice(cmd.length).trim();
    line.args = line.rest ? line.rest.split(/[\s,]+/) : [];
    prevStart = t0;
  });
  return { lines, meta };
}

const TRACKS = {
  mouth: 'mouth', sing: 'mouth', say: 'mouth', lips: 'mouth', jaw: 'mouth',
  eyes: 'eyes', eyel: 'eyes', eyer: 'eyes', blink: 'eyes', look: 'eyes',
  brows: 'brows', browl: 'brows', browr: 'brows', browy: 'brows', browly: 'brows', browry: 'brows', wiggle: 'brows',
  expr: 'expr', face: 'move', move: 'move', bob: 'move', nod: 'move', shake: 'move',
  prop1: 'props', prop2: 'props', prop3: 'props', float: 'props',
};
export const TRACK_NAMES = ['expr', 'brows', 'eyes', 'mouth', 'move', 'props', 'scene'];

/**
 * Script text -> { events: [{ t, reg, val }], marks, duration, errors: [{ line, message }], meta, lines }.
 * Timed stretches ("12-14 ...", "... for 2", sing, blink) lay over whatever was set before
 * and hand back to it when they end.
 */
export function compileShow(text, lib) {
  const { lines, meta } = parseShow(text);
  const errors = [], marks = [], ops = [];
  let order = 0, endAt = 0;
  const op = (t, kind, reg, extra) => ops.push({ t: Math.max(0, t + meta.offset), order: order++, kind, reg, ...extra });
  const number = (value, what, lo, hi, dflt) => {
    if (value === undefined && dflt !== undefined) return dflt;
    const n = Number(value);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new ActionError(`${what} needs a number from ${lo} to ${hi}, not "${value}"`);
    return n;
  };
  const eyeClosed = lib.ids.eye.closed;

  for (const line of lines) {
    if (line.kind === 'error') { errors.push({ line: line.n, message: line.message }); continue; }
    if (line.kind !== 'cmd') continue;
    const { t0, cmd, args } = line;
    let t1 = line.t1;
    try {
      switch (cmd) {
        case 'blink':
          if (eyeClosed === undefined) throw new ActionError('blink needs an eye pose called "closed" in the face library');
          t1 ??= t0 + 130;
          for (const r of [REG.EYE_L, REG.EYE_R]) { op(t0, 'push', r, { val: eyeClosed }); op(t1, 'pop', r); }
          break;
        case 'sing': case 'say': {
          if (t1 === undefined) throw new ActionError(`${cmd} needs to know how long: write "12.0-14.5 ${cmd} ..." or end the line with "for 2.5"`);
          if (!line.rest) throw new ActionError(`${cmd} needs the words to ${cmd}`);
          const shapes = visemesForText(line.rest, t1 - t0, { speech: cmd === 'say', has: n => lib.ids.mouth[n] !== undefined });
          shapes.forEach((s, i) => {
            if (s.mouth === null) op(t0 + s.t, 'pop', REG.MOUTH);
            else op(t0 + s.t, i === 0 ? 'push' : 'put', REG.MOUTH, { val: lib.ids.mouth[s.mouth] });
          });
          if (shapes.length === 1) throw new ActionError(`there is nothing to ${cmd} in "${line.rest}"`);
          break;
        }
        case 'lips': {
          // exact mouth shapes one after another: "ah:0.2" = the ah mouth for 0.2 s, "-:0.1" = closed for 0.1 s
          if (!args.length) throw new ActionError('lips needs mouth shapes with their lengths in seconds, like: lips ah:0.2 ee:0.15 -:0.1 oh:0.4');
          const closed = lib.ids.mouth.rest ?? lib.ids.mouth.mm ?? 0;
          const parts = args.map(a => {
            const m = /^([a-z_-]+):(\d+(?:\.\d*)?|\.\d+)$/i.exec(a);
            if (!m) throw new ActionError(`"${a}" is not a mouth shape with a length. Write it like ah:0.2 (or -:0.1 for closed)`);
            const name = m[1].toLowerCase(), id = name === '-' || name === '_' ? closed : lib.ids.mouth[name];
            if (id === undefined) throw new ActionError(`there is no mouth shape called "${m[1]}". Choose from: ${Object.keys(lib.ids.mouth).join(', ')}`);
            return { id, len: +m[2] * 1000 };
          });
          const total = parts.reduce((s, p) => s + p.len, 0);
          if (!total) throw new ActionError('the lengths in a lips line add up to nothing');
          t1 ??= t0 + Math.round(total);                   // with a time range, the shapes are stretched to fit it
          const scale = (t1 - t0) / total;
          let t = t0;
          parts.forEach((p, i) => { op(Math.round(t), i === 0 ? 'push' : 'put', REG.MOUTH, { val: p.id }); t += p.len * scale; });
          op(t1, 'pop', REG.MOUTH);
          break;
        }
        case 'bob': {
          const period = Math.round(number(args[0], 'bob beat (seconds)', 0.1, 10, 0.5) * 1000);
          const depth = number(args[1], 'bob depth', -10, 10, 2);
          const dip = Math.min(110, period / 2);
          const last = t1 === undefined ? t0 : t1 - dip;
          for (let t = t0; t <= last; t += period) { op(t, 'push', REG.FACE_Y, { add: depth }); op(t + dip, 'pop', REG.FACE_Y); }
          t1 ??= t0 + dip;
          break;
        }
        case 'nod': case 'shake': case 'wiggle': {
          const n = number(args[0], `${cmd} count`, 1, 50, 2);
          const size = number(args[1], `${cmd} size`, -10, 10, cmd === 'wiggle' ? -2 : 3);
          t1 ??= t0 + n * (cmd === 'wiggle' ? 240 : 400);
          const period = (t1 - t0) / n;
          const regs = cmd === 'nod' ? [REG.FACE_Y] : cmd === 'shake' ? [REG.FACE_X] : [REG.BROW_LY, REG.BROW_RY];
          for (const r of regs) {
            op(t0, 'push', r, { add: cmd === 'shake' ? -size : size });
            for (let i = 0; i < n; i++) {
              const t = t0 + i * period;
              if (i > 0) op(t, 'put', r, { add: cmd === 'shake' ? -size : size });
              op(t + period / 2, 'put', r, { add: cmd === 'shake' ? size : 0 });
            }
            op(t1, 'pop', r);
          }
          break;
        }
        case 'float': {
          const slot = number(args[0], 'float slot', 1, 3);
          const id = lib.ids.prop[(args[1] || '').toLowerCase()];
          if (id === undefined) throw new ActionError(`there is no prop called "${args[1]}". Choose from: ${Object.keys(lib.ids.prop).join(', ')}`);
          const [x1, y1, x2, y2] = [2, 3, 4, 5].map(i => number(args[i], 'float position', -120, 120));
          t1 ??= t0 + 2000;
          const R = REG['PROP' + slot];
          op(t0, 'push', R, { val: id }); op(t0, 'push', R + 1, { val: toByte(x1) }); op(t0, 'push', R + 2, { val: toByte(y1) });
          let px = x1, py = y1;
          for (let t = t0 + 66; t < t1; t += 66) {
            const k = (t - t0) / (t1 - t0), x = Math.round(x1 + (x2 - x1) * k), y = Math.round(y1 + (y2 - y1) * k);
            if (x !== px) { op(t, 'put', R + 1, { val: toByte(x) }); px = x; }
            if (y !== py) { op(t, 'put', R + 2, { val: toByte(y) }); py = y; }
          }
          op(t1, 'pop', R); op(t1, 'pop', R + 1); op(t1, 'pop', R + 2);
          break;
        }
        case 'end':
          endAt = Math.max(endAt, t0 + meta.offset);
          break;
        default: {
          for (const o of resolveAction(cmd, args, lib)) {
            if (o.reg === undefined || o.xor !== undefined) throw new ActionError(`"${line.rest}" only works on a C64 key, not in a show`);
            if (t1 === undefined) {
              op(t0, o.val !== undefined ? 'set' : 'bits', o.reg, o);
            } else if (o.val !== undefined) {
              op(t0, 'push', o.reg, { val: o.val }); op(t1, 'pop', o.reg);
            } else {
              op(t0, 'bits', o.reg, o); op(t1, 'bits', o.reg, o.on ? { off: o.on } : { on: o.off });
            }
          }
        }
      }
      marks.push({ line: line.n, t0: t0 + meta.offset, t1: t1 === undefined ? undefined : t1 + meta.offset,
        track: TRACKS[cmd] || 'scene', label: cmd === 'sing' || cmd === 'say' ? line.rest : cmd === 'lips' ? line.args.map(a => a.split(':')[0]).join(' ') : `${cmd} ${line.rest}`.trim(), cmd });
    } catch (e) {
      if (!(e instanceof ActionError)) throw e;
      errors.push({ line: line.n, message: e.message });
    }
  }

  // Sweep through time. base = what plain lines set; stretches sit on top while they last.
  ops.sort((a, b) => a.t - b.t || a.order - b.order);
  const base = defaultRegs(lib), over = new Uint8Array(NREG), shown = new Int16Array(NREG).fill(-1);
  const raw = [];
  const emit = (t, reg, val) => raw.push({ t: Math.round(t), reg, val: toByte(val) });
  for (let r = 0; r < NREG; r++) emit(0, r, base[r]);
  for (const o of ops) {
    const value = () => (o.add !== undefined ? toByte(((base[o.reg] ^ 0x80) - 0x80) + o.add) : o.val);
    switch (o.kind) {
      case 'set': base[o.reg] = o.val; if (!over[o.reg]) emit(o.t, o.reg, o.val); break;
      case 'bits':
        base[o.reg] = o.on !== undefined ? base[o.reg] | o.on : base[o.reg] & ~o.off;
        if (!over[o.reg]) emit(o.t, o.reg, base[o.reg]);
        break;
      case 'push': over[o.reg]++; emit(o.t, o.reg, value()); break;
      case 'put': if (over[o.reg]) emit(o.t, o.reg, value()); break;
      case 'pop': if (over[o.reg] && --over[o.reg] === 0) emit(o.t, o.reg, base[o.reg]); break;
    }
  }
  // Keep the last write per register at each instant, and drop writes that change nothing.
  const events = [];
  for (let i = 0; i < raw.length; i++) {
    const e = raw[i];
    let superseded = false;
    for (let j = i + 1; j < raw.length && raw[j].t === e.t; j++) if (raw[j].reg === e.reg) { superseded = true; break; }
    if (superseded || shown[e.reg] === e.val) continue;
    shown[e.reg] = e.val;
    events.push(e);
  }
  const duration = Math.max(endAt, events.length ? events[events.length - 1].t : 0, ...marks.map(m => m.t1 ?? m.t0));
  return { events, marks, duration, errors, meta, lines };
}

/** Register values at time t (ms) for a compiled show. */
export function regsAt(events, t, lib) {
  const regs = defaultRegs(lib);
  for (const e of events) { if (e.t > t) break; regs[e.reg] = e.val; }
  return regs;
}
