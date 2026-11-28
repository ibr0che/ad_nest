import { defineConfig } from 'tsup';

export default defineConfig({
  // The API, and the background worker as its own process.
  entry: ['src/server.ts', 'src/worker.ts'],
  format: ['esm'],
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // The shared package ships TypeScript source, so bundle it into the output.
  noExternal: ['@adnest/shared'],
});
