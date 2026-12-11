// Loads dist/inque.d64 the slow, real way: from an emulated 1541 running the
// drive's own ROM (which is what a Pi1541 is), with LOAD and RUN typed by the
// emulator. Checks that INQUE comes up and is drawing.
//   node tests/disk.test.mjs        (run "npm run build" first)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vice, sleep } from '../cli/vice.mjs';
import { ADDR } from '../core/registers.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const disk = path.join(root, 'dist/inque.d64');
if (!fs.existsSync(disk)) { console.error('dist/inque.d64 is missing: run "npm run build" first'); process.exit(1); }

const vice = await Vice.launch(disk, { port: 6990 + Math.floor(Math.random() * 9), extra: ['-drive8type', '1541', '-drive8truedrive', '-autostart-handle-tde'] });
let failed = 0;
try {
  let up = false;
  for (let i = 0; i < 900 && !up; i++) { await sleep(100); up = (await vice.peek(ADDR.SIG, 4)).toString() === 'INQ1'; await vice.resume(); }
  if (!up) { console.log('FAIL  INQUE did not come up from the disk'); failed++; }
  else {
    const f0 = (await vice.peek(ADDR.FRAME, 2)).readUInt16LE(0);
    await vice.resume(); await sleep(300);
    const f1 = (await vice.peek(ADDR.FRAME, 2)).readUInt16LE(0);
    const d018 = (await vice.peek(0xd018))[0];
    const drawn = [...await vice.peek(0xc000 + ((d018 >> 4) & 15) * 0x400, 1000)].filter(c => c).length;
    if (f1 === f0) { console.log('FAIL  the program is not running'); failed++; }
    if (drawn < 40) { console.log(`FAIL  the face is not on screen (${drawn} cells drawn)`); failed++; }
    if (!failed) console.log(`loaded from the emulated 1541 and running: ${drawn} screen cells of face drawn`);
  }
} catch (e) {
  console.error('test run stopped:', e.message); failed++;
} finally {
  await vice.quit();
}
process.exit(failed ? 1 : 0);
