// Draws the register state into character cells exactly the way the C64 engine does,
// so every preview shows what the real screen will.
import { REG, FX, toSigned } from './registers.mjs';
import { CELLS_W, CELLS_H, PIX_W, PIX_H, C64_RGB } from './c64.mjs';

const asr1 = v => Math.floor(v / 2);

function drawRec(scr, rec, cx, cy) {
  if (!rec || !rec.w) return;
  for (let row = 0; row < rec.h; row++) {
    const y = cy + rec.dy + row;
    if (y < 0 || y >= CELLS_H) continue;
    for (let col = 0; col < rec.w; col++) {
      const x = cx + rec.dx + col;
      if (x < 0 || x >= CELLS_W) continue;
      const code = rec.codes[row * rec.w + col];
      if (!code) continue;
      scr.codes[y * CELLS_W + x] |= code;
      if (rec.cols && rec.cols[row * rec.w + col]) scr.cols[y * CELLS_W + x] = rec.cols[row * rec.w + col];
    }
  }
}

function drawPose(scr, recs, px, py) {
  if (!recs) return;
  drawRec(scr, recs[(px & 1) + 2 * (py & 1)], asr1(px), asr1(py));
}

/**
 * regs: Uint8Array of registers.  extra: { blink: bool, snow: [{x,y}] }.
 * Returns { codes, cols, bg, a, b, border } for a 40x25 cell screen.
 */
export function compose(lib, regs, extra = {}) {
  const scr = { codes: new Uint8Array(CELLS_W * CELLS_H), cols: new Uint8Array(CELLS_W * CELLS_H).fill(9) };
  const s = n => toSigned(regs[REG[n]]);
  const fx = regs[REG.FX];
  const scene = lib.scenes[regs[REG.SCENE] - 1];
  let colors = { bg: regs[REG.COL_BG] & 15, a: regs[REG.COL_A] & 15, b: regs[REG.COL_B] & 15, border: regs[REG.BORDER] & 15 };
  if (scene) {
    scr.codes.set(scene.codes); scr.cols.set(scene.cols);
    colors = { ...scene.colors };
  }
  const fxX = s('FACE_X'), fxY = s('FACE_Y');
  const faceShown = !(fx & FX.HIDE_FACE) && (!scene || (fx & FX.FACE_OVER_SCENE));
  if (faceShown) {
    const P = lib.parts;
    const eyeOf = id => {
      const e = lib.eye[id];
      if (extra.blink && e && !e.flags.noblink && lib.ids.eye.closed !== undefined) return lib.eye[lib.ids.eye.closed];
      return e;
    };
    const bl = lib.brow[regs[REG.BROW_L]], br = lib.brow[regs[REG.BROW_R]];
    const el = eyeOf(regs[REG.EYE_L]), er = eyeOf(regs[REG.EYE_R]);
    const mo = lib.mouth[regs[REG.MOUTH]];
    if (bl) drawPose(scr, bl.recs, P.browL.x + fxX, P.browL.y + fxY + s('BROW_LY'));
    if (br) drawPose(scr, br.recsR, P.browR.x + fxX, P.browR.y + fxY + s('BROW_RY'));
    if (el) drawPose(scr, el.recs, P.eyeL.x + fxX + s('EYE_X'), P.eyeL.y + fxY + s('EYE_Y'));
    if (er) drawPose(scr, er.recsR, P.eyeR.x + fxX + s('EYE_X'), P.eyeR.y + fxY + s('EYE_Y'));
    if (mo) drawPose(scr, mo.recs, P.mouth.x + fxX, P.mouth.y + fxY + s('MOUTH_Y'));
  }
  for (const n of ['PROP1', 'PROP2', 'PROP3']) {
    const p = lib.prop[regs[REG[n]]];
    if (!p || !p.img.w) continue;
    if (p.flags.attach && !faceShown) continue;       // worn on the face: hidden whenever the face is
    const follow = p.flags.attach ? [fxX, fxY] : [0, 0];
    drawPose(scr, p.recs, s(n + '_X') + follow[0], s(n + '_Y') + follow[1]);
  }
  if (fx & FX.SNOW) {
    for (const f of [...(extra.snow || [])].reverse()) {     // the C64 draws its last flake first
      if (f.x < 0 || f.y < 0 || f.x >= PIX_W || f.y >= PIX_H) continue;
      const cell = (f.y >> 1) * CELLS_W + (f.x >> 1);
      if (scr.codes[cell]) continue;                 // only ever lands in an empty cell
      scr.codes[cell] = 3 << (6 - ((f.x & 1) + 2 * (f.y & 1)) * 2);
      scr.cols[cell] = 9;
    }
  }
  return { ...scr, ...colors };
}

/** Cells -> 80x50 C64 colour indices. */
export function cellsToPixels(scr) {
  const out = new Uint8Array(PIX_W * PIX_H);
  for (let cy = 0; cy < CELLS_H; cy++)
    for (let cx = 0; cx < CELLS_W; cx++) {
      const code = scr.codes[cy * CELLS_W + cx], col = scr.cols[cy * CELLS_W + cx] & 7;
      for (let q = 0; q < 4; q++) {
        const v = (code >> (6 - q * 2)) & 3;
        out[(cy * 2 + (q >> 1)) * PIX_W + cx * 2 + (q & 1)] = v === 0 ? scr.bg : v === 1 ? scr.a : v === 2 ? scr.b : col;
      }
    }
  return out;
}

/** 80x50 colour indices -> RGBA bytes, each chunky pixel drawn `scale` wide and tall. */
export function pixelsToRGBA(pix, scale = 1) {
  const w = PIX_W * scale, h = PIX_H * scale, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const rgb = C64_RGB[pix[Math.floor(y / scale) * PIX_W + Math.floor(x / scale)]];
      out.set([rgb[0], rgb[1], rgb[2], 255], (y * w + x) * 4);
    }
  return { data: out, width: w, height: h };
}
