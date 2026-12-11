// Ways for Node to reach a TeensyROM: its network port, or its USB serial device.
import net from 'node:net';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

class Queue {
  constructor() { this.chunks = []; this.size = 0; this.wake = null; }
  push(d) { this.chunks.push(d); this.size += d.length; this.wake?.(); }
  take(n) {
    const out = Buffer.alloc(Math.min(n, this.size)); let o = 0;
    while (o < out.length) {
      const c = this.chunks[0], k = Math.min(c.length, out.length - o);
      c.copy(out, o, 0, k); o += k;
      if (k === c.length) this.chunks.shift(); else this.chunks[0] = c.subarray(k);
    }
    this.size -= out.length;
    return new Uint8Array(out);
  }
  async read(n, timeout) {
    const end = Date.now() + timeout;
    while (this.size < n && Date.now() < end)
      await new Promise(r => { const t = setTimeout(r, Math.max(1, end - Date.now())); this.wake = () => { clearTimeout(t); r(); }; });
    this.wake = null;
    return this.take(n);
  }
  flush() { this.chunks = []; this.size = 0; }
}

/** "192.168.1.50" or "192.168.1.50:2112" (TeensyROM setting "Enable TCP Listener"). */
export function tcpPort(host) {
  const [h, p] = host.split(':');
  return new Promise((resolve, reject) => {
    const q = new Queue(), s = net.connect(+p || 2112, h);
    s.setNoDelay(true);
    s.once('error', e => reject(new Error(`cannot reach the TeensyROM at ${host}: ${e.message}`)));
    s.on('data', d => q.push(d));
    s.once('connect', () => resolve({
      write: b => new Promise(r => s.write(b, r)), read: (n, t) => q.read(n, t),
      flush: async () => { await new Promise(r => setTimeout(r, 30)); q.flush(); }, close: () => s.destroy() }));
  });
}

/** "/dev/ttyACM0" (Linux) or "/dev/cu.usbmodem..." (Mac). On Windows use the studio page or the network. */
export async function serialPort(device) {
  try { execFileSync('stty', [process.platform === 'darwin' ? '-f' : '-F', device, 'raw', '-echo']); } catch { /* not a tty (tests) or no stty */ }
  const q = new Queue();
  const rd = fs.createReadStream(device), wr = fs.createWriteStream(device, { flags: 'r+' });
  await new Promise((resolve, reject) => { rd.once('open', resolve); rd.once('error', e => reject(new Error(`cannot open ${device}: ${e.message}`))); });
  rd.on('data', d => q.push(d));
  return { write: b => new Promise(r => wr.write(b, r)), read: (n, t) => q.read(n, t),
    flush: async () => { await new Promise(r => setTimeout(r, 30)); q.flush(); }, close: () => { rd.destroy(); wr.destroy(); } };
}

export function openPort(where) { return where.startsWith('/dev/') || where.startsWith('\\\\') ? serialPort(where) : tcpPort(where); }
