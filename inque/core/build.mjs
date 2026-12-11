// Everything between "the text files" and "a program for the C64":
// face libraries + show scripts -> { lib, shows, blob, prg }.
import { parseFace } from './facelib.mjs';
import { compileShow } from './showlang.mjs';
import { buildBlob, buildPrg } from './blob.mjs';

/** Several .face texts act as one library; the first holds the header lines. */
export function joinFaces(texts) {
  return texts.map(t => t.replace(/\r/g, '').replace(/\s+$/, '')).join('\n\n') + '\n';
}

/**
 * faces: [text, ...]   scripts: [{ name, text }, ...] (show 1, 2, ...)   engine: Uint8Array or null
 * Never throws for a bad script: look at result.shows[n].errors.
 */
export function buildProject({ faces, scripts = [], engine = null }) {
  const lib = parseFace(joinFaces(faces));
  const shows = scripts.map(s => ({ name: s.name, ...compileShow(s.text, lib) }));
  const errors = shows.flatMap((s, n) => s.errors.map(e => ({ show: s.name || `show ${n + 1}`, ...e })));
  const blob = buildBlob(lib, shows.map(s => ({ events: s.events, loop: s.meta.loop, duration: s.duration })));
  const prg = engine ? buildPrg(engine, blob.bytes) : null;
  return { lib, shows, errors, blob, prg };
}
