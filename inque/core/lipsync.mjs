// Lip-sync helpers: words -> mouth shapes spread over a stretch of time, and
// loudness -> mouth shapes for when all you have is the audio.

const VOWELS = 'aeiouy';
const isVowel = ch => VOWELS.includes(ch);

/** Mouth shapes for one vowel group, given the letters after it and whether it ends the word. */
function vowelShapes(group, after, atEnd, word) {
  const magicE = after.length === 2 && !isVowel(after[0]) && after[1] === 'e';   // ti-m-e, ho-m-e
  switch (group) {
    case 'a': return magicE ? ['eh', 'ee'] : ['ah'];
    case 'ai': case 'ay': case 'ei': case 'ey': return atEnd && group === 'ey' ? ['ee'] : ['eh', 'ee'];
    case 'au': case 'aw': return ['oh'];
    case 'e': return atEnd && word.length <= 3 && word !== 'the' && !/[^aeiou]le$/.test(word) ? ['ee'] : ['eh'];
    case 'ee': case 'ea': case 'ie': return ['ee'];
    case 'eu': case 'ew': case 'ue': case 'ui': case 'eau': return ['oo'];
    case 'i': return word === 'i' || magicE || after.startsWith('gh') || after.startsWith('nd') ? ['ah', 'ee'] : ['ee'];
    case 'o': return atEnd && word.length === 2 && word !== 'go' && word !== 'no' && word !== 'so' ? ['oo'] : ['oh'];
    case 'oo': return ['oo'];
    case 'ou': case 'ow': return atEnd && group === 'ow' ? ['oh'] : ['ah', 'oo'];
    case 'oi': case 'oy': return ['oh', 'ee'];
    case 'oa': case 'oe': return ['oh'];
    case 'u': return magicE || atEnd ? ['oo'] : ['ah'];
    case 'y': return atEnd && word.length <= 3 ? ['ah', 'ee'] : ['ee'];
    default:
      if (group.startsWith('y')) return vowelShapes(group.slice(1) || 'e', after, atEnd, word);
      return vowelShapes(group[0], after, atEnd, word);
  }
}

// Common sung words the spelling rules get wrong. One entry per syllable; > is a glide.
const WORDS = {};
for (const line of `
a:ah|the:eh|you:oo|your:oh|yours:oh|youre:oh|youll:oo|youve:oo|yourself:oh eh|through:oo|to:oo|do:oo|who:oo|two:oo|too:oo|into:ee oo
new:oo|blue:oo|true:oo|love:ah|loved:ah|lover:ah eh|loving:ah ee|have:ah|of:ah|one:ah|once:ah|come:ah|some:ah|done:ah|none:ah|from:ah
are:ah|our:ah>oo|hour:ah>oo|now:ah>oo|how:ah>oo|down:ah>oo|town:ah>oo|around:ah ah>oo|sound:ah>oo|found:ah>oo|ground:ah>oo|out:ah>oo
about:ah ah>oo|without:ee ah>oo|outside:ah>oo ah>ee|said:eh|says:eh|been:ee|people:ee eh|beautiful:oo ee ah|eyes:ah>ee|eye:ah>ee
heart:ah|world:eh|girl:eh|were:eh|where:eh|there:eh|their:eh|what:ah|was:ah|want:ah|all:oh|call:oh|fall:oh|ball:oh|small:oh|tall:oh
walk:oh|talk:oh|know:oh|baby:eh>ee ee|maybe:eh>ee ee|lady:eh>ee ee|away:ah eh>ee|today:oo eh>ee|again:ah eh|joy:oh>ee|boy:oh>ee|toy:oh>ee
mother:ah eh|brother:ah eh|other:ah eh|another:ah ah eh|wonder:ah eh|wonderful:ah eh ah|nothing:ah ee|something:ah ee|hey:eh>ee|yeah:eh
oh:oh|ooh:oo|ah:ah|la:ah|na:ah|da:ah|ho:oh|ha:ah|christmas:ee ah|santa:ah ah|every:eh ee|everything:eh ee ee|everyone:eh ee ah
extraordinary:eh oh ee eh ee|ordinary:oh ee eh ee|halo:eh>ee oh|gonna:ah ah|wanna:ah ah|great:eh>ee|greatest:eh>ee eh|someone:ah ah|here:ee
could:oo|would:oo|should:oo|door:oh|floor:oh|more:oh|doesnt:ah eh|got:ah|on:ah|special:eh ah|reindeer:eh>ee ee|front:ah|before:ee oh|until:ah ee
tonight:oo ah>ee|gloria:oh ee ah|silent:ah>ee eh|holy:oh ee|merry:eh ee|only:oh ee|over:oh eh|ever:eh eh|never:eh eh|little:ee eh|jingle:ee eh|i:ah>ee|im:ah>ee|ill:ah>ee|ive:ah>ee|id:ah>ee|my:ah>ee|by:ah>ee
`.trim().split(/[|\n]/)) { const [w, v] = line.split(':'); WORDS[w] = v.split(' ').map(x => x.split('>')); }

/** A word -> syllables: [{ onset, shapes, coda }]. Hyphens force the breaks ("jin-gle"). */
export function syllables(word) {
  const out = [];
  const whole = word.toLowerCase().replace(/[^a-z]/g, '');
  const pieces = word.split('-').filter(Boolean).length;
  let known = WORDS[whole] || (whole.endsWith('s') && WORDS[whole.slice(0, -1)]);
  if (known && pieces > 1 && known.length !== pieces) known = null;     // the writer split it differently: go by spelling
  if (known) {
    const lead = /^[^aeiou]*/.exec(whole)[0], tail = /[^aeiouy]*$/.exec(whole)[0];
    return known.map((shapes, n) => ({ onset: n === 0 && lead !== whole ? lead : '', shapes, coda: n === known.length - 1 ? tail : '' }));
  }
  const LONG = { a: ['eh', 'ee'], e: ['ee'], i: ['ah', 'ee'], o: ['oh'], u: ['oo'], y: ['ee'] };
  const list = word.toLowerCase().split('-').filter(Boolean);
  for (const [pi, piece] of list.entries()) {
    const w = piece.replace(/[^a-z']/g, '').replace(/'/g, '');
    if (!w) continue;
    const groups = [];                               // alternating consonant / vowel runs
    for (const ch of w) {
      const v = isVowel(ch);
      const last = groups[groups.length - 1];
      if (last && last.v === v) last.s += ch; else groups.push({ v, s: ch });
    }
    // a leading y is a consonant ("you", "yes")
    if (groups[0].v && groups[0].s[0] === 'y' && groups[0].s.length > 1) { groups[0].s = groups[0].s.slice(1); groups.unshift({ v: false, s: 'y' }); }
    const vowelIdx = groups.map((g, i) => (g.v ? i : -1)).filter(i => i >= 0);
    // a silent final e ("time", "love") is not a syllable of its own; "little" keeps its -le
    if (vowelIdx.length > 1) {
      const li = vowelIdx[vowelIdx.length - 1];
      if (li === groups.length - 1 && groups[li].s === 'e' && !/[^aeiou]le$/.test(w)) vowelIdx.pop();
    }
    if (!vowelIdx.length) { out.push({ onset: w, shapes: ['eh'], coda: '' }); continue; }
    vowelIdx.forEach((gi, n) => {
      const before = n === 0 ? groups.slice(0, gi).map(g => g.s).join('') : (groups[gi - 1].v ? '' : groups[gi - 1].s.slice(-1));
      const afterAll = groups.slice(gi + 1).map(g => g.s).join('');
      const lastSyl = n === vowelIdx.length - 1;
      const coda = lastSyl ? afterAll.replace(/e$/, '') : '';
      let shapes = vowelShapes(groups[gi].s, afterAll, lastSyl && afterAll === '', w);
      // in a word the writer split with hyphens, a piece ending in its vowel says the vowel's name: si-lent, ho-ly, ba-by
      if (list.length > 1 && lastSyl && afterAll === '' && LONG[groups[gi].s] && (pi < list.length - 1 || groups[gi].s === 'y')) shapes = LONG[groups[gi].s];
      out.push({ onset: before, shapes, coda });
    });
  }
  return out;
}

const onsetShape = c => (/[mbp]/.test(c) ? 'mm' : /[fv]/.test(c) ? 'fv' : /^(l|th)/.test(c) ? 'l' : /[wq]/.test(c) ? 'oo' : null);

/**
 * Text -> [{ t, mouth }] over durMs (t in ms from the start; the last entry has mouth null = close).
 *   words are split into syllables automatically; write jin-gle to force a split
 *   ~ holds the previous syllable one beat longer;  / or _ is a one-beat rest;  , . ! ? are half-beat rests
 * opts.speech: smaller, quicker mouths for talking. opts.has(name): is that mouth shape in the library?
 */
export function visemesForText(text, durMs, opts = {}) {
  const has = opts.has || (() => true);
  const pick = (...names) => names.find(n => has(n)) || null;
  const units = [];                                   // { beats, syl } or { beats, rest: true }
  for (const tokenRaw of text.replace(/[“”"]/g, '').split(/\s+/).filter(Boolean)) {
    let token = tokenRaw;
    const trail = [];
    while (/[~,.;:!?/_]$/.test(token)) { trail.unshift(token.slice(-1)); token = token.slice(0, -1); }
    if (token === '' && !trail.length) continue;
    if (/^[~/_]+$/.test(tokenRaw)) {
      for (const ch of tokenRaw) {
        if (ch === '~' && units.length) units[units.length - 1].beats += 1; else units.push({ beats: 1, rest: true });
      }
      continue;
    }
    // ~ inside a word ("glo~~ri-a") holds the syllable before it
    for (const part of token.split(/(~+)/).filter(Boolean)) {
      if (part[0] === '~') { if (units.length) units[units.length - 1].beats += part.length; continue; }
      for (const syl of syllables(part)) units.push({ beats: 1, syl });
    }
    for (const ch of trail) {
      if (ch === '~') { if (units.length) units[units.length - 1].beats += 1; }
      else if (ch === '/' || ch === '_') units.push({ beats: 1, rest: true });
      else units.push({ beats: 0.5, rest: true });
    }
  }
  while (units.length && units[units.length - 1].rest) units.pop();       // rests at the very end only waste time
  const total = units.reduce((s, u) => s + u.beats, 0);
  if (!total) return [{ t: 0, mouth: null }];
  const beat = durMs / total;
  const out = [];
  const add = (t, mouth) => {
    t = Math.round(t);
    if (out.length && out[out.length - 1].t === t) out[out.length - 1].mouth = mouth;
    else if (!out.length || out[out.length - 1].mouth !== mouth) out.push({ t, mouth });
  };
  let t = 0;
  for (const u of units) {
    const len = u.beats * beat;
    if (u.rest) { add(t, pick('rest', 'mm')); t += len; continue; }
    const { onset, shapes, coda } = u.syl;
    let start = t, end = t + len;
    const lead = onsetShape(onset);
    if (lead && len >= 120) { add(start, pick(lead, 'mm', 'rest')); start += Math.min(70, len * 0.25); }
    if (/[mbp]/.test(coda) && len >= 220) { end -= Math.min(70, len * 0.2); }
    const long = len >= 600 && !opts.speech;
    const shape = s => {
      if (opts.speech) return pick(s === 'ah' ? 'eh' : s, s, 'eh');
      if (s === 'ah' && long) return pick('big', 'ah');
      return pick(s, 'ah');
    };
    const first = shape(shapes[0]);
    if (out.length && out[out.length - 1].mouth === first && len >= 150) {
      // same shape as the syllable before: a quick narrowing so the new note still shows
      add(start, pick(first === 'big' ? 'ah' : first === 'ah' ? 'eh' : 'mm', 'rest'));
      start += Math.min(60, len * 0.2);
    }
    add(start, first);
    if (shapes.length > 1) add(start + (end - start) * 0.62, shape(shapes[1]));
    if (end < t + len) add(end, pick('mm', 'rest'));
    t += len;
  }
  add(Math.max(0, durMs - (opts.speech ? 30 : 50)), null);
  return out;
}

/**
 * Loudness -> mouth shapes. samples: Float32Array (mono), from t0 to t1 seconds.
 * Returns [{ t (ms, absolute), mouth }], mouth null = closed (back to the resting mouth).
 */
export function visemesForAudio(samples, sampleRate, t0, t1, opts = {}) {
  const hop = Math.round(sampleRate * 0.02), win = hop * 2;
  const i0 = Math.max(0, Math.floor(t0 * sampleRate)), i1 = Math.min(samples.length, Math.ceil(t1 * sampleRate));
  const frames = [];
  let prev = i0 > 0 ? samples[i0 - 1] : 0;
  for (let i = i0; i + win <= i1; i += hop) {
    let energy = 0, crossings = 0, last = prev;
    for (let k = i; k < i + win; k++) {
      const s = samples[k], d = s - last;            // a first difference leans on the voice band
      energy += d * d;
      if ((s >= 0) !== (last >= 0)) crossings++;
      last = s;
    }
    prev = samples[i + hop - 1];
    frames.push({ t: i / sampleRate, e: Math.sqrt(energy / win), z: crossings / win });
  }
  if (!frames.length) return [];
  const sorted = frames.map(f => f.e).sort((a, b) => a - b);
  const top = sorted[Math.floor(sorted.length * 0.95)] || 1e-9, floor = sorted[Math.floor(sorted.length * 0.1)];
  const zs = frames.map(f => f.z).sort((a, b) => a - b), zMid = zs[zs.length >> 1];
  const sens = opts.sensitivity ?? 1;
  const out = [];
  let cur = null, since = -1e9, smooth = 0;
  for (const f of frames) {
    const level = Math.max(0, (f.e - floor) / (top - floor + 1e-9)) * sens;
    smooth = level > smooth ? level : smooth * 0.6 + level * 0.4;           // fast attack, soft release
    const bright = f.z > zMid * 1.35, dark = f.z < zMid * 0.7;
    let mouth = null;
    if (smooth > 0.78) mouth = 'big';
    else if (smooth > 0.45) mouth = dark ? 'oh' : 'ah';
    else if (smooth > 0.2) mouth = bright ? 'ee' : dark ? 'oo' : 'eh';
    if (mouth !== cur && f.t - since >= 0.07) { out.push({ t: Math.round(f.t * 1000), mouth }); cur = mouth; since = f.t; }
  }
  if (cur !== null) out.push({ t: Math.round(t1 * 1000), mouth: null });
  return out;
}
