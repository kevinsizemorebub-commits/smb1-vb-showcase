// The shows in shows/: do they read cleanly, fit in the C64, and does the real
// program play the long one exactly as written?
//   node tests/shows.test.mjs            (run "npm run build" first; needs vice and xvfb)
//   node tests/shows.test.mjs --quick    only the checks that need no emulator
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vice, sleep } from '../cli/vice.mjs';
import { buildProject } from '../core/build.mjs';
import { compileShow, regsAt } from '../core/showlang.mjs';
import { REG, NREG, ADDR } from '../core/registers.mjs';
import { lipsLines, readWords, phrasesOf } from '../tools/words-to-lips.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let failures = 0, checks = 0;
const ok = (what, pass, detail = '') => { checks++; if (!pass) { failures++; console.log(`FAIL  ${what}${detail ? ': ' + detail : ''}`); } };

const faceNames = fs.readdirSync(path.join(root, 'face')).filter(f => f.endsWith('.face')).sort((a, b) => (a === 'inque.face' ? -1 : b === 'inque.face' ? 1 : a.localeCompare(b)));
const showNames = fs.readdirSync(path.join(root, 'shows')).filter(f => f.endsWith('.show')).sort();
const engine = new Uint8Array(fs.readFileSync(path.join(root, 'c64/engine.prg')));
const project = buildProject({ faces: faceNames.map(f => read('face/' + f)), scripts: showNames.map(f => ({ name: f, text: read('shows/' + f) })), engine });
const { lib, shows } = project;

// every show reads cleanly and the lot fits
ok('the shows have no problem lines', project.errors.length === 0, JSON.stringify(project.errors.slice(0, 5)));
ok('the program fits in the C64', project.blob && project.blob.free > 0, `free ${project.blob?.free}`);
ok('there are no more than 15 shows', shows.length <= 15);
const mouthName = Object.fromEntries(Object.entries(lib.ids.mouth).map(([k, v]) => [v, k]));

// "lips": exact shapes, one after another, then back to what the mouth was
{
  const mouths = text => { const c = compileShow(text, lib); return { errors: c.errors, m: c.events.filter(e => e.reg === REG.MOUTH && e.t > 0).map(e => `${e.t}:${mouthName[e.val]}`).join(' ') }; };
  let r = mouths('0 mouth smile\n1.00 lips ah:0.2 ee:0.15 -:0.1 oh:0.4\n');
  ok('lips plays its shapes in order', r.m === '1000:ah 1200:ee 1350:rest 1450:oh 1850:smile', r.m);
  r = mouths('0 mouth smile\n2.0-3.0 lips mm:0.1 big:0.4\n');
  ok('lips stretches to a time range', r.m === '2000:mm 2200:big 3000:smile', r.m);
  r = mouths('1 lips ah:0.2 zz:0.1\n');
  ok('lips names a mouth shape that does not exist', r.errors.length === 1 && /zz/.test(r.errors[0].message));
  r = mouths('1 lips ah\n');
  ok('lips asks for a length', r.errors.length === 1);
}

// timed words -> lips lines that compile and keep to the words' times
{
  const words = readWords({ words: [
    { text: 'Jingle', start: 1.0, end: 1.5 }, { text: 'bells,', start: 1.55, end: 2.2 },
    { text: 'jingle', start: 3.0, end: 3.5 }, { text: 'all', start: 3.52, end: 3.9 }, { text: 'the', start: 3.95, end: 4.1 }, { text: 'way.', start: 4.15, end: 5.6 }] });
  const phrases = phrasesOf(words);
  ok('a pause starts a new phrase', phrases.length === 2, String(phrases.length));
  const lines = phrases.flatMap(p => lipsLines(p, { lead: 0.08 }));
  ok('a lips line is written for each phrase', lines.length === 2 && lines.every(l => /^\d+:\d\d\.\d\d  lips /.test(l.text)), JSON.stringify(lines));
  ok('each line starts just ahead of its first word', lines[0].t0 === 920 && lines[1].t0 === 2920, `${lines[0].t0} ${lines[1].t0}`);
  ok('each line ends with its last word', lines[0].t1 === 2200 && lines[1].t1 === 5600, `${lines[0].t1} ${lines[1].t1}`);
  const c = compileShow(lines.map(l => l.text).join('\n') + '\n', lib);
  ok('those lines are valid show script', c.errors.length === 0, JSON.stringify(c.errors));
  ok('no words are written into the script', !/jingle|bells|way/i.test(lines.map(l => l.text).join(' ')));
}

// the song: he sings every line of both verses and sings along in the choruses; the backing singers' answers are not his
const song = shows[0];
{
  const closed = new Set([lib.ids.mouth.rest, lib.ids.mouth.smile, lib.ids.mouth.grin, lib.ids.mouth.mm]);
  const openShare = (a, b) => { let open = 0, n = 0; for (let t = a * 1000; t < b * 1000; t += 50) { n++; if (!closed.has(regsAt(song.events, t, lib)[REG.MOUTH])) open++; } return open / n; };
  const share = (a, b) => openShare(a, b).toFixed(2);
  ok('show 1 is the song', /extraordinary/i.test(showNames[0]) && Math.abs(song.duration - 222000) < 1000, `${showNames[0]} ${song.duration}`);
  ok('he sings the first half of the opening verse', openShare(9, 23) > 0.6, share(9, 23));
  ok('he sings the second half of the opening verse too', openShare(24, 39) > 0.6, share(24, 39));
  ok('he sings the chorus', openShare(40, 67) > 0.6, share(40, 67));
  ok('he sings the first half of verse 2', openShare(73.2, 87.4) > 0.6, share(73.2, 87.4));
  ok('he sings the second half of verse 2 too', openShare(88, 103.5) > 0.6, share(88, 103.5));
  ok('he sings the bridge', openShare(133.8, 147.4) > 0.6, share(133.8, 147.4));
  ok("his mouth stays shut for the backing singers' answer lines", openShare(109.7, 110.9) === 0 && openShare(116.6, 118.2) === 0, `${share(109.7, 110.9)} ${share(116.6, 118.2)}`);
  ok('his mouth is shut before he starts and in the break', openShare(0, 8.7) === 0 && openShare(68, 72.9) === 0, `${share(0, 8.7)} ${share(68, 72.9)}`);
  ok('he turns to Barbara for the lines he sings to her', [28000, 37000, 100000].every(t => regsAt(song.events, t, lib)[REG.EYE_X] > 0));
  ok('he faces front for the chorus', regsAt(song.events, 42000, lib)[REG.EYE_X] === 0);
  ok('it ends on the Christmas card', regsAt(song.events, 1e9, lib)[REG.SCENE] === lib.ids.scene.merry);
}

if (process.argv.includes('--quick')) {
  console.log(failures ? `${failures} of ${checks} checks FAILED` : `all ${checks} show checks passed (emulator part skipped)`);
  process.exit(failures ? 1 : 0);
}

// ---------------------------------------------------------------- on the (emulated) C64
const prg = path.join(root, 'dist/inque.prg');
if (!fs.existsSync(prg) || Buffer.compare(fs.readFileSync(prg), Buffer.from(project.prg))) { console.error('dist/inque.prg is missing or out of date: run "npm run build" first'); process.exit(1); }
const pal = process.argv.includes('--pal');
const frameMs = pal ? 19.9503 : 16.71511;
const vice = await Vice.launch(prg, { pal, port: 7100 + Math.floor(Math.random() * 300) });
async function frames(n) {
  const start = (await vice.peek(ADDR.FRAME, 2)).readUInt16LE(0);
  for (let i = 0; i < 600; i++) {
    await vice.resume();
    await sleep(15);
    if ((((await vice.peek(ADDR.FRAME, 2)).readUInt16LE(0) - start) & 0xffff) >= n) return;
  }
  throw new Error('the C64 program is not running (frame counter stuck)');
}
try {
  for (let i = 0; i < 300 && (await vice.peek(ADDR.SIG, 4)).toString() !== 'INQ1'; i++) { await vice.resume(); await sleep(50); }
  // Start the song at several points (the way "start --from" does) and watch a stretch of each.
  let samples = 0, trig = 0x01;
  for (const from of [0, 38, 100, 131, 172, 208]) {
    const ms = from * 1000;
    await vice.poke(ADDR.SEEK, [ms & 255, (ms >> 8) & 255, ms >> 16]);
    trig ^= 0x10;                                                   // the same show again: change a high bit so it counts as a new cue
    await vice.poke(ADDR.TRIG, [trig]);
    await frames(3);
    let st = await vice.peek(ADDR.REG, 48);
    ok(`the song starts from ${from} s`, (st[34] & 1) === 1 && st[35] === 1 && st.readUIntLE(36, 3) >= ms && st.readUIntLE(36, 3) < ms + 1500, `flags ${st[34]} show ${st[35]} clock ${st.readUIntLE(36, 3)}`);
    for (let i = 0; i < 70; i++) {
      await frames(5);
      st = await vice.peek(ADDR.REG, 48);
      if (!(st[34] & 1)) break;
      const t = st.readUIntLE(36, 3), now = [...st.subarray(0, NREG)].join();
      const match = [t, t - frameMs, t + frameMs].some(tt => [...regsAt(song.events, tt, lib)].join() === now);
      ok(`registers at ${(t / 1000).toFixed(2)} s`, match, `C64 [${now}] script [${[...regsAt(song.events, t, lib)]}]`);
      samples++;
    }
  }
  // the last start (208 s) runs on to the end
  let ended = false;
  for (let i = 0; i < 400 && !ended; i++) { await frames(10); ended = !((await vice.peek(ADDR.FLAGS))[0] & 1); }
  ok('the song ends by itself', ended);
  const end = [...await vice.peek(ADDR.REG, NREG)].join();
  ok('it leaves the last picture up', end === [...regsAt(song.events, 1e9, lib)].join(), end);
  console.log(`${samples} moments of the song compared on the ${pal ? 'PAL' : 'NTSC'} C64`);
} catch (e) {
  console.error('test run stopped:', e.message); failures++;
} finally {
  await vice.quit();
}
console.log(failures ? `${failures} of ${checks} checks FAILED` : `all ${checks} show checks passed`);
process.exit(failures ? 1 : 0);
