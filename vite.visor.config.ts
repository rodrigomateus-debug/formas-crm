import { defineConfig } from 'vite';
import { definirEmpresa, empresaEnHtml } from './vite.empresa.ts';

// El visor de Documentos (src/worker/documentos.ts): lo que ven los clientes en /d/<token>, sin login. Una compilación
// aparte, sin React (solo PDF.js), a dist/d/. El Worker sirve dist/d/index.html para cada enlace.
export default defineConfig({
  root: 'web/visor',
  base: '/d/',
  plugins: [empresaEnHtml()],
  define: definirEmpresa,
  build: { outDir: '../../dist/d', emptyOutDir: true },
  server: { fs: { allow: ['../..'] }, proxy: { '^/d/[A-Za-z0-9]+/(info|visita|senal|pdf|megusta|g)': 'http://localhost:8787' } },
});
