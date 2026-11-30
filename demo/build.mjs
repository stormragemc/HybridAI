import { access, cp, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

await mkdir('practice-dist', { recursive: true });
await Promise.all([
  cp('demo/index.html', 'practice-dist/index.html'),
  cp('demo/practice.css', 'practice-dist/practice.css'),
  cp('icons/icon48.png', 'practice-dist/icon48.png'),
  build({ entryPoints: ['demo/practice.js'], outfile: 'practice-dist/practice.js', format: 'esm',
    bundle: true, minify: true, target: 'chrome139', legalComments: 'eof' })
]);
if (await access('demo/Firelens-Evaluator.zip').then(() => true, () => false)) {
  await cp('demo/Firelens-Evaluator.zip', 'practice-dist/Firelens-Evaluator.zip');
}
