import { defineConfig } from 'vite';

// Bundles the server and its workspace packages into one self-contained file.
export default defineConfig({
  build: { ssr: 'src/main.ts', outDir: process.env.BUILD_DIR ?? 'dist', target: 'node22', rollupOptions: { output: { entryFileNames: 'main.js' } } },
  ssr: { noExternal: true },
});
