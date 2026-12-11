// Watches the picture itself, frame by frame at real speed, for colours that are
// wrong for a moment. The engine test compares the C64's memory once it has come
// to rest; this one catches what a person would see on the monitor in between:
// a coloured drawing (the Santa hat) must never flash another colour while other
// things move, the face bobs, he sings, it snows or the scenery changes.
//   node tests/flicker.test.mjs [--pal]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vice, sleep } from '../cli/vice.mjs';
import { buildProject } from '../core/build.mjs';
import { ADDR } from '../core/registers.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const show = `0 expr santa
0 autoblink off
1.0 snow on
1.0-11.5 bob 0.4 1
1.0-11.5 sing Jin-gle bells jin-gle bells jin-gle all the way oh what fun it is to ride in a one horse o-pen sleigh
1.5-6.0 float 1 note 70 44 72 24
2.0-7.0 float 2 star 2 44 4 24
7.5 scene lights
7.5 faceover on
8.0-11.0 float 1 note 70 44 72 24
9.5 scene off
12 end
`;
const { errors, prg } = buildProject({ faces: [read('face/inque.face'), read('face/xmas.face')], scripts: [{ name: 'flicker', text: show }], engine: new Uint8Array(fs.readFileSync(path.join(root, 'c64/engine.prg'))) });
if (errors.length) { console.error(errors); process.exit(1); }
const out = path.join(root, 'dist/flicker-test.prg');
fs.writeFileSync(out, prg);

const pal = process.argv.includes('--pal');
const vice = await Vice.launch(out, { pal, warp: false, port: 6900 + Math.floor(Math.random() * 90) });
let failed = 0;
try {
  for (let i = 0; i < 300; i++) { await sleep(100); if ((await vice.peek(ADDR.SIG, 4)).toString() === 'INQ1') break; await vice.resume(); }
  const RED = 2;
  // red pixels in the top quarter of the picture: the hat (and, later, some of the lights)
  const hatRed = async () => { const s = await vice.screenshot(); let n = 0; for (let y = 0; y < 56; y++) for (let x = 0; x < s.width; x++) if (s.data[y * s.width + x] === RED) n++; return n; };
  await vice.poke(ADDR.TRIG, [1]);
  for (let i = 0; i < 12; i++) { await vice.resume(); await sleep(30); }
  const settled = await hatRed();
  if (settled < 500) { console.log(`FAIL  the hat is not on screen (${settled} red pixels)`); failed++; }
  let looked = 0, bad = 0, first = '';
  for (;;) {
    await vice.resume(); await sleep(18);
    const st = await vice.peek(ADDR.REG, 48);
    if (!(st[34] & 1)) break;
    const clock = st.readUIntLE(36, 3), red = await hatRed();
    looked++;
    if (red < settled * 0.9) { bad++; first ||= `at ${(clock / 1000).toFixed(2)} s only ${red} of ${settled} red pixels`; }
    if (looked > 3000) break;
  }
  if (looked < 100) { console.log(`FAIL  only ${looked} frames were looked at`); failed++; }
  if (bad) { console.log(`FAIL  the hat lost its colour in ${bad} of ${looked} frames (${first})`); failed++; }
  else console.log(`${pal ? 'PAL' : 'NTSC'}: looked at ${looked} frames of a busy show; the hat kept its colour in every one`);
} catch (e) {
  console.error('test run stopped:', e.message); failed++;
} finally {
  await vice.quit();
}
process.exit(failed ? 1 : 0);
