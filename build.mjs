import { cp, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

await mkdir('dist', { recursive: true });
const staticFiles = ['manifest.json', 'popup.html', 'popup.css'];
await Promise.all([
  ...staticFiles.map((name) => cp(`root/${name}`, `dist/${name}`)),
  cp('icons', 'dist/icons', { recursive: true }),
  build({
    entryPoints: ['root/popup.js', 'root/background.js', 'root/content.js', 'root/detector.js'],
    outdir: 'dist',
    format: 'iife',
    bundle: true,
    platform: 'browser',
    target: 'chrome139',
    minify: true,
    legalComments: 'eof'
  })
]);
