// Checks the TeensyROM client against a stand-in written from the TeensyROM firmware source
// (docs/ControlComms.md and SerUSBIO.ino). It proves the byte framing, not the real hardware.
import net from 'node:net';
import { TeensyROM } from '../core/trlink.mjs';
import { tcpPort } from '../cli/ports.mjs';
import { ADDR } from '../core/registers.mjs';

const mem = new Uint8Array(65536), files = new Map();
let launched = null;
const server = net.createServer(sock => {
  let buf = Buffer.alloc(0), want = null;
  const u16 = v => sock.write(Buffer.from([v & 255, v >> 8]));
  const need = n => new Promise(r => { want = { n, r }; pump(); });
  const pump = () => { if (want && buf.length >= want.n) { const { n, r } = want; want = null; const out = buf.subarray(0, n); buf = buf.subarray(n); r(out); } };
  const path = async () => { let s = ''; for (;;) { const c = (await need(1))[0]; if (!c) return s; s += String.fromCharCode(c); } };
  sock.on('data', d => { buf = Buffer.concat([buf, d]); pump(); });
  (async () => {
    for (;;) {
      const t = (await need(2)).readUInt16BE(0);
      if (t === 0x64fb) { const a = (await need(2)).readUInt16BE(0), n = (await need(2)).readUInt16BE(0); mem.set(await need(n), a); u16(0x64cc); }
      else if (t === 0x64fd) { const a = (await need(2)).readUInt16BE(0), n = (await need(2)).readUInt16BE(0); u16(0x64cc); sock.write(Buffer.from(mem.subarray(a, a + n))); }
      else if (t === 0x64cf) { u16(0x64cc); await need(1); const p = await path(); if (files.delete(p)) u16(0x64cc); else { u16(0x9b7f); sock.write('File not found.\n'); } }
      else if (t === 0x64bb) {
        u16(0x64cc); const len = (await need(4)).readUInt32BE(0), cs = (await need(2)).readUInt16BE(0); await need(1); const p = await path();
        if (files.has(p)) { u16(0x9b7f); sock.write('File already exists.\n'); continue; }
        u16(0x64cc); const data = Buffer.from(await need(len)); let sum = 0; for (const b of data) sum = (sum + b) & 0xffff;
        if (sum !== cs) { u16(0x9b7f); sock.write('CS Failed!\n'); continue; }
        files.set(p, data); u16(0x64cc);
      } else if (t === 0x6444) { u16(0x64cc); await need(1); launched = await path(); u16(0x64cc); mem.set([0x49, 0x4e, 0x51, 0x31], ADDR.SIG); }
      else if (t === 0x6476) { u16(0x64cc); sock.write('\nTeensyROM stand-in\n  NTSC 60 Hz\n  Boot: complete\n'); }
      else { u16(0x9b7f); sock.write('unknown\n'); }
    }
  })();
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = await tcpPort(`127.0.0.1:${server.address().port}`);
const tr = new TeensyROM(port);
let failures = 0;
const expect = (what, ok) => { if (!ok) { failures++; console.log('FAIL  ' + what); } };
expect('version', (await tr.version()).includes('Boot: complete'));
await tr.poke(0x0340, [1, 2, 3]);
expect('poke lands at the address', mem[0x0340] === 1 && mem[0x0342] === 3);
expect('peek', [...await tr.peek(0x0340, 3)].join() === '1,2,3');
const prg = Uint8Array.from({ length: 20000 }, (_, i) => (i * 7) & 255);
await tr.install(prg, '/inque/inque.prg');
expect('file arrived whole', files.get('/inque/inque.prg')?.length === 20000 && files.get('/inque/inque.prg')[19999] === prg[19999]);
expect('launched', launched === '/inque/inque.prg');
await tr.install(prg.subarray(0, 100), '/inque/inque.prg');
expect('sending again replaces the file', files.get('/inque/inque.prg').length === 100);
await tr.trigger(1, 70000);
expect('trigger', (mem[ADDR.TRIG] & 15) === 1 && mem[ADDR.SEEK] === (70000 & 255) && mem[ADDR.SEEK + 2] === 1);
const first = mem[ADDR.TRIG]; await tr.trigger(1);
expect('a repeated trigger still changes the byte', mem[ADDR.TRIG] !== first);
console.log(failures ? `${failures} FAILED` : 'all TeensyROM link checks passed (against the stand-in)');
port.close(); server.close();
process.exit(failures ? 1 : 0);
