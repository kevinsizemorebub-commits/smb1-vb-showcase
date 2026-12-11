// Turns words like "mouth ah" or "look=-3,0" into register writes.
import { REG, NREG, FX, toByte } from './registers.mjs';
import { colorIndex } from './c64.mjs';

export class ActionError extends Error {}

const LOOKS = { left: [-3, 0], right: [3, 0], up: [0, -2], down: [0, 2], center: [0, 0], centre: [0, 0] };
const FX_WORDS = { snow: FX.SNOW, autoblink: FX.AUTOBLINK, hideface: FX.HIDE_FACE, faceover: FX.FACE_OVER_SCENE };

export const ACTION_NAMES = ['mouth', 'eyes', 'eyel', 'eyer', 'brows', 'browl', 'browr', 'look', 'face', 'jaw',
  'browy', 'browly', 'browry', 'prop1', 'prop2', 'prop3', 'scene', 'snow', 'autoblink', 'hideface', 'faceover',
  'color', 'border', 'expr'];

function poseId(lib, kind, name, what) {
  const id = lib.ids[kind][String(name).toLowerCase()];
  if (id === undefined)
    throw new ActionError(`there is no ${what} called "${name}". Choose from: ${Object.keys(lib.ids[kind]).join(', ')}`);
  return id;
}

function num(value, what, lo = -127, hi = 127) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new ActionError(`${what} needs a whole number from ${lo} to ${hi}, not "${value}"`);
  return n;
}

function onOff(value, what) {
  const v = String(value).toLowerCase();
  if (v === 'on' || v === '1' || v === 'yes') return true;
  if (v === 'off' || v === '0' || v === 'no') return false;
  if (v === 'toggle') return 'toggle';
  throw new ActionError(`${what} needs on or off, not "${value}"`);
}

/** "name=a,b" -> { name, args }. */
export function splitAction(token) {
  const eq = token.indexOf('=');
  if (eq < 1) throw new ActionError(`expected something like mouth=ah, found "${token}"`);
  return { name: token.slice(0, eq).toLowerCase(), args: token.slice(eq + 1).split(',').filter(s => s !== '') };
}

/**
 * One action -> a list of operations:
 *   { reg, val }      set a register
 *   { reg, on }       switch bits on            { reg, off }   switch bits off
 *   { reg, xor }      flip bits (key bindings)  { show }       start show n, 0 = stop (keys)
 *   { sceneNext }     step to the next scene (keys)
 */
export function resolveAction(name, args, lib, depth = 0) {
  const a = args.map(String);
  const set = (reg, val) => ({ reg: REG[reg], val: toByte(val) });
  switch (name) {
    case 'mouth': return [set('MOUTH', poseId(lib, 'mouth', a[0], 'mouth shape'))];
    case 'eyes': { const id = poseId(lib, 'eye', a[0], 'eye pose'); return [set('EYE_L', id), set('EYE_R', id)]; }
    case 'eyel': return [set('EYE_L', poseId(lib, 'eye', a[0], 'eye pose'))];
    case 'eyer': return [set('EYE_R', poseId(lib, 'eye', a[0], 'eye pose'))];
    case 'brows': { const id = poseId(lib, 'brow', a[0], 'brow pose'); return [set('BROW_L', id), set('BROW_R', id)]; }
    case 'browl': return [set('BROW_L', poseId(lib, 'brow', a[0], 'brow pose'))];
    case 'browr': return [set('BROW_R', poseId(lib, 'brow', a[0], 'brow pose'))];
    case 'look': {
      const d = LOOKS[(a[0] || '').toLowerCase()];
      const [x, y] = d || [num(a[0], 'look x', -20, 20), num(a[1] ?? 0, 'look y', -20, 20)];
      return [set('EYE_X', x), set('EYE_Y', y)];
    }
    case 'face': case 'move':
      return [set('FACE_X', num(a[0], 'face x', -40, 40)), set('FACE_Y', num(a[1] ?? 0, 'face y', -40, 40))];
    case 'jaw': return [set('MOUTH_Y', num(a[0], 'jaw', -20, 20))];
    case 'browy': { const n = num(a[0], 'browy', -20, 20); return [set('BROW_LY', n), set('BROW_RY', n)]; }
    case 'browly': return [set('BROW_LY', num(a[0], 'browly', -20, 20))];
    case 'browry': return [set('BROW_RY', num(a[0], 'browry', -20, 20))];
    case 'prop1': case 'prop2': case 'prop3': {
      const R = name.toUpperCase();
      const ops = [set(R, poseId(lib, 'prop', a[0], 'prop'))];
      if (a.length >= 3) ops.push(set(R + '_X', num(a[1], 'prop x')), set(R + '_Y', num(a[2], 'prop y')));
      else if (a.length === 2) throw new ActionError(`${name} takes a name, or a name with x and y`);
      return ops;
    }
    case 'scene': {
      const v = (a[0] || '').toLowerCase();
      if (v === 'next') return [{ sceneNext: true }];
      if (v === 'off' || v === 'none' || v === 'face') return [set('SCENE', 0)];
      const id = lib.ids.scene[v];
      if (id === undefined) throw new ActionError(`there is no scene called "${a[0]}". Choose from: off, ${Object.keys(lib.ids.scene).join(', ')}`);
      return [set('SCENE', id)];
    }
    case 'snow': case 'autoblink': case 'hideface': case 'faceover': {
      const bit = FX_WORDS[name], want = onOff(a[0], name);
      if (want === 'toggle') return [{ reg: REG.FX, xor: bit }];
      return [want ? { reg: REG.FX, on: bit } : { reg: REG.FX, off: bit }];
    }
    case 'color': {
      const which = { a: 'COL_A', b: 'COL_B', bg: 'COL_BG', eyes: 'COL_A', mouth: 'COL_B' }[(a[0] || '').toLowerCase()];
      const c = colorIndex(a[1] ?? '');
      if (!which || c < 0) throw new ActionError('use: color a|b|bg <C64 colour name>');
      return [set(which, c)];
    }
    case 'border': {
      const c = colorIndex(a[0] ?? '');
      if (c < 0) throw new ActionError(`"${a[0]}" is not a C64 colour`);
      return [set('BORDER', c)];
    }
    case 'expr': {
      const e = lib.exprs[(a[0] || '').toLowerCase()];
      if (!e) throw new ActionError(`there is no expression called "${a[0]}". Choose from: ${Object.keys(lib.exprs).join(', ')}`);
      if (depth > 3) throw new ActionError('expressions are nested too deeply');
      return resolveTokens(e.actions, lib, depth + 1);
    }
    case 'show': return [{ show: num(a[0], 'show', 0, 15) }];
    default:
      throw new ActionError(`"${name}" is not something INQUE can do. Try: ${ACTION_NAMES.join(', ')}`);
  }
}

/** A list of name=value tokens -> operations. */
export function resolveTokens(tokens, lib, depth = 0) {
  const ops = [];
  for (const t of tokens) {
    const { name, args } = splitAction(t);
    ops.push(...resolveAction(name, args, lib, depth));
  }
  return ops;
}

/** Apply a set / on / off / xor operation to a register array. Returns true if it was one of those. */
export function applyOp(regs, op) {
  if (op.reg === undefined) return false;
  if (op.val !== undefined) regs[op.reg] = op.val;
  else if (op.on !== undefined) regs[op.reg] |= op.on;
  else if (op.off !== undefined) regs[op.reg] &= ~op.off;
  else if (op.xor !== undefined) regs[op.reg] ^= op.xor;
  else return false;
  return true;
}

/** Register values at power-on: zeros, the library colours, then its "default" line. */
export function defaultRegs(lib) {
  const regs = new Uint8Array(NREG);
  regs[REG.COL_BG] = lib.colors.bg; regs[REG.COL_A] = lib.colors.a; regs[REG.COL_B] = lib.colors.b; regs[REG.BORDER] = lib.colors.border;
  for (const op of resolveTokens(lib.defaults, lib)) applyOp(regs, op);
  return regs;
}
