// C64 colour names, indices and display RGB (Colodore palette).
export const C64_COLORS = ['black', 'white', 'red', 'cyan', 'purple', 'green', 'blue', 'yellow',
  'orange', 'brown', 'lightred', 'darkgrey', 'grey', 'lightgreen', 'lightblue', 'lightgrey'];

export const C64_RGB = [
  [0x00, 0x00, 0x00], [0xff, 0xff, 0xff], [0x81, 0x33, 0x38], [0x75, 0xce, 0xc8],
  [0x8e, 0x3c, 0x97], [0x56, 0xac, 0x4d], [0x2e, 0x2c, 0x9b], [0xed, 0xf1, 0x71],
  [0x8e, 0x50, 0x29], [0x55, 0x38, 0x00], [0xc4, 0x6c, 0x71], [0x4a, 0x4a, 0x4a],
  [0x7b, 0x7b, 0x7b], [0xa9, 0xff, 0x9f], [0x70, 0x6d, 0xeb], [0xb2, 0xb2, 0xb2]];

const ALIASES = { gray: 'grey', darkgray: 'darkgrey', lightgray: 'lightgrey', violet: 'purple', pink: 'lightred', teal: 'cyan' };

/** Colour name or number -> 0..15, or -1 when it is not a C64 colour. */
export function colorIndex(value) {
  if (typeof value === 'number') return value >= 0 && value <= 15 ? value : -1;
  const s = String(value).trim().toLowerCase().replace(/[\s_-]/g, '');
  if (/^\d+$/.test(s)) return +s <= 15 ? +s : -1;
  return C64_COLORS.indexOf(ALIASES[s] || s);
}

// The screen is 40x25 character cells; every cell is 2x2 chunky pixels.
export const CELLS_W = 40, CELLS_H = 25, PIX_W = 80, PIX_H = 50;
