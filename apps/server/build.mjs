import { build } from 'esbuild';

// Workspace code is bundled; npm packages stay outside, because some carry native files.
await build({
  entryPoints: ['src/index.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  plugins: [
    {
      name: 'external-packages',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (a) => (a.path.startsWith('@agentverse/') || /^[A-Za-z]:[\\/]/.test(a.path) ? undefined : { path: a.path, external: true }));
      },
    },
  ],
});
console.log('server built');
