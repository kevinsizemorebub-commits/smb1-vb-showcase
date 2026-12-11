#!/usr/bin/env node
// The INQUE command line. Run "node cli/inque.mjs help".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { buildProject } from '../core/build.mjs';
import { compose, cellsToPixels, pixelsToRGBA } from '../core/compose.mjs';
import { defaultRegs, resolveAction, applyOp, ActionError } from '../core/actions.mjs';
import { compileShow, regsAt, formatTime, parseTime, COMMAND_NAMES } from '../core/showlang.mjs';
import { REG } from '../core/registers.mjs';
import { encodePNG, sheet } from './png.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const rel = f => path.relative(process.cwd(), f) || '.';

export function loadFaces(dir = path.join(root, 'face')) {
  const names = fs.readdirSync(dir).filter(f => f.endsWith('.face')).sort((a, b) => (a === 'inque.face' ? -1 : b === 'inque.face' ? 1 : a.localeCompare(b)));
  return names.map(n => fs.readFileSync(path.join(dir, n), 'utf8'));
}
export function loadShows(files) {
  const list = files.length ? files : fs.readdirSync(path.join(root, 'shows')).filter(f => f.endsWith('.show')).sort().map(f => path.join(root, 'shows', f));
  return list.map(f => ({ name: path.basename(f), file: f, text: fs.readFileSync(f, 'utf8') }));
}
const engine = () => new Uint8Array(fs.readFileSync(path.join(root, 'c64/engine.prg')));

function opt(args, name, fallback) {
  const i = args.indexOf('--' + name);
  if (i < 0) return fallback;
  return args.splice(i, 2)[1];
}
function picture(lib, regs, scale = 6, extra = {}) { return pixelsToRGBA(cellsToPixels(compose(lib, regs, extra)), scale); }
function applyWords(lib, regs, words) {
  for (const part of words.split(/\s*[;|]\s*/).filter(Boolean)) {
    const [name, ...args] = part.trim().split(/[\s,=]+/);
    for (const op of resolveAction(name.toLowerCase(), args, lib)) applyOp(regs, op);
  }
  return regs;
}
function report(project) {
  for (const e of project.errors) console.log(`  ${e.show} line ${e.line}: ${e.message}`);
  return project.errors.length;
}

const commands = {
  help() {
    console.log(`INQUE - a live face for the Commodore 64

  node cli/inque.mjs build [show files...] [--out dist/inque.prg]
        Make the C64 program from face/*.face and shows/*.show (show 1, 2, ... in name order).
  node cli/inque.mjs check <show file>
        Check a show script and say what is wrong, line by line.
  node cli/inque.mjs words
        List every mouth shape, eye pose, prop, scene, expression and command.
  node cli/inque.mjs render face "<words>" out.png          e.g. "expr joy; mouth ah; scene lights; faceover on"
  node cli/inque.mjs render sheet mouth|eye|brow|expr|prop|scene out.png
  node cli/inque.mjs render show <show file> out.png [--from 0] [--to 10] [--step 0.25]
        Pictures of exactly what the C64 will draw.
  node cli/inque.mjs send  --to <ip or /dev/tty...> [dist/inque.prg]   Send the program to a TeensyROM+ and start it.
  node cli/inque.mjs do    --to <...> "<words>"                        Change the running face from here.
  node cli/inque.mjs start --to <...> <show number> [--from seconds]   Start (or with 0, stop) a stored show.
`);
  },

  build(args) {
    const out = path.resolve(opt(args, 'out', path.join(root, 'dist/inque.prg')));
    const scripts = loadShows(args);
    const project = buildProject({ faces: loadFaces(), scripts, engine: engine() });
    if (report(project)) { console.log('Not built: fix the lines above first.'); return 1; }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, project.prg);
    console.log(`${rel(out)}: ${project.prg.length} bytes (${project.blob.free} bytes still free on the C64)`);
    project.shows.forEach((s, i) => console.log(`  show ${i + 1} (F${[1, 3, 5][i] || '-'}): ${s.name}  ${formatTime(s.duration)}  ${s.events.length} changes${s.meta.loop ? '  loops' : ''}`));
    try {
      const d64 = out.replace(/\.prg$/, '') + '.d64';
      execFileSync('c1541', ['-format', 'inque,26', 'd64', d64, '-write', out, 'inque'], { stdio: 'ignore' });
      console.log(`${rel(d64)}: disk image for the Pi1541 (LOAD"INQUE",8 then RUN)`);
    } catch { console.log('  (no disk image: the c1541 tool from VICE is not installed)'); }
    return 0;
  },

  check(args) {
    if (!args[0]) { console.log('which show file?'); return 1; }
    const lib = buildProject({ faces: loadFaces() }).lib;
    const r = compileShow(fs.readFileSync(args[0], 'utf8'), lib);
    for (const e of r.errors) console.log(`line ${e.line}: ${e.message}`);
    if (r.errors.length) { console.log(`${r.errors.length} problem${r.errors.length > 1 ? 's' : ''}.`); return 1; }
    console.log(`OK. ${formatTime(r.duration)} long, ${r.events.length} changes, ${r.events.length * 4 + 4} bytes on the C64.`);
    return 0;
  },

  words() {
    const { lib } = buildProject({ faces: loadFaces() });
    const row = (label, list) => console.log(`${label}\n    ${list.join(', ')}\n`);
    row('mouth shapes  (mouth <name>)', lib.mouth.map(e => e.name));
    row('eye poses  (eyes <name>, eyel <name>, eyer <name>)', lib.eye.map(e => e.name));
    row('brow poses  (brows <name>, browl <name>, browr <name>)', lib.brow.map(e => e.name));
    row('expressions  (expr <name>)', Object.keys(lib.exprs));
    row('props  (prop1 <name> <x> <y>, also prop2, prop3; x 0-79, y 0-49)', lib.prop.map(e => e.name));
    row('scenes  (scene <name>, scene off)', lib.scenes.map(e => e.name));
    row('commands', COMMAND_NAMES);
    return 0;
  },

  render(args) {
    const { lib } = buildProject({ faces: loadFaces() });
    const kind = args.shift();
    if (kind === 'face') {
      const regs = applyWords(lib, defaultRegs(lib), args[0] || '');
      regs[REG.FX] &= ~2;
      fs.writeFileSync(args[1], encodePNG(picture(lib, regs, 8)));
    } else if (kind === 'sheet') {
      const what = args[0], base = () => { const r = defaultRegs(lib); r[REG.FX] = 0; return r; };
      let frames;
      if (what === 'expr') frames = Object.keys(lib.exprs).map(n => applyWords(lib, base(), `expr ${n}`));
      else if (what === 'mouth') frames = lib.mouth.map((e, i) => { const r = base(); r[REG.MOUTH] = i; return r; });
      else if (what === 'eye') frames = lib.eye.map((e, i) => { const r = base(); r[REG.EYE_L] = r[REG.EYE_R] = i; return r; });
      else if (what === 'brow') frames = lib.brow.map((e, i) => { const r = base(); r[REG.BROW_L] = r[REG.BROW_R] = i; return r; });
      else if (what === 'prop') frames = lib.prop.slice(1).map((e, i) => { const r = base(); r[REG.FX] = 4; r[REG.PROP1] = i + 1; r[REG.PROP1_X] = Math.max(0, 40 - (e.img.w >> 1)); r[REG.PROP1_Y] = Math.max(0, 25 - (e.img.h >> 1)); return r; });
      else if (what === 'scene') frames = lib.scenes.flatMap((e, i) => { const r = base(); r[REG.SCENE] = i + 1; const f = base(); f[REG.SCENE] = i + 1; f[REG.FX] = 8; return [r, f]; });
      else { console.log('sheet of what? mouth, eye, brow, expr, prop or scene'); return 1; }
      fs.writeFileSync(args[1], encodePNG(sheet(frames.map(r => picture(lib, r, 3)), what === 'scene' ? 4 : 4, 6, [40, 40, 48])));
    } else if (kind === 'show') {
      const from = parseTime(opt(args, 'from', '0')), step = Math.round(+opt(args, 'step', '0.25') * 1000);
      const r = compileShow(fs.readFileSync(args[0], 'utf8'), lib);
      if (r.errors.length) { for (const e of r.errors) console.log(`line ${e.line}: ${e.message}`); return 1; }
      const to = parseTime(opt(args, 'to', String(Math.min(r.duration, from + 12000) / 1000)));
      const frames = [];
      for (let t = from; t <= to && frames.length < 96; t += step) frames.push(picture(lib, regsAt(r.events, t, lib), 2));
      fs.writeFileSync(args[1], encodePNG(sheet(frames, 8, 4, [40, 40, 48])));
      console.log(`${frames.length} pictures, ${formatTime(from)} to ${formatTime(to)}, one every ${step} ms, left to right`);
    } else { console.log('render what? face, sheet or show'); return 1; }
    return 0;
  },

  async send(args) { return withTR(args, async tr => { const f = args[0] || path.join(root, 'dist/inque.prg'); console.log(await tr.version()); await tr.install(new Uint8Array(fs.readFileSync(f))); console.log('INQUE is running on the C64.'); }); },
  async do(args) { return withTR(args, async tr => { const { lib } = buildProject({ faces: loadFaces() }); const cur = new Uint8Array(await tr.peek(0x0340, 27)); await tr.setRegs(applyWords(lib, cur, args[0] || '')); }); },
  async start(args) { return withTR(args, async tr => { const from = parseTime(opt(args, 'from', '0')); await tr.trigger(+args[0] || 0, from); console.log(await tr.status()); }); },
};

async function withTR(args, fn) {
  const where = opt(args, 'to');
  if (!where) { console.log('say where the TeensyROM is: --to 192.168.1.50   or   --to /dev/ttyACM0'); return 1; }
  const { openPort } = await import('./ports.mjs');
  const { TeensyROM } = await import('../core/trlink.mjs');
  const port = await openPort(where);
  try { await fn(new TeensyROM(port)); return 0; } finally { port.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd = 'help', ...args] = process.argv.slice(2);
  try {
    process.exitCode = await (commands[cmd] || commands.help)(args) || 0;
  } catch (e) {
    if (e instanceof ActionError || e.name === 'FaceError' || e.name === 'TRError') { console.log(e.message); process.exitCode = 1; } else throw e;
  }
}
