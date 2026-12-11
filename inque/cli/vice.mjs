// Runs the program in the VICE emulator and talks to it over VICE's binary
// monitor, so tests can poke registers and read the screen back.
import net from 'node:net';
import { spawn } from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Vice {
  constructor() { this.buf = Buffer.alloc(0); this.waiting = new Map(); this.nextId = 1; }

  /** Start x64sc (needs xvfb-run unless a display is available) and connect. */
  static async launch(prg, { port = 6510, pal = false, warp = true, display = null, extra = [] } = {}) {
    const args = ['-default', pal ? '-pal' : '-ntsc', '+sound', '-controlport1device', '1', '-binarymonitor', '-binarymonitoraddress', `ip4://127.0.0.1:${port}`,
      '-autostartprgmode', '1', ...(warp ? ['-warp'] : []), ...extra, prg];
    const v = new Vice();
    v.proc = display
      ? spawn('x64sc', args, { stdio: 'ignore', env: { ...process.env, DISPLAY: display } })
      : spawn('xvfb-run', ['-a', 'x64sc', ...args], { stdio: 'ignore' });
    for (let i = 0; i < 100; i++) {
      await sleep(200);
      try { await v.connect(port); return v; } catch { /* not listening yet */ }
    }
    v.proc.kill();
    throw new Error('could not reach the VICE monitor');
  }

  connect(port) {
    return new Promise((resolve, reject) => {
      const s = net.connect(port, '127.0.0.1');
      s.once('error', reject);
      s.once('connect', () => { this.sock = s; s.on('data', d => this.onData(d)); resolve(); });
    });
  }

  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 12) {
      const len = this.buf.readUInt32LE(2);
      if (this.buf.length < 12 + len) break;
      const type = this.buf[6], err = this.buf[7], id = this.buf.readUInt32LE(8);
      const body = this.buf.subarray(12, 12 + len);
      this.buf = this.buf.subarray(12 + len);
      const w = this.waiting.get(id);
      if (w && type === w.cmd) { this.waiting.delete(id); err ? w.reject(new Error(`VICE error ${err} for command ${w.cmd}`)) : w.resolve(Buffer.from(body)); }
    }
  }

  cmd(cmd, body = Buffer.alloc(0)) {
    const id = this.nextId++;
    const head = Buffer.alloc(11);
    head[0] = 2; head[1] = 2; head.writeUInt32LE(body.length, 2); head.writeUInt32LE(id, 6); head[10] = cmd;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { cmd, resolve, reject });
      this.sock.write(Buffer.concat([head, body]));
    });
  }

  async peek(addr, len = 1) {
    const b = Buffer.alloc(8);
    b[0] = 0; b.writeUInt16LE(addr, 1); b.writeUInt16LE(addr + len - 1, 3); b[5] = 0; b.writeUInt16LE(0, 6);
    const r = await this.cmd(0x01, b);
    return r.subarray(2, 2 + r.readUInt16LE(0));
  }

  async poke(addr, bytes) {
    const data = Buffer.from(bytes);
    const b = Buffer.alloc(8);
    b[0] = 0; b.writeUInt16LE(addr, 1); b.writeUInt16LE(addr + data.length - 1, 3); b[5] = 0; b.writeUInt16LE(0, 6);
    await this.cmd(0x02, Buffer.concat([b, data]));
  }

  /** Where the processor is (its program counter). */
  async pc() {
    const r = await this.cmd(0x31, Buffer.from([0]));
    for (let o = 2; o < r.length; o += 1 + r[o]) if (r[o + 1] === 3) return r.readUInt16LE(o + 2);
    return -1;
  }

  /** Let the emulated C64 run again (it stops whenever a command arrives). */
  resume() { return this.cmd(0xaa); }

  /** Simulate a joystick: bits 0-4 = up, down, left, right, fire (1 = pressed). */
  joy(port, value) {
    const b = Buffer.alloc(4); b.writeUInt16LE(port, 0); b.writeUInt16LE(value, 2);
    return this.cmd(0xa2, b);
  }

  /** The picture as { width, height, data (palette indexes), palette [[r,g,b]...] }. */
  async screenshot() {
    const r = await this.cmd(0x84, Buffer.from([1, 0]));
    const head = r.readUInt32LE(0);
    const dw = r.readUInt16LE(4), x = r.readUInt16LE(8), y = r.readUInt16LE(10), w = r.readUInt16LE(12), h = r.readUInt16LE(14);
    const pix = r.subarray(4 + head + 4);
    const p = await this.cmd(0x91, Buffer.from([1]));
    const palette = [];
    for (let i = 0, o = 2; i < p.readUInt16LE(0); i++) { palette.push([p[o + 1], p[o + 2], p[o + 3]]); o += 1 + p[o]; }
    const data = new Uint8Array(w * h);
    for (let row = 0; row < h; row++) data.set(pix.subarray((y + row) * dw + x, (y + row) * dw + x + w), row * w);
    return { width: w, height: h, data, palette };
  }

  async quit() {
    try { await Promise.race([this.cmd(0xbb), sleep(500)]); } catch { /* going away */ }
    this.sock?.destroy();
    await sleep(100);
    try { this.proc?.kill(); } catch { /* already gone */ }
  }
}
export { sleep };
