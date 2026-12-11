// The face is a block of one-byte registers in C64 memory. Whatever writes them
// (the C64 keyboard, a show playing on the C64, or a computer over the TeensyROM)
// the engine simply draws what they say. Keep this file and c64/engine.asm in step.
export const REG_BASE = 0x0340;

export const REG_NAMES = [
  'MOUTH', 'EYE_L', 'EYE_R', 'BROW_L', 'BROW_R',
  'FACE_X', 'FACE_Y', 'MOUTH_Y', 'EYE_X', 'EYE_Y', 'BROW_LY', 'BROW_RY',
  'PROP1', 'PROP1_X', 'PROP1_Y', 'PROP2', 'PROP2_X', 'PROP2_Y', 'PROP3', 'PROP3_X', 'PROP3_Y',
  'SCENE', 'FX', 'COL_BG', 'COL_A', 'COL_B', 'BORDER'];

export const REG = Object.fromEntries(REG_NAMES.map((n, i) => [n, i]));
export const NREG = REG_NAMES.length;            // 27

// Registers holding a signed offset in chunky pixels (two's complement on the C64).
export const SIGNED = new Set(['FACE_X', 'FACE_Y', 'MOUTH_Y', 'EYE_X', 'EYE_Y', 'BROW_LY', 'BROW_RY',
  'PROP1_X', 'PROP1_Y', 'PROP2_X', 'PROP2_Y', 'PROP3_X', 'PROP3_Y'].map(n => REG[n]));

export const FX = { SNOW: 1, AUTOBLINK: 2, HIDE_FACE: 4, FACE_OVER_SCENE: 8 };

// Control and status bytes that follow the registers.
export const ADDR = {
  REG: REG_BASE,
  TRIG: REG_BASE + 27,      // change it to start/stop a show: low nibble = show number, 0 = stop
  SEEK: REG_BASE + 28,      // 3 bytes, ms: where the next started show begins
  FRAME: REG_BASE + 32,     // 2 bytes, free-running frame counter (written by the C64)
  FLAGS: REG_BASE + 34,     // bit0 = a show is playing, bits 4-5 = 0 PAL, 1 NTSC, 2 old NTSC
  SHOW: REG_BASE + 35,      // number of the playing show
  TIME: REG_BASE + 36,      // 3 bytes, ms into the playing show
  SIG: REG_BASE + 40,       // "INQ1"
};
export const SIGNATURE = 'INQ1';

export const toByte = v => ((Math.round(v) % 256) + 256) % 256;
export const toSigned = b => (b & 0x80) ? b - 256 : b;
