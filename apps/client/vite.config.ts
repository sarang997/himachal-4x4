import { defineConfig } from 'vite';

const server = process.env.SERVER_ORIGIN ?? 'http://127.0.0.1:2567';

export default defineConfig(({ mode }) => ({
  build: { target: 'es2022', outDir: mode === 'bench' ? 'dist-bench' : (process.env.BUILD_DIR ?? 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 6000 },
  server: { port: 5173, proxy: { '/health': server, '/net': { target: server, ws: true, rewrite: (path) => path.replace(/^\/net/, '') } } },
}));
