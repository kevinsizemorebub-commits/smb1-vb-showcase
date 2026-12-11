// Writes a 1541 disk image (.d64) holding one program, for the Pi1541 or any other drive emulator.
const SECTORS = t => (t <= 17 ? 21 : t <= 24 ? 19 : t <= 30 ? 18 : 17);
const offsetOf = (t, s) => { let o = 0; for (let i = 1; i < t; i++) o += SECTORS(i); return (o + s) * 256; };
const petscii = (s, len) => { const out = new Array(len).fill(0xa0); [...s.toUpperCase()].slice(0, len).forEach((c, i) => { out[i] = c.charCodeAt(0) & 0x7f; }); return out; };

/** name: up to 16 letters/digits. prg: the program with its two load-address bytes. */
export function d64(name, prg, diskName = 'INQUE', id = '26') {
  const img = new Uint8Array(174848);
  const used = new Map();                              // track -> Set of sectors
  const take = (t, s) => { if (!used.has(t)) used.set(t, new Set()); used.get(t).add(s); };
  take(18, 0); take(18, 1);
  // Data blocks: fill tracks outward from the directory, ten sectors apart, as a real 1541 does.
  const order = [];
  for (let d = 1; d <= 17; d++) { order.push(18 - d); if (18 + d <= 35) order.push(18 + d); }
  const blocks = [];
  const need = Math.max(1, Math.ceil(prg.length / 254));
  for (const t of order) {
    let s = 0;
    const n = SECTORS(t), mine = new Set();
    while (blocks.length < need && mine.size < n) {
      while (mine.has(s)) s = (s + 1) % n;
      mine.add(s); take(t, s); blocks.push([t, s]);
      s = (s + 10) % n;
    }
    if (blocks.length >= need) break;
  }
  if (blocks.length < need) throw new Error('the program does not fit on a disk');
  blocks.forEach(([t, s], i) => {
    const o = offsetOf(t, s), chunk = prg.subarray(i * 254, i * 254 + 254);
    if (i + 1 < blocks.length) { img[o] = blocks[i + 1][0]; img[o + 1] = blocks[i + 1][1]; } else { img[o] = 0; img[o + 1] = chunk.length + 1; }
    img.set(chunk, o + 2);
  });
  // Directory header and block map (track 18, sector 0)
  const bam = offsetOf(18, 0);
  img[bam] = 18; img[bam + 1] = 1; img[bam + 2] = 0x41;
  for (let t = 1; t <= 35; t++) {
    const n = SECTORS(t), u = used.get(t) || new Set();
    let bits = 0;
    for (let s = 0; s < n; s++) if (!u.has(s)) bits |= 1 << s;
    img.set([n - u.size, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255], bam + 4 * t);
  }
  img.set(petscii(diskName, 16), bam + 144);
  img.set([0xa0, 0xa0, ...petscii(id, 2), 0xa0, 0x32, 0x41, 0xa0, 0xa0, 0xa0, 0xa0], bam + 160);
  // One directory entry (track 18, sector 1)
  const dir = offsetOf(18, 1);
  img[dir] = 0; img[dir + 1] = 0xff;
  img[dir + 2] = 0x82; img[dir + 3] = blocks[0][0]; img[dir + 4] = blocks[0][1];
  img.set(petscii(name, 16), dir + 5);
  img[dir + 30] = need & 255; img[dir + 31] = need >> 8;
  return img;
}
