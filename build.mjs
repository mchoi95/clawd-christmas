import * as esbuild from 'esbuild';
import fs from 'fs';
const r = await esbuild.build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'esm', write: false, target: ['es2020', 'safari15'], legalComments: 'none' });
const js = r.outputFiles[0].text;
let html = fs.readFileSync('index.html', 'utf8');
html = html.replace('<script type="module" src="./src/main.js"></script>', () => `<script type="module">${js.replace(/<\/script/g, '<\\/script')}</script>`);
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/index.html', html);
console.log('dist/index.html', (html.length / 1024).toFixed(0) + ' KB');
