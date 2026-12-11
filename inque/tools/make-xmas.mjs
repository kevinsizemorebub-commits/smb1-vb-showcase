// Draws the Christmas props and scenes and writes them to face/xmas.face.
//   node tools/make-xmas.mjs
// The result is ordinary .face text: tweak it by hand or in the studio's pixel
// editor afterwards (running this again overwrites those tweaks).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drawText, textWidth } from '../core/font.mjs';

const EXTRA = 'kwrtvgby';

class Canvas {
  constructor(w = 80, h = 50) { this.w = w; this.h = h; this.px = Array.from({ length: h }, () => Array(w).fill('.')); }
  set(x, y, ch) { x = Math.round(x); y = Math.round(y); if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y][x] = ch; }
  get(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.px[y][x] : '.'; }
  rect(x0, y0, x1, y1, ch) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, ch); }
  disc(cx, cy, rx, ry, ch) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++)
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0) this.set(x, y, ch);
  }
  line(x0, y0, x1, y1, ch) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= n; i++) this.set(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, ch);
  }
  tri(cx, y0, y1, half0, half1, ch) {
    for (let y = y0; y <= y1; y++) {
      const half = half0 + (half1 - half0) * (y - y0) / Math.max(1, y1 - y0);
      for (let x = Math.ceil(cx - half); x <= Math.floor(cx + half); x++) this.set(x, y, ch);
    }
  }
  text(str, y, scale, colour, x = null) {
    const x0 = x ?? Math.floor((this.w - textWidth(str, scale)) / 4) * 2;
    drawText(str, x0, y, scale, (px, py, i) => this.set(px, py, typeof colour === 'function' ? colour(i) : colour));
  }
  art(rows, x0, y0) { rows.forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== '.' && ch !== ' ') this.set(x0 + x, y0 + y, ch); })); }
  /** A C64 character cell (2x2 pixels) can hold one extra colour: repaint any others to the commonest. */
  settle(ax = 0, ay = 0) {
    for (let cy = -ay; cy < this.h; cy += 2)
      for (let cx = -ax; cx < this.w; cx += 2) {
        const cells = [[cx, cy], [cx + 1, cy], [cx, cy + 1], [cx + 1, cy + 1]].filter(([x, y]) => EXTRA.includes(this.get(x, y)));
        if (cells.length < 2) continue;
        const count = {};
        for (const [x, y] of cells) count[this.get(x, y)] = (count[this.get(x, y)] || 0) + 1;
        const best = Object.keys(count).sort((p, q) => count[q] - count[p])[0];
        for (const [x, y] of cells) this.set(x, y, best);
      }
    return this;
  }
  rows() { return this.px.map(r => r.join('').replace(/\.+$/, '') || '.'); }
}

// A repeatable "random", so the file comes out the same every time.
let seed = 2026;
const rnd = n => { seed = (seed * 1103515245 + 12345) >>> 0; return Math.floor((seed / 4294967296) * n); };

const out = [];
const emit = (head, canvas, note) => { if (note) out.push('# ' + note); out.push(head, ...canvas.settle().rows(), ''); };

out.push(
  '# Christmas props and scenes for INQUE.',
  '# Made by tools/make-xmas.mjs - edit freely, but running that tool again replaces this file.',
  '#',
  '# Drawing letters:  . empty   c colour A   p colour B',
  '#                   k black  w white  r red  t cyan  v purple  g green  b blue  y yellow',
  '# One 2x2 block of pixels can only hold ONE of the letters in the second row.',
  '');

// ---------------------------------------------------------------- props
const prop = (name, rows, opts = '') => { out.push(`prop ${name} scale=1${opts ? ' ' + opts : ''}`, ...rows, ''); };

prop('flake', [
  '....ww....',
  '.ww.ww.ww.',
  '.ww.ww.ww.',
  '...wwww...',
  'wwwwwwwwww',
  'wwwwwwwwww',
  '...wwww...',
  '.ww.ww.ww.',
  '.ww.ww.ww.',
  '....ww....']);
prop('holly', [
  '..gggg....gggg..',
  'gggggggggggggggg',
  'gggggggggggggggg',
  '..ggggggrrgggg..',
  '..ggggrrrrrrgg..',
  '....ggrrrrrr....',
  '....ggggrrgg....',
  '......gggg......']);
prop('gift', [
  '..yy....yy..',
  '..yyyyyyyy..',
  '....yyyy....',
  'rrrrrryyrrrr',
  'rrrrrryyrrrr',
  'yyyyyyyyyyyy',
  'yyyyyyyyyyyy',
  'rrrrrryyrrrr',
  'rrrrrryyrrrr',
  'rrrrrryyrrrr',
  'rrrrrryyrrrr']);
prop('cane', [
  '..rrwwrr..',
  '..rrwwrr..',
  'ww......ww',
  'ww......ww',
  'rr......rr',
  'rr........',
  'ww........',
  'ww........',
  'rr........',
  'rr........',
  'ww........',
  'ww........',
  'rr........',
  'rr........']);
prop('bell', [
  '....rrrr....',
  '..rrrrrrrr..',
  '....yyyy....',
  '..yyyyyyyy..',
  '..yyyyyyyy..',
  '..yyyyyyyy..',
  '..yyyyyyyy..',
  'yyyyyyyyyyyy',
  'yyyyyyyyyyyy',
  '....wwww....',
  '....wwww....']);
prop('minitree', [
  '......yy......',
  '......yy......',
  '....gggggg....',
  '....gggggg....',
  '..gggggggggg..',
  '..ggrrgggggg..',
  '..gggggggggg..',
  '..gggggggggg..',
  'gggggggggggggg',
  'ggggggggyygggg',
  'gggggggggggggg',
  'gggggggggggggg',
  '......rr......',
  '......rr......']);
prop('ornament', [
  '....yy....',
  '....yy....',
  '..rrrrrr..',
  '..rrrrrr..',
  'rrwwrrrrrr',
  'rrwwrrrrrr',
  'rrrrrrrrrr',
  'rrrrrrrrrr',
  '..rrrrrr..',
  '..rrrrrr..']);
prop('candle', [
  '..yy..',
  '..yy..',
  '..yy..',
  '..ww..',
  'rrrrrr',
  'rrrrrr',
  'rrrrrr',
  'rrrrrr',
  'rrrrrr',
  'rrrrrr',
  'rrrrrr',
  'rrrrrr']);

// A Santa hat that sits on top of the face. Use with:  expr santa
// Kept low and wide so the brows stay in view underneath it and the mouth still fits on the screen.
{
  const c = new Canvas(48, 7);
  [[13, 31], [10, 35], [7, 38], [4, 40]].forEach(([l, r], y) => c.rect(l, y, r, y, 'r'));   // the red cap
  c.rect(32, 0, 40, 1, 'r'); c.rect(38, 1, 44, 3, 'r');                                      // its tip, flopping to the right
  c.rect(1, 4, 39, 6, 'w');                                                                  // fur band
  c.set(1, 4, '.'); c.set(1, 6, '.'); c.set(39, 4, '.'); c.set(39, 6, '.');
  c.rect(42, 4, 46, 6, 'w'); c.set(42, 4, '.'); c.set(46, 4, '.'); c.set(42, 6, '.'); c.set(46, 6, '.');   // bobble
  out.push('# The Santa hat follows the face ("attach"). expr santa puts it on, expr nohat takes it off.');
  out.push('prop santahat scale=1 attach', ...c.settle().rows(), '');
}

// ---------------------------------------------------------------- full-screen scenes
{ // Christmas tree at night
  const c = new Canvas();
  for (let i = 0; i < 26; i++) { const x = rnd(40) * 2, y = rnd(20) * 2; if (Math.abs(x - 40) > 14 + y / 2) c.set(x, y, i % 3 ? 'w' : 'y'); }
  c.rect(0, 44, 79, 49, 'w');
  for (let x = 0; x < 80; x += 2) if ((x * 7) % 11 < 5) c.rect(x, 42, x + 1, 43, 'w');
  c.rect(37, 38, 42, 44, 'p');
  c.tri(39.5, 6, 17, 0.5, 9.5, 'c'); c.tri(39.5, 14, 28, 4.5, 15.5, 'c'); c.tri(39.5, 24, 39, 8.5, 21.5, 'c');
  c.rect(38, 2, 41, 5, 'y'); c.rect(36, 3, 43, 4, 'y'); c.rect(39, 0, 40, 6, 'y');
  const balls = [[38, 10, 'r'], [42, 14, 'y'], [34, 16, 'w'], [44, 20, 'r'], [36, 22, 'y'], [30, 26, 'r'], [40, 26, 'w'], [48, 26, 'y'],
    [26, 32, 'y'], [34, 32, 'r'], [42, 32, 'y'], [50, 32, 'r'], [22, 36, 'r'], [30, 36, 'w'], [38, 36, 'r'], [46, 36, 'w'], [54, 36, 'y']];
  for (const [x, y, ch] of balls) c.rect(x, y, x + 1, y + 1, ch);
  c.rect(10, 38, 19, 43, 'r'); c.rect(14, 38, 15, 43, 'y'); c.rect(10, 40, 19, 41, 'y');     // presents
  c.rect(58, 36, 69, 43, 'y'); c.rect(62, 36, 65, 43, 'r'); c.rect(58, 38, 69, 39, 'r');
  emit('scene tree bg=blue a=green b=brown', c, 'A decorated tree on a snowy night.');
}
{ // snowman
  const c = new Canvas();
  for (let i = 0; i < 30; i++) c.set(rnd(40) * 2 + (i & 1), rnd(21) * 2, 'c');
  c.rect(0, 42, 79, 49, 'c');
  c.disc(40, 34, 10.5, 9.5, 'c'); c.disc(40, 21.5, 7.5, 6.5, 'c'); c.disc(40, 10.5, 5.5, 5, 'c');
  c.rect(36, 0, 43, 3, 'k'); c.rect(36, 2, 43, 3, 'r'); c.rect(32, 4, 47, 5, 'k');           // top hat
  c.rect(38, 8, 39, 9, 'k'); c.rect(42, 8, 43, 9, 'k');                                       // eyes
  c.rect(40, 10, 45, 11, 'p');                                                                // carrot
  for (const x of [36, 38, 40, 42, 44]) c.set(x, x === 40 ? 13 : 12, 'k');                    // smile
  c.rect(34, 14, 47, 15, 'r'); c.rect(44, 16, 47, 21, 'r');                                   // scarf
  for (const y of [20, 24, 30, 34]) c.rect(40, y, 41, y + 1, 'k');                            // buttons
  c.line(32, 20, 22, 12, 'p'); c.line(24, 14, 20, 16, 'p'); c.line(48, 20, 58, 12, 'p'); c.line(56, 14, 60, 16, 'p');
  emit('scene snowman bg=blue a=white b=orange', c, 'A snowman.');
}
{ // big present
  const c = new Canvas();
  for (let i = 0; i < 14; i++) { const x = rnd(40) * 2, y = rnd(25) * 2; if (x < 14 || x > 64) { c.set(x, y, 'w'); c.set(x + 1, y + 1, 'w'); } }
  c.rect(20, 20, 59, 45, 'c'); c.rect(16, 14, 63, 21, 'c');
  c.rect(16, 20, 63, 21, 'p');                                                                // lid shadow
  c.rect(36, 14, 43, 45, 'y'); c.rect(20, 30, 59, 33, 'y');
  c.disc(31.5, 8, 7.5, 5.5, 'y'); c.disc(31.5, 8, 4, 2.5, '.'); c.disc(47.5, 8, 7.5, 5.5, 'y'); c.disc(47.5, 8, 4, 2.5, '.');
  c.rect(37, 6, 42, 13, 'y');
  emit('scene present bg=black a=red b=brown', c, 'A big wrapped present.');
}
{ // MERRY CHRISTMAS
  const c = new Canvas();
  for (let x = 2; x < 78; x += 6) { c.rect(x, 0, x + 1, 1, 'g'); c.rect(x + 2, 0, x + 5, 1, 'g'); c.rect(x + 2, 2, x + 3, 4, 'rywt'[(x / 6 | 0) % 4]); }
  c.text('MERRY', 8, 3, i => 'rg'[i % 2]);
  c.text('CHRISTMAS', 27, 2, i => 'gr'[i % 2]);
  for (const [x, flip] of [[2, 1], [62, -1]]) {                                              // holly at the bottom corners
    c.disc(x + 4, 44, 4.5, 2.6, 'g'); c.disc(x + 11, 44, 4.5, 2.6, 'g');
    c.rect(x + 6, 40, x + 9, 43, 'r'); void flip;
  }
  for (let i = 0; i < 12; i++) c.set(18 + rnd(22) * 2, 40 + rnd(5) * 2, 'w');
  emit('scene merry bg=black', c, 'The words MERRY CHRISTMAS.');
}
{ // HO HO HO
  const c = new Canvas();
  c.text('HO', 2, 4, 'w', 2); c.text('HO', 16, 4, 'y', 26); c.text('HO', 30, 4, 'w', 50);
  for (let i = 0; i < 16; i++) { const x = rnd(40) * 2, y = rnd(25) * 2; if (c.get(x, y) === '.' && c.get(x + 1, y) === '.') c.set(x, y, 'w'); }
  emit('scene hohoho bg=red border=red', c, 'HO HO HO.');
}
{ // a starry night with one big star
  const c = new Canvas();
  for (let i = 0; i < 40; i++) c.set(rnd(40) * 2, rnd(18) * 2, i % 4 ? 'w' : 'y');
  c.rect(38, 4, 41, 23, 'y'); c.rect(30, 12, 49, 15, 'y'); c.rect(36, 10, 43, 17, 'y'); c.rect(39, 0, 40, 29, 'y'); c.rect(26, 13, 53, 14, 'y');
  for (let x = 0; x < 80; x++) { const h = 40 + Math.round(3 * Math.sin(x / 9) + 2 * Math.sin(x / 4 + 1)); c.rect(x, h, x, 49, 'w'); }
  c.tri(12, 30, 41, 0.5, 5.5, 'c'); c.tri(66, 28, 41, 0.5, 6.5, 'c'); c.tri(24, 34, 42, 0.5, 4, 'c');
  emit('scene starnight bg=blue a=green', c, 'A big star over snowy hills.');
}

// ---------------------------------------------------------------- scenes that go AROUND the face
out.push('# The next scenes leave the middle empty. Use them with the face on top:',
  '#     scene lights      then      faceover on', '');
{ // string of lights
  const c = new Canvas();
  for (let x = 0; x < 80; x += 2) c.rect(x, (x / 2) % 4 < 2 ? 0 : 1, x + 1, (x / 2) % 4 < 2 ? 0 : 1, 'g');
  let n = 0;
  for (let x = 4; x < 78; x += 8) { c.rect(x, 2, x + 1, 3, 'rywb'[n++ % 4]); }
  for (let y = 8; y < 46; y += 8) { c.rect(0, y, 1, y + 3, 'rywb'[n++ % 4]); c.rect(78, y, 79, y + 3, 'rywb'[n++ % 4]); }
  emit('scene lights', c, 'Fairy lights round the edge.');
}
{ // holly corners
  const c = new Canvas();
  const sprig = (x, y) => { c.disc(x + 3.5, y + 2, 4, 2.4, 'g'); c.disc(x + 10.5, y + 2, 4, 2.4, 'g'); c.rect(x + 6, y + 2, x + 7, y + 5, 'r'); c.rect(x + 4, y + 4, x + 9, y + 5, 'r'); };
  sprig(0, 0); sprig(66, 0);
  for (let x = 0; x < 80; x += 2) { const h = 47 + ((x * 5) % 7 < 3 ? 0 : 1); c.rect(x, h, x + 1, 49, 'w'); }
  emit('scene holly', c, 'Holly in the top corners, snow along the bottom.');
}
{ // candy-stripe frame
  const c = new Canvas();
  for (let i = 0; i < 40; i++) {
    const ch = (i >> 1) % 2 ? 'r' : 'w';
    c.rect(i * 2, 0, i * 2 + 1, 1, ch); c.rect(i * 2, 48, i * 2 + 1, 49, ch);
  }
  for (let j = 1; j < 24; j++) {
    const ch = (j >> 1) % 2 ? 'r' : 'w';
    c.rect(0, j * 2, 1, j * 2 + 1, ch); c.rect(78, j * 2, 79, j * 2 + 1, ch);
  }
  emit('scene candy', c, 'A candy-cane striped frame.');
}

// ---------------------------------------------------------------- expressions and keys
out.push(
  '# Santa hat on / off. The face moves down a little to make room.',
  'expr santa face=0,3 prop3=santahat,16,-3',
  'expr nohat face=0,0 prop3=off',
  '',
  '# C64 keys for the Christmas extras (the rest are in inque.face).',
  'key Y expr=santa',
  'key U expr=nohat',
  'key O faceover=toggle',
  '');

const file = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'face/xmas.face');
fs.writeFileSync(file, out.join('\n'));
console.log('wrote', file, out.length, 'lines');
