import { build } from 'esbuild';

// The two small files of the shell, bundled into one file each. "electron" itself is provided by the program.
await build({
  entryPoints: { main: 'src/main.ts', preload: 'src/preload.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  minify: true,
  sourcemap: false,
});
console.log('desktop shell built');
