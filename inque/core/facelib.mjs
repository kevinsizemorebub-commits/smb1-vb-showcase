// Reads a .face library (see face/inque.face) into poses, props, scenes,
// expressions and key bindings, and turns drawings into C64 character cells.
import { colorIndex, PIX_W, PIX_H, CELLS_W, CELLS_H } from './c64.mjs';

const ART = {
  '.': 0, ' ': 0, '0': 0, c: 1, '1': 1, p: 2, '2': 2,
  k: 0x10, w: 0x11, r: 0x12, t: 0x13, v: 0x14, g: 0x15, b: 0x16, y: 0x17,
};
const PART_NAMES = ['browL', 'browR', 'eyeL', 'eyeR', 'mouth'];
const KINDS = { eye: 'eyeL', brow: 'browL', mouth: 'mouth' };
const DIRECTIVE = /^(canvas|scale|color|border|part|pose|prop|scene|expr|key|default)(\s|$)/;

export class FaceError extends Error {
  constructor(message, line) {
    super(line ? `face file line ${line}: ${message}` : message);
    this.line = line;
  }
}

function artToPixels(rows, scale, lineNo) {
  const h = rows.length * scale;
  const w = Math.max(0, ...rows.map(r => r.length)) * scale;
  const px = new Uint8Array(w * h);
  rows.forEach((row, y) => {
    [...row.toLowerCase()].forEach((ch, x) => {
      const v = ART[ch];
      if (v === undefined) throw new FaceError(`"${ch}" is not a drawing character`, lineNo + y);
      for (let sy = 0; sy < scale; sy++)
        for (let sx = 0; sx < scale; sx++) px[(y * scale + sy) * w + x * scale + sx] = v;
    });
  });
  return { px, w, h };
}

function fitBox(img, bw, bh, what, lineNo) {
  if (img.w > bw || img.h > bh)
    throw new FaceError(`${what} is ${img.w}x${img.h} pixels but its box is only ${bw}x${bh}`, lineNo);
  const px = new Uint8Array(bw * bh);
  for (let y = 0; y < img.h; y++) px.set(img.px.subarray(y * img.w, (y + 1) * img.w), y * bw);
  return { px, w: bw, h: bh };
}

function mirror(img) {
  const px = new Uint8Array(img.px.length);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) px[y * img.w + x] = img.px[y * img.w + img.w - 1 - x];
  return { px, w: img.w, h: img.h };
}

/**
 * Pixels -> character cells for one alignment (ax, ay are 0 or 1: the drawing's
 * offset inside its first cell). Each cell holds 2x2 pixels as one byte
 * (TL<<6 | TR<<4 | BL<<2 | BR) and at most one extra colour.
 */
export function pixelsToCells(img, ax = 0, ay = 0) {
  const cw = Math.ceil((img.w + ax) / 2), ch = Math.ceil((img.h + ay) / 2);
  const codes = new Uint8Array(cw * ch), cols = new Uint8Array(cw * ch);
  let clashes = 0;
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      let code = 0;
      const seen = [];
      for (let q = 0; q < 4; q++) {
        const x = cx * 2 + (q & 1) - ax, y = cy * 2 + (q >> 1) - ay;
        const v = x >= 0 && y >= 0 && x < img.w && y < img.h ? img.px[y * img.w + x] : 0;
        let bits = v;
        if (v & 0x10) { bits = 3; seen.push(v & 7); }
        code |= bits << (6 - q * 2);
      }
      codes[cy * cw + cx] = code;
      if (seen.length) {
        const best = seen.sort((p, q) => seen.filter(s => s === q).length - seen.filter(s => s === p).length)[0];
        if (seen.some(s => s !== best)) clashes++;
        cols[cy * cw + cx] = 8 | best;
      }
    }
  }
  return { cw, ch, codes, cols, clashes };
}

/** Crop a cell grid to what is drawn. Returns the record the C64 engine draws. */
function cropCells(cells) {
  const { cw, ch, codes, cols } = cells;
  let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++)
      if (codes[y * cw + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) return { dx: 0, dy: 0, w: 0, h: 0, codes: new Uint8Array(0), cols: null };
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const outCodes = new Uint8Array(w * h), outCols = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      outCodes[y * w + x] = codes[(y + y0) * cw + x + x0];
      outCols[y * w + x] = cols[(y + y0) * cw + x + x0];
    }
  return { dx: x0, dy: y0, w, h, codes: outCodes, cols: outCols.some(c => c) ? outCols : null };
}

/** The four pre-shifted versions of a drawing, indexed by ax + 2*ay. */
export function compilePose(img) {
  const out = [];
  for (let ay = 0; ay < 2; ay++)
    for (let ax = 0; ax < 2; ax++) out.push(cropCells(pixelsToCells(img, ax, ay)));
  return out;
}

function parseFlags(tokens, lineNo) {
  const flags = {}, opts = {};
  for (const t of tokens) {
    const m = /^([a-z]+)=(.+)$/i.exec(t);
    if (m) opts[m[1].toLowerCase()] = m[2];
    else if (/^(same|noblink|attach)$/i.test(t)) flags[t.toLowerCase()] = true;
    else throw new FaceError(`unknown option "${t}"`, lineNo);
  }
  return { flags, opts };
}

function needColor(value, lineNo) {
  const c = colorIndex(value);
  if (c < 0) throw new FaceError(`"${value}" is not a C64 colour`, lineNo);
  return c;
}

export function parseFace(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const lib = {
    scale: 2,
    colors: { bg: 0, a: 3, b: 4, border: 0 },
    parts: {},
    mouth: [], eye: [], brow: [],
    prop: [{ kind: 'prop', name: 'off', flags: {}, img: { px: new Uint8Array(0), w: 0, h: 0 } }],
    scenes: [],
    exprs: {}, keys: [], defaults: [],
    text,
  };
  const pending = [];            // art blocks, resolved once every "part" line is known

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], lineNo = i + 1;
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = DIRECTIVE.exec(line);
    if (!m) throw new FaceError(`expected a keyword such as "pose", found "${line.slice(0, 30)}"`, lineNo);
    const tok = line.split(/\s+/);
    switch (m[1]) {
      case 'canvas':
        if (+tok[1] !== PIX_W || +tok[2] !== PIX_H) throw new FaceError(`the canvas is always ${PIX_W} ${PIX_H}`, lineNo);
        break;
      case 'scale':
        if (!['1', '2', '3'].includes(tok[1])) throw new FaceError('scale must be 1, 2 or 3', lineNo);
        lib.scale = +tok[1];
        break;
      case 'color':
        if (!['bg', 'a', 'b'].includes(tok[1])) throw new FaceError('use: color bg|a|b <colour>', lineNo);
        lib.colors[tok[1]] = needColor(tok[2], lineNo);
        break;
      case 'border':
        lib.colors.border = needColor(tok[1], lineNo);
        break;
      case 'part': {
        if (!PART_NAMES.includes(tok[1])) throw new FaceError(`parts are ${PART_NAMES.join(', ')}`, lineNo);
        const n = tok.slice(2, 6).map(Number);
        if (n.length < 4 || n.some(v => !Number.isInteger(v))) throw new FaceError('use: part <name> <x> <y> <width> <height>', lineNo);
        lib.parts[tok[1]] = { x: n[0], y: n[1], w: n[2], h: n[3] };
        break;
      }
      case 'pose': case 'prop': case 'scene': {
        const isPose = m[1] === 'pose';
        const kind = isPose ? tok[1] : m[1];
        const name = (isPose ? tok[2] : tok[1] || '').toLowerCase();
        if (isPose && !KINDS[kind]) throw new FaceError('use: pose eye|brow|mouth <name>', lineNo);
        if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new FaceError('a name needs letters, digits or _ and must start with a letter', lineNo);
        const { flags, opts } = parseFlags(tok.slice(isPose ? 3 : 2), lineNo);
        const rows = [];
        const artStart = i + 1;
        while (i + 1 < lines.length && lines[i + 1].trim() !== '') rows.push(lines[++i].trimEnd());
        pending.push({ kind, name, flags, opts, rows, lineNo, artStart, artEnd: i + 1 });
        break;
      }
      case 'expr': {
        const name = (tok[1] || '').toLowerCase();
        if (!name) throw new FaceError('use: expr <name> <what=value> ...', lineNo);
        lib.exprs[name] = { name, actions: tok.slice(2), lineNo };
        break;
      }
      case 'key': {
        const hold = (tok[2] || '').toLowerCase() === 'hold';
        lib.keys.push({ key: (tok[1] || '').toUpperCase(), hold, actions: tok.slice(hold ? 3 : 2), lineNo });
        break;
      }
      case 'default':
        lib.defaults.push(...tok.slice(1));
        break;
    }
  }

  for (const k of PART_NAMES) if (!lib.parts[k]) throw new FaceError(`missing "part ${k} ..." line`);

  for (const p of pending) {
    const scale = p.opts.scale ? +p.opts.scale : (p.kind === 'scene' ? 1 : lib.scale);
    if (![1, 2, 3].includes(scale)) throw new FaceError('scale must be 1, 2 or 3', p.lineNo);
    const art = artToPixels(p.rows, scale, p.artStart + 1);
    const entry = { kind: p.kind, name: p.name, flags: p.flags, scale, rows: p.rows, lineNo: p.lineNo, artStart: p.artStart, artEnd: p.artEnd };
    if (KINDS[p.kind]) {
      const box = lib.parts[KINDS[p.kind]];
      entry.img = fitBox(art, box.w, box.h, `${p.kind} "${p.name}"`, p.lineNo);
      if (p.kind !== 'mouth') entry.imgR = p.flags.same ? entry.img : mirror(entry.img);
      const list = lib[p.kind];
      if (list.some(e => e.name === p.name)) throw new FaceError(`there are two ${p.kind} poses called "${p.name}"`, p.lineNo);
      list.push(entry);
    } else if (p.kind === 'prop') {
      entry.img = art;
      if (lib.prop.some(e => e.name === p.name)) throw new FaceError(`there are two props called "${p.name}"`, p.lineNo);
      lib.prop.push(entry);
    } else {
      entry.img = fitBox(art, PIX_W, PIX_H, `scene "${p.name}"`, p.lineNo);
      entry.colors = {
        bg: p.opts.bg ? needColor(p.opts.bg, p.lineNo) : lib.colors.bg,
        a: p.opts.a ? needColor(p.opts.a, p.lineNo) : lib.colors.a,
        b: p.opts.b ? needColor(p.opts.b, p.lineNo) : lib.colors.b,
        border: p.opts.border ? needColor(p.opts.border, p.lineNo) : lib.colors.border,
      };
      if (lib.scenes.some(e => e.name === p.name)) throw new FaceError(`there are two scenes called "${p.name}"`, p.lineNo);
      lib.scenes.push(entry);
    }
  }
  for (const kind of ['mouth', 'eye', 'brow'])
    if (!lib[kind].length) throw new FaceError(`the library needs at least one ${kind} pose`);
  for (const list of [lib.mouth, lib.eye, lib.brow, lib.prop, lib.scenes])
    if (list.length > 250) throw new FaceError('too many poses of one kind (250 at most)');

  // Compile every drawing to the cell records the engine (and the previews) draw.
  for (const e of lib.mouth) e.recs = compilePose(e.img);
  for (const e of [...lib.eye, ...lib.brow]) { e.recs = compilePose(e.img); e.recsR = compilePose(e.imgR); }
  for (const e of lib.prop) e.recs = compilePose(e.img);
  for (const s of lib.scenes) {
    const cells = pixelsToCells(s.img);
    s.codes = cells.codes;
    s.cols = cells.cols.map(c => c || 9);
    s.clashes = cells.clashes;
  }
  lib.ids = {};
  for (const kind of ['mouth', 'eye', 'brow', 'prop'])
    lib.ids[kind] = Object.fromEntries(lib[kind].map((e, n) => [e.name, n]));
  lib.ids.scene = Object.fromEntries(lib.scenes.map((e, n) => [e.name, n + 1]));
  return lib;
}

/** Swap one drawing's art rows in the library text (keeps every comment). */
export function replaceArt(text, entry, rows) {
  const lines = text.replace(/\r/g, '').split('\n');
  lines.splice(entry.artStart, entry.artEnd - entry.artStart, ...rows);
  return lines.join('\n');
}

/** Pixels (as stored in entry.img) back to art rows at the entry's scale. */
export function pixelsToArt(img, scale) {
  const CH = { 0: '.', 1: 'c', 2: 'p', 0x10: 'k', 0x11: 'w', 0x12: 'r', 0x13: 't', 0x14: 'v', 0x15: 'g', 0x16: 'b', 0x17: 'y' };
  const rows = [];
  for (let y = 0; y < img.h; y += scale) {
    let row = '';
    for (let x = 0; x < img.w; x += scale) row += CH[img.px[y * img.w + x]] || '.';
    rows.push(row.replace(/\.+$/, ''));
  }
  while (rows.length && rows[rows.length - 1] === '') rows.pop();
  return rows.map(r => r || '.');
}

export { PART_NAMES, CELLS_W, CELLS_H };
