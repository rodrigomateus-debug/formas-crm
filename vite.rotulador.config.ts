import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { definirEmpresa, empresaEnHtml, temaEmpresa } from './vite.empresa.ts';
import { versionDeLaPantalla } from './vite.version.ts';

// Rotulador (docs/ROTULOS.md): los rótulos de las cajas en una página aparte, compilada a dist/rotulador y servida en /rotulador/.
export default defineConfig({
  root: 'web/rotulador',
  base: '/rotulador/',
  plugins: [react(), empresaEnHtml(), temaEmpresa(), versionDeLaPantalla()],
  define: definirEmpresa,
  build: { outDir: '../../dist/rotulador', emptyOutDir: true },
  server: { fs: { allow: ['../..'] }, proxy: { '/api': 'http://localhost:8787', '/login': 'http://localhost:8787', '/auth': 'http://localhost:8787', '/fuentes': 'http://localhost:8787' } },
});
