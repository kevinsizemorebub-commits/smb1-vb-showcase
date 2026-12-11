// Checks the real 6502 engine against the JavaScript model: pokes register
// states into the program running in VICE and compares the C64's screen
// memory, cell for cell, with what core/compose.mjs says it should be.
//   node tests/engine.test.mjs            (needs: vice, xvfb, the C64 ROMs)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vice, sleep } from '../cli/vice.mjs';
import { buildProject } from '../core/build.mjs';
import { compose } from '../core/compose.mjs';
import { REG, NREG, ADDR, FX } from '../core/registers.mjs';
import { regsAt } from '../core/showlang.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const labels = Object.fromEntries(read('c64/engine.lbl').split('\n').map(l => /^(\w+)\s*=\s*\$?([0-9a-f]+)/i.exec(l)).filter(Boolean).map(m => [m[1], parseInt(m[2], 16)]));

// A deterministic random source, so a failure can be repeated.
let seed = 12345;
const rnd = n => { seed = (seed * 1103515245 + 12345) >>> 0; return Math.floor((seed / 4294967296) * n); };

// Extra test drawings: a noisy scene (hard on the unpacker), a striped one, a coloured prop.
function testFace() {
  const ch = '.cpkwrtvgby';
  let noisy = 'scene noisy bg=blue a=white b=red border=green\n';
  for (let y = 0; y < 50; y += 2) {
    let r0 = '', r1 = '';
    for (let x = 0; x < 80; x += 2) {
      const extra = ch[3 + rnd(8)];
      const pick = () => (rnd(3) ? ch[rnd(3)] : extra);
      r0 += pick() + pick(); r1 += pick() + pick();
    }
    noisy += r0 + '\n' + r1 + '\n';
  }
  let stripes = 'scene stripes bg=black a=green b=red\n';
  for (let y = 0; y < 50; y++) stripes += (y % 8 < 2 ? 'r'.repeat(80) : y % 8 < 4 ? 'c'.repeat(40) + 'w'.repeat(40) : y < 30 ? '' : '.'.repeat(79) + 'y') + '\n';
  stripes = stripes.replace(/\n\n/g, '\n.\n').replace(/\n\n/g, '\n.\n');
  const blob = 'prop blob scale=1\n.rr.gg.\nrrwwggy\nrcwwpgy\n.bbbyy.\n..bcp..\n';
  const hat = 'prop sticker attach scale=2\nrrrr\nwccw\n.yy.\n';
  return [noisy, stripes, blob, hat].join('\n');
}

const faces = [read('face/inque.face')];
if (fs.existsSync(path.join(root, 'face/xmas.face'))) faces.push(read('face/xmas.face'));
faces.push(testFace());
const showA = `title test a
0 expr happy
0.5-2.5 sing Jin-gle bells, jin-gle bells, jin-gle all the way
1.0 blink
3 scene noisy
3.5 scene off
4 prop1 blob 10 10
4.2 snow on
5 expr surprised
`;
const showB = `loop on
0 mouth ah
0.2 mouth oh
0.4 mouth ee
0.6 end
`;
// A long, quiet show: nothing can wrap or end while the clock is being measured.
const showC = `0 mouth rest
600 mouth mm
`;
const engine = new Uint8Array(fs.readFileSync(path.join(root, 'c64/engine.prg')));
const { lib, shows, errors, blob, prg } = buildProject({ faces, scripts: [{ name: 'a', text: showA }, { name: 'b', text: showB }, { name: 'c', text: showC }], engine });
if (errors.length) { console.error(errors); process.exit(1); }
const out = path.join(root, 'dist/test.prg');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, prg);
console.log(`program ${prg.length} bytes, data ${blob.bytes.length}, free ${blob.free}`);

const pal = process.argv.includes('--pal');
const vice = await Vice.launch(out, { pal, port: 6510 + rnd(400) });
let failures = 0, checks = 0;
const fail = msg => { failures++; if (failures <= 12) console.log('FAIL  ' + msg); };

async function frames(n) {
  const start = (await vice.peek(ADDR.FRAME, 2)).readUInt16LE(0);
  for (let i = 0; i < 400; i++) {
    await vice.resume();
    await sleep(15);
    const now = (await vice.peek(ADDR.FRAME, 2)).readUInt16LE(0);
    if (((now - start) & 0xffff) >= n) return;
  }
  throw new Error('the C64 program is not running (frame counter stuck)');
}

// VICE always stops at the same point of a frame, which is where the program writes its
// colours. So only compare once the program is back in its idle loop: then the picture is final.
async function check(name) {
  checks++;
  for (let tries = 0; tries < 200; tries++) {
    const pc = await vice.pc();
    if (pc >= labels.main && pc < labels.main + 5) {
      const problem = await compare();
      if (problem) fail(`${name}: ${problem}`);
      return !problem;
    }
    await frames(1);
  }
  fail(`${name}: the program never came to rest`);
  return false;
}

async function compare() {
  const regs = new Uint8Array(await vice.peek(ADDR.REG, NREG));
  const d018 = (await vice.peek(0xd018))[0];
  const screen = await vice.peek(0xc000 + ((d018 >> 4) & 15) * 0x400, 1000);
  const colram = await vice.peek(0xd800, 1000);
  const vic = await vice.peek(0xd020, 4);
  const blink = (await vice.peek(labels.blink_on))[0] !== 0;
  const sx = await vice.peek(labels.snow_x, 24), sy = await vice.peek(labels.snow_y, 24);
  const want = compose(lib, regs, { blink, snow: [...sx].map((x, i) => ({ x, y: sy[i] })) });
  let bad = 0, first = '';
  for (let i = 0; i < 1000; i++) {
    const code = want.codes[i];
    const has3 = [0, 2, 4, 6].some(s => ((code >> s) & 3) === 3);
    if (screen[i] !== code || (has3 && (colram[i] & 15) !== want.cols[i])) {
      if (!bad) first = `cell ${i % 40},${Math.floor(i / 40)}: C64 has ${screen[i].toString(16)}/${(colram[i] & 15)} expected ${code.toString(16)}/${want.cols[i]}`;
      bad++;
    }
  }
  const colours = [vic[1] & 15, vic[2] & 15, vic[3] & 15, vic[0] & 15];
  const wantCol = [want.bg, want.a, want.b, want.border];
  if (colours.join() !== wantCol.join()) { bad++; first ||= `colours ${colours} expected ${wantCol}`; }
  return bad ? `${bad} differences, ${first}  regs=[${[...regs]}]` : '';
}

async function setRegs(changes) {
  for (const [reg, val] of Object.entries(changes)) await vice.poke(ADDR.REG + REG[reg], [val & 255]);
}

try {
  for (let i = 0; i < 200; i++) {
    await sleep(100);
    if ((await vice.peek(ADDR.SIG, 4)).toString('latin1') === 'INQ1') break;
    await vice.resume();
    if (i === 199) throw new Error('the program never started');
  }
  const flags = (await vice.peek(ADDR.FLAGS))[0];
  const std = (flags >> 4) & 3;
  console.log('video standard seen by the program:', ['PAL', 'NTSC', 'old NTSC'][std]);
  if (std !== (pal ? 0 : 1)) fail('wrong video standard detected');

  await setRegs({ FX: 0 });
  await frames(4);
  await check('power-on face');

  // every pose of every kind
  for (const [kind, regsOf] of [['mouth', ['MOUTH']], ['eye', ['EYE_L', 'EYE_R']], ['brow', ['BROW_L', 'BROW_R']]]) {
    for (let id = 0; id < lib[kind].length; id++) {
      await setRegs(Object.fromEntries(regsOf.map(r => [r, id])));
      await frames(3);
      await check(`${kind} ${lib[kind][id].name}`);
    }
  }
  // every scene, with and without the face on top
  for (let s = 1; s <= lib.scenes.length; s++) {
    await setRegs({ SCENE: s, FX: 0 }); await frames(4); await check(`scene ${lib.scenes[s - 1].name}`);
    await setRegs({ FX: FX.FACE_OVER_SCENE }); await frames(4); await check(`scene ${lib.scenes[s - 1].name} + face`);
  }
  await setRegs({ SCENE: 0, FX: 0 }); await frames(4); await check('back to the face');

  // random states: offsets that clip at every edge, props, scenes, colours, effects
  const span = n => rnd(2 * n + 1) - n;
  for (let n = 0; n < 150; n++) {
    const wild = n % 5 === 4;
    const r = {
      MOUTH: rnd(lib.mouth.length), EYE_L: rnd(lib.eye.length), EYE_R: rnd(lib.eye.length), BROW_L: rnd(lib.brow.length), BROW_R: rnd(lib.brow.length),
      FACE_X: span(wild ? 45 : 6), FACE_Y: span(wild ? 30 : 4), MOUTH_Y: span(3), EYE_X: span(4), EYE_Y: span(3), BROW_LY: span(3), BROW_RY: span(3),
      PROP1: rnd(lib.prop.length), PROP1_X: rnd(100) - 10, PROP1_Y: rnd(70) - 10,
      PROP2: rnd(2) ? rnd(lib.prop.length) : 0, PROP2_X: rnd(100) - 10, PROP2_Y: rnd(70) - 10,
      PROP3: rnd(3) ? 0 : rnd(lib.prop.length), PROP3_X: span(100), PROP3_Y: span(60),
      SCENE: rnd(4) ? 0 : 1 + rnd(lib.scenes.length),
      FX: (rnd(4) ? 0 : FX.HIDE_FACE) | (rnd(2) ? FX.FACE_OVER_SCENE : 0) | (rnd(6) ? 0 : FX.SNOW),
      COL_BG: rnd(16), COL_A: rnd(16), COL_B: rnd(16), BORDER: rnd(16),
    };
    await vice.poke(ADDR.REG, Object.keys(REG).map(k => r[k] & 255));
    await frames(4);
    await check(`random state ${n}`);
  }
  // values that point past the tables must be ignored, not drawn as garbage
  await vice.poke(ADDR.REG, Object.keys(REG).map(k => (['MOUTH', 'EYE_L', 'EYE_R', 'BROW_L', 'BROW_R', 'PROP1', 'PROP2', 'SCENE'].includes(k) ? 250 : 0)));
  await frames(4); await check('out-of-range pose numbers');

  // automatic blink: within 8 seconds the closed pose must have been swapped in at least once
  await vice.poke(ADDR.REG, [...regsAt([], 0, lib)]);
  await setRegs({ FX: FX.AUTOBLINK });
  let blinked = false;
  for (let i = 0; i < 240 && !blinked; i++) {
    await frames(2);
    if ((await vice.peek(labels.blink_on))[0]) { blinked = true; if (!await check('automatic blink')) break; }
  }
  if (!blinked) fail('automatic blink never happened');
  await setRegs({ FX: 0 });

  // a stored show: play it to the end and compare the registers with the compiled events
  const frameMs = pal ? 19.9503 : 16.71511;
  await vice.poke(ADDR.TRIG, [1]);
  await frames(3);
  if (!((await vice.peek(ADDR.FLAGS))[0] & 1)) fail('show 1 did not start');
  const first = await vice.peek(ADDR.REG, 48);
  const f0 = first.readUInt16LE(32), t0 = first.readUIntLE(36, 3);
  let lastT = t0, lastF = f0, mid = 0;
  for (let i = 0; i < 2000; i++) {
    await frames(7);
    const st = await vice.peek(ADDR.REG, 48);
    if (!(st[34] & 1)) break;
    const t = st.readUIntLE(36, 3);
    lastT = t; lastF = st.readUInt16LE(32);
    // registers during the show = the compiled show at that moment (allow one frame of lag)
    const now = [...st.subarray(0, NREG)].join();
    const ok = [t, t - frameMs, t + frameMs].some(tt => [...regsAt(shows[0].events, tt, lib)].join() === now);
    if (!ok) fail(`show registers at ${t} ms: [${now}] expected [${[...regsAt(shows[0].events, t, lib)]}]`);
    checks++; mid++;
    if (i === 1999) fail('show 1 never ended');
  }
  void lastT; void lastF; void f0; void t0;
  console.log(`show 1: ${mid} samples compared while it played`);
  const endRegs = [...await vice.peek(ADDR.REG, NREG)].join();
  if (endRegs !== [...regsAt(shows[0].events, 1e9, lib)].join()) fail(`show 1 end state: [${endRegs}]`);
  await check('after show 1');

  // The show clock is counted in the interrupt: one frame's worth of milliseconds per frame.
  // Measured on the long show, where nothing wraps, so the two readings must agree exactly.
  await vice.poke(ADDR.TRIG, [3]);
  await frames(2);
  const clock = async () => { const n = await vice.peek(labels.now, 5), f = (await vice.peek(ADDR.FRAME, 2)).readUInt16LE(0); return [n.readUIntLE(2, 3) + n.readUInt16LE(0) / 65536, f]; };
  const [c0, fa] = await clock();
  await frames(5);
  const [c1, fb] = await clock();
  const rate = (c1 - c0) / ((fb - fa) & 0xffff);
  console.log(`show clock: ${rate.toFixed(5)} ms per frame (a real ${pal ? 'PAL' : 'NTSC'} C64: ${frameMs})`);
  if (!(Math.abs(rate - frameMs) < 0.001)) fail(`the show clock runs at the wrong speed: ${rate} ms per frame`);
  checks++;
  // the looping show keeps going round
  await vice.poke(ADDR.TRIG, [2]);
  await frames(2);
  const b = await vice.peek(ADDR.REG, 48);
  // it comes round at its "end" time (0.6 s), not just after its last change (0.4 s)
  let latest = 0;
  for (let i = 0; i < 80; i++) { await frames(1); latest = Math.max(latest, (await vice.peek(ADDR.REG, 48)).readUIntLE(36, 3)); }
  if (latest <= 520 || latest > 600 + 2 * frameMs) fail(`the looping show comes round at the wrong time: clock reached ${latest} ms of 600`);
  checks++;
  await frames(600);
  if (!(b[34] & 1)) fail('the looping show stopped');
  if (b[35] !== 2) fail('show number is wrong');
  if (![lib.ids.mouth.ah, lib.ids.mouth.oh, lib.ids.mouth.ee].includes(b[0])) fail('looping show: unexpected mouth');
  // seek: start show 1 at 4.5 s; everything before must be applied at once
  await vice.poke(ADDR.SEEK, [4500 & 255, 4500 >> 8, 0]);
  await vice.poke(ADDR.TRIG, [0x11]);
  await frames(3);
  const s = await vice.peek(ADDR.REG, 48);
  const st = s.readUIntLE(36, 3);
  if (st < 4500 || st > 5200) fail(`seek: clock is ${st}`);
  if (![st, st - frameMs, st + frameMs].some(tt => [...regsAt(shows[0].events, tt, lib)].join() === [...s.subarray(0, NREG)].join())) fail('seek: registers do not match the show at that time');
  await check('after seek');
  // clock rate over 600 frames of the looping show is covered by show 1's samples; measure it directly too
  await vice.poke(ADDR.TRIG, [0]);
  await frames(2);
  if ((await vice.peek(ADDR.FLAGS))[0] & 1) fail('stop did not stop the show');

  // control port 1 fire = external start for show 1. Pull the fire line low the way a
  // closed contact would: it then reads low whatever keyboard column is selected.
  await vice.poke(0xdc03, [0x10]); await vice.poke(0xdc01, [0xef]);
  await frames(3);
  if (!((await vice.peek(ADDR.FLAGS))[0] & 1)) fail('fire on control port 1 did not start show 1');
  if ((await vice.peek(ADDR.SHOW))[0] !== 1) fail('fire on control port 1 started the wrong show');
  await vice.poke(0xdc01, [0xff]); await vice.poke(0xdc03, [0]);
  await frames(2);
  await vice.poke(ADDR.TRIG, [0x20]);
  await frames(2);

  console.log(failures ? `\n${failures} FAILED of ${checks} checks` : `\nall ${checks} checks passed`);
} catch (e) {
  console.error('test run stopped:', e.message);
  failures++;
} finally {
  await vice.quit();
}
process.exit(failures ? 1 : 0);
