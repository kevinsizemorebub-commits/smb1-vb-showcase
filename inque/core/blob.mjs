// Builds the data block the C64 engine reads at $2000 (poses, props, scenes,
// key bindings, shows) and joins it to the engine to make a runnable .prg.
// The layout here must match the constants at the top of c64/engine.asm.
import { defaultRegs, resolveTokens, ActionError } from './actions.mjs';

export const DATA_BASE = 0x2000;
export const DATA_LIMIT = 0xc000;
const HEADER_SIZE = 80;

// Key name -> C64 keyboard matrix number (column * 8 + row).
const KEY_ROWS = [
  ['DEL', 'RETURN', 'RIGHT', 'F7', 'F1', 'F3', 'F5', 'DOWN'],
  ['3', 'W', 'A', '4', 'Z', 'S', 'E', 'LSHIFT'],
  ['5', 'R', 'D', '6', 'C', 'F', 'T', 'X'],
  ['7', 'Y', 'G', '8', 'B', 'H', 'U', 'V'],
  ['9', 'I', 'J', '0', 'M', 'K', 'O', 'N'],
  ['+', 'P', 'L', '-', '.', ':', '@', ','],
  ['POUND', '*', ';', 'HOME', 'RSHIFT', '=', 'UP', '/'],
  ['1', 'LEFT', 'CTRL', '2', 'SPACE', 'CBM', 'Q', 'STOP']];
export const KEY_CODES = Object.fromEntries(KEY_ROWS.flatMap((row, c) => row.map((k, r) => [k, c * 8 + r])));

/** Pack 1000 bytes: n < 128 means n+1 literal bytes follow, else the next byte repeats (n & 127) + 2 times. */
export function rle(bytes) {
  const out = [];
  let i = 0;
  while (i < bytes.length) {
    let run = 1;
    while (i + run < bytes.length && bytes[i + run] === bytes[i] && run < 129) run++;
    if (run >= 2) { out.push(0x80 | (run - 2), bytes[i]); i += run; continue; }
    const start = i;
    while (i < bytes.length && i - start < 128 && !(i + 1 < bytes.length && bytes[i + 1] === bytes[i])) i++;
    out.push(i - start - 1, ...bytes.subarray(start, i));
  }
  return out;
}

function record(rec) {
  const out = [rec.dx & 255, rec.dy & 255, rec.w, rec.h, rec.cols ? 1 : 0];
  for (let y = 0; y < rec.h; y++) {
    out.push(...rec.codes.subarray(y * rec.w, (y + 1) * rec.w));
    if (rec.cols) out.push(...rec.cols.subarray(y * rec.w, (y + 1) * rec.w));
  }
  return out;
}

/**
 * Events [{ t (ms), reg, val }] -> the engine's "wait, register, value" stream.
 * The end marker sits at `duration` (the script's "end" time), so a looping show
 * comes round exactly there and not just after its last change.
 */
export function encodeShow(events, loop = false, duration = 0) {
  const out = [];
  let prev = 0;
  const put = (dt, reg, val) => {
    while (dt > 0xffff) { out.push(0xff, 0xff, 0xfe, 0); dt -= 0xffff; }   // filler for waits over 65 seconds
    out.push(dt & 255, dt >> 8, reg, val);
  };
  for (const e of [...events].sort((p, q) => p.t - q.t)) {
    const dt = Math.max(0, Math.round(e.t) - prev);
    prev += dt;
    put(dt, e.reg, e.val & 255);
  }
  let end = Math.max(prev, Math.round(duration));
  if (loop) end = Math.max(end, prev + (prev > 0 ? 0 : 100), 100);          // a loop is never shorter than 0.1 s
  put(end - prev, 0xff, loop ? 1 : 0);
  return out;
}

function keymap(lib) {
  const out = [];
  for (const k of lib.keys) {
    const code = KEY_CODES[k.key];
    if (code === undefined) throw new ActionError(`face file line ${k.lineNo}: there is no C64 key called "${k.key}"`);
    let ops;
    try { ops = resolveTokens(k.actions, lib); } catch (e) { throw new ActionError(`face file line ${k.lineNo}: ${e.message}`); }
    for (const op of ops) {
      if (op.show !== undefined) out.push(code, 2, 0, op.show);
      else if (op.sceneNext) out.push(code, 4, 0, 0);
      else if (op.xor !== undefined) out.push(code, 3, op.reg, op.xor);
      else if (op.val === undefined) throw new ActionError(`face file line ${k.lineNo}: a key can only =toggle this, not switch it on or off`);
      else out.push(code, k.hold ? 1 : 0, op.reg, op.val);
    }
  }
  if (out.length / 4 > 255) throw new ActionError('too many key bindings (255 register changes at most)');
  out.push(0xff);
  return out;
}

/**
 * lib: parsed face library.  shows: [{ events: [{t, reg, val}], loop, duration }] (15 at most).
 * Returns { bytes, map } where map lists what took how much room.
 */
export function buildBlob(lib, shows = []) {
  if (shows.length > 15) throw new Error('a program can hold 15 shows at most');
  const bytes = [];
  const at = () => DATA_BASE + bytes.length;
  const put16 = (off, v) => { bytes[off] = v & 255; bytes[off + 1] = v >> 8; };
  const map = [];
  for (let i = 0; i < HEADER_SIZE; i++) bytes.push(0);
  bytes[0] = 0x49; bytes[1] = 0x4e; bytes[2] = 0x51; bytes[3] = 0x44;   // "INQD"
  bytes[4] = 1;
  bytes[5] = lib.mouth.length; bytes[6] = lib.eye.length; bytes[7] = lib.brow.length;
  bytes[8] = lib.prop.length; bytes[9] = lib.scenes.length; bytes[10] = shows.length;
  bytes[11] = lib.ids.eye.closed ?? 0;
  ['browL', 'browR', 'eyeL', 'eyeR', 'mouth'].forEach((p, i) => { bytes[12 + i * 2] = lib.parts[p].x; bytes[13 + i * 2] = lib.parts[p].y; });
  defaultRegs(lib).forEach((v, i) => { bytes[22 + i] = v; });

  const seen = new Map();                           // identical drawings are stored once
  const addRecord = rec => {
    const data = record(rec), key = data.join(',');
    if (!seen.has(key)) { seen.set(key, at()); bytes.push(...data); }
    return seen.get(key);
  };
  const addTable = (headerOff, list, pick, label) => {
    const start = bytes.length;
    const addrs = list.map(e => pick(e).map(addRecord));
    put16(headerOff, at());
    for (const four of addrs) for (const a of four) bytes.push(a & 255, a >> 8);
    map.push([label, bytes.length - start]);
  };
  addTable(52, lib.mouth, e => e.recs, 'mouth poses');
  addTable(54, lib.eye, e => e.recs, 'eye poses (left)');
  addTable(56, lib.eye, e => e.recsR, 'eye poses (right)');
  addTable(58, lib.brow, e => e.recs, 'brow poses (left)');
  addTable(60, lib.brow, e => e.recsR, 'brow poses (right)');
  addTable(62, lib.prop, e => e.recs, 'props');

  put16(68, at()); bytes.push(...lib.eye.map(e => (e.flags.noblink ? 0 : 1)));
  put16(72, at()); bytes.push(...lib.prop.map(e => (e.flags.attach ? 1 : 0)));
  let start = bytes.length;
  put16(70, at()); bytes.push(...keymap(lib));
  map.push(['key bindings', bytes.length - start]);

  start = bytes.length;
  const sceneAddrs = lib.scenes.map(s => {
    const a = at();
    bytes.push(s.colors.bg, s.colors.a, s.colors.b, s.colors.border, ...rle(s.codes), ...rle(s.cols));
    return a;
  });
  put16(64, at()); for (const a of sceneAddrs) bytes.push(a & 255, a >> 8);
  map.push(['scenes', bytes.length - start]);

  start = bytes.length;
  const showAddrs = shows.map(s => { const a = at(); bytes.push(...encodeShow(s.events, s.loop, s.duration)); return a; });
  put16(66, at()); for (const a of showAddrs) bytes.push(a & 255, a >> 8);
  map.push(['shows', bytes.length - start]);

  if (at() > DATA_LIMIT)
    throw new Error(`the program is ${at() - DATA_LIMIT} bytes too big for the C64. Remove a scene or shorten a show.`);
  return { bytes: Uint8Array.from(bytes), map, free: DATA_LIMIT - at() };
}

/** engine: the assembled engine as a .prg (load address $0801 first). Returns a complete .prg. */
export function buildPrg(engine, blob) {
  const load = engine[0] | (engine[1] << 8);
  if (load !== 0x0801) throw new Error('the engine must load at $0801');
  if (load + engine.length - 2 > DATA_BASE) throw new Error('the engine is too big');
  const prg = new Uint8Array(2 + (DATA_BASE - load) + blob.length);
  prg.set(engine, 0);
  prg.set(blob, 2 + DATA_BASE - load);
  return prg;
}
