import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { versionDeLaPantalla } from './vite.version.ts';

// Prioridades (docs/PRIORIDADES.md): app aparte, compilada a dist/prioridades y servida en /prioridades/.
export default defineConfig({
  root: 'web/prioridades',
  base: '/prioridades/',
  plugins: [react(), versionDeLaPantalla()],
  build: { outDir: '../../dist/prioridades', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:8787', '/login': 'http://localhost:8787', '/auth': 'http://localhost:8787' } },
});
