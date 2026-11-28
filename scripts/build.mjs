import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';
await mkdir('dist', { recursive: true });
await build({
  entryPoints: ['client/main.jsx'], outfile: 'dist/app.js',
  bundle: true, minify: true, jsx: 'automatic', target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' }
});
await Promise.all(['index.html', 'style.css'].map(file => copyFile('client/' + file, 'dist/' + file)));
