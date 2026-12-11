// Presses real (emulated) C64 keys and checks the face reacts as the key
// bindings in the face file say.   node tests/keys.test.mjs
// Needs: vice, Xvfb, xdotool and the C64 ROMs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execSync } from 'node:child_process';
import { Vice, sleep } from '../cli/vice.mjs';
import { buildProject } from '../core/build.mjs';
import { REG, NREG, ADDR, FX } from '../core/registers.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const faces = fs.readdirSync(path.join(root, 'face')).filter(f => f.endsWith('.face')).sort((a, b) => (a === 'inque.face' ? -1 : b === 'inque.face' ? 1 : a.localeCompare(b))).map(f => read('face/' + f));
const engine = new Uint8Array(fs.readFileSync(path.join(root, 'c64/engine.prg')));
const { lib, prg } = buildProject({ faces, scripts: [{ name: 'a', text: '0 mouth ah\n30 mouth oh\n' }], engine });
const out = path.join(root, 'dist/keys-test.prg');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, prg);

const D = ':96';
const xv = spawn('Xvfb', [D, '-screen', '0', '1024x768x24'], { stdio: 'ignore' });
await sleep(1000);
const x = cmd => execSync(`xdotool ${cmd}`, { env: { ...process.env, DISPLAY: D } }).toString().trim();
const vice = await Vice.launch(out, { port: 6920, display: D, warp: false });
let failures = 0, checks = 0;
const expect = (what, got, want) => { checks++; if (got !== want) { failures++; console.log(`FAIL  ${what}: got ${got}, expected ${want}`); } };
const regs = async () => { const r = await vice.peek(ADDR.REG, 48); await vice.resume(); return r; };
const key = async (action, k) => { x(`${action} ${k}`); await sleep(220); };
try {
  for (let i = 0; i < 200; i++) { await sleep(100); if ((await vice.peek(ADDR.SIG, 4)).toString('latin1') === 'INQ1') break; await vice.resume(); }
  await vice.poke(ADDR.REG + REG.FX, [0]);
  await vice.resume();
  const win = x('search --onlyvisible --name VICE').split('\n')[0];
  x(`mousemove --window ${win} 300 300`); x(`windowfocus ${win}`);
  const M = lib.ids.mouth, E = lib.ids.eye;
  const base = (await regs())[REG.MOUTH];

  await key('keydown', 'a'); expect('A held: mouth', (await regs())[REG.MOUTH], M.ah);
  await key('keydown', 's'); expect('A+S held: mouth', (await regs())[REG.MOUTH], M.oh);
  await key('keyup', 'a'); expect('S still held: mouth', (await regs())[REG.MOUTH], M.oh);
  await key('keyup', 's'); expect('both released: mouth goes back', (await regs())[REG.MOUTH], base);
  for (const [k, name] of [['d', 'ee'], ['f', 'oo'], ['g', 'eh'], ['h', 'mm'], ['j', 'big'], ['k', 'fv'], ['l', 'l']]) {
    await key('keydown', k); expect(`${k.toUpperCase()} held: mouth`, (await regs())[REG.MOUTH], M[name]);
    await key('keyup', k); expect(`${k.toUpperCase()} released`, (await regs())[REG.MOUTH], base);
  }
  await key('keydown', 'space'); let r = await regs();
  expect('SPACE held: left eye', r[REG.EYE_L], E.closed); expect('SPACE held: right eye', r[REG.EYE_R], E.closed);
  await key('keyup', 'space'); expect('SPACE released: eyes open again', (await regs())[REG.EYE_L], E.open);

  await key('keydown', '2'); await key('keyup', '2');
  r = await regs();
  const happy = lib.exprs.happy.actions.join(' ');
  expect('2 = happy: brows', r[REG.BROW_L], lib.ids.brow[/brows=(\w+)/.exec(happy)[1]]);
  expect('2 = happy: mouth stays after release', r[REG.MOUTH], M[/mouth=(\w+)/.exec(happy)[1]]);

  await key('keydown', 'n'); await key('keyup', 'n'); expect('N: snow on', (await regs())[REG.FX] & FX.SNOW, FX.SNOW);
  await key('keydown', 'n'); await key('keyup', 'n'); expect('N again: snow off', (await regs())[REG.FX] & FX.SNOW, 0);
  if (lib.scenes.length) {
    await key('keydown', 'm'); await key('keyup', 'm'); expect('M: first scene', (await regs())[REG.SCENE], 1);
    await key('keydown', 'comma'); await key('keyup', 'comma'); expect(', : scene off', (await regs())[REG.SCENE], 0);
  }
  await key('keydown', 'F1'); await key('keyup', 'F1'); r = await regs();
  expect('F1: show 1 playing', r[34] & 1, 1); expect('F1: show mouth', r[REG.MOUTH], M.ah);
  await key('keydown', 'F7'); await key('keyup', 'F7'); expect('F7: show stopped', (await regs())[34] & 1, 0);
  console.log(failures ? `\n${failures} FAILED of ${checks} key checks` : `\nall ${checks} key checks passed`);
} catch (e) { console.error('test run stopped:', e.message); failures++; } finally { await vice.quit(); xv.kill(); }
void NREG;
process.exit(failures ? 1 : 0);
