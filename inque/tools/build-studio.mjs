// Packs the studio into one self-contained page: dist/inque-studio.html
//   node tools/build-studio.mjs        (needs: npm install, and c64/engine.prg)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const faces = fs.readdirSync(path.join(root, 'face')).filter(f => f.endsWith('.face')).sort((a, b) => (a === 'inque.face' ? -1 : b === 'inque.face' ? 1 : a.localeCompare(b)));
const shows = fs.readdirSync(path.join(root, 'shows')).filter(f => f.endsWith('.show')).sort();
const engine = fs.readFileSync(path.join(root, 'c64/engine.prg')).toString('base64');
fs.writeFileSync(path.join(root, 'studio/assets.gen.mjs'),
  '// Made by tools/build-studio.mjs from c64/engine.prg, face/*.face and shows/*.show. Do not edit.\n' +
  `export const ENGINE = ${JSON.stringify(engine)};\n` +
  `export const FACES = ${JSON.stringify(faces.map(f => read('face/' + f)))};\n` +
  `export const SHOWS = ${JSON.stringify(shows.map(f => ({ id: 'b-' + f.replace(/^\d+-/, '').replace(/\.show$/, ''), name: f.replace(/^\d+-/, '').replace(/\.show$/, '').replace(/-/g, ' '), text: read('shows/' + f) })))};\n`);

const out = await build({ entryPoints: [path.join(root, 'studio/app.mjs')], bundle: true, format: 'iife', write: false, minify: false, target: 'es2020', charset: 'utf8' });
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = read('studio/index.html').replace('/*CSS*/', () => read('studio/studio.css')).replace('/*JS*/', () => js);
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/inque-studio.html'), html);
console.log(`dist/inque-studio.html: ${(html.length / 1024).toFixed(0)} KB`);
