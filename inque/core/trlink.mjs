// Talks to a TeensyROM+ cartridge plugged into the C64: send a program, start it,
// and write/read C64 memory while it runs (that is how a computer animates the face live).
// Works over anything that can send and receive bytes - see cli/ports.mjs (USB serial, network)
// and the studio (Web Serial). Protocol: TeensyROM docs/ControlComms.md. Memory read/write
// needs a TeensyROM+ (hardware 0.4) with firmware 0.8 or newer.
import { ADDR, NREG, SIGNATURE } from './registers.mjs';

const ACK = 0x64cc, FAIL = 0x9b7f;
const T = { ping: 0x6455, version: 0x6476, fwCheck: 0x64e0, reset: 0x64ee, launch: 0x6444,
  post: 0x64bb, del: 0x64cf, write: 0x64fb, read: 0x64fd, pauseOn: 0x6431, pauseOff: 0x6430 };
const text = bytes => String.fromCharCode(...bytes);
const cstr = s => [...s].map(c => c.charCodeAt(0) & 255).concat(0);
const be = (v, n) => Array.from({ length: n }, (_, i) => (v >>> (8 * (n - 1 - i))) & 255);

export class TRError extends Error {}

/**
 * port: { write(Uint8Array): Promise, read(count, timeoutMs): Promise<Uint8Array>  (fewer bytes = timed out),
 *         flush(): Promise  (throw away anything waiting to be read) }
 */
export class TeensyROM {
  constructor(port) { this.port = port; this.busy = Promise.resolve(); }

  /** Run one exchange at a time, in order. */
  run(fn) { const p = this.busy.then(fn, fn); this.busy = p.catch(() => {}); return p; }

  async send(token, payload = []) { await this.port.write(Uint8Array.from([token >> 8, token & 255, ...payload])); }

  async line(timeout = 400) {
    const out = [];
    for (;;) { const b = await this.port.read(1, timeout); if (!b.length) break; out.push(b[0]); if (b[0] === 10 && out.length > 2) break; }
    return text(out).trim();
  }

  async ack(what, timeout = 3000) {
    const r = await this.port.read(2, timeout);
    if (r.length < 2) throw new TRError(`${what}: no answer from the TeensyROM`);
    const v = r[0] | (r[1] << 8);
    if (v === ACK) return;
    const why = await this.line();
    throw new TRError(v === FAIL ? `${what}: the TeensyROM said no${why ? ` (${why})` : ''}` : `${what}: unexpected answer ${v.toString(16)} ${why}`);
  }

  /** Firmware and machine description, e.g. "TeensyROM v0.9.1 ... Boot: complete". */
  version() {
    return this.run(async () => { await this.port.flush(); await this.send(T.version); await this.ack('version'); let s = '', l; while ((l = await this.line(250))) s += l + '\n'; return s.trim(); });
  }

  /** Write bytes into C64 memory while the C64 runs. */
  poke(addr, bytes) {
    return this.run(async () => { await this.send(T.write, [...be(addr, 2), ...be(bytes.length, 2), ...bytes]); await this.ack('write memory'); });
  }

  /** Read C64 memory. */
  peek(addr, len) {
    return this.run(async () => {
      await this.send(T.read, [...be(addr, 2), ...be(len, 2)]); await this.ack('read memory');
      const data = await this.port.read(len, 3000);
      if (data.length < len) throw new TRError('read memory: the answer was cut short');
      return data;
    });
  }

  reset() { return this.run(async () => { await this.send(T.reset); await this.line(1000); }); }

  /** Copy a file onto the TeensyROM's SD card (sd = true) or USB stick. Replaces one of the same name. */
  postFile(path, data, sd = true) {
    return this.run(async () => {
      await this.port.flush();
      await this.send(T.del); await this.ack('delete old file');
      await this.port.write(Uint8Array.from([sd ? 1 : 0, ...cstr(path)]));
      const r = await this.port.read(2, 3000);                       // Ack, or Fail when there was nothing to delete
      if (r.length === 2 && (r[0] | (r[1] << 8)) !== ACK) await this.line();
      await this.port.flush();
      let sum = 0; for (const b of data) sum = (sum + b) & 0xffff;
      await this.send(T.post); await this.ack('send file');
      await this.port.write(Uint8Array.from([...be(data.length, 4), ...be(sum, 2), sd ? 1 : 0, ...cstr(path)]));
      await this.ack('send file (name)');
      for (let o = 0; o < data.length; o += 4096) await this.port.write(data.subarray(o, o + 4096));
      await this.ack('send file (contents)', 15000);
    });
  }

  /** Start a file that is on the SD card / USB stick. */
  launch(path, sd = true) {
    return this.run(async () => {
      await this.send(T.launch); await this.ack('launch');
      await this.port.write(Uint8Array.from([sd ? 1 : 0, ...cstr(path)]));
      await this.ack('launch (name)');
    });
  }

  // ---- the INQUE program ----------------------------------------------------
  /** True when the face program is running on the C64. */
  async faceRunning() {
    try { return text(await this.peek(ADDR.SIG, 4)) === SIGNATURE; } catch { return false; }
  }

  /** Send the program and wait until it runs. */
  async install(prg, path = '/inque/inque.prg', sd = true) {
    await this.postFile(path, prg, sd);
    await this.launch(path, sd);
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 250));
      if (await this.faceRunning()) return;
    }
    throw new TRError('the program was sent but did not start');
  }

  /** Write all face registers (27 bytes). */
  setRegs(regs) { return this.poke(ADDR.REG, regs.subarray(0, NREG)); }

  /** Start stored show n (1-15) from ms, or stop with n = 0. */
  async trigger(n, fromMs = 0) {
    const old = (await this.peek(ADDR.TRIG, 1))[0];
    await this.poke(ADDR.SEEK, [fromMs & 255, (fromMs >> 8) & 255, (fromMs >> 16) & 255]);
    await this.poke(ADDR.TRIG, [((old + 0x10) & 0xf0) | (n & 15)]);   // the high half changes so a repeat still counts
  }

  /** { playing, show, timeMs, frame, standard } */
  async status() {
    const s = await this.peek(ADDR.FRAME, 8);
    return { frame: s[0] | (s[1] << 8), playing: !!(s[2] & 1), standard: ['PAL', 'NTSC', 'old NTSC'][(s[2] >> 4) & 3], show: s[3], timeMs: s[4] | (s[5] << 8) | (s[6] << 16) };
  }
}
