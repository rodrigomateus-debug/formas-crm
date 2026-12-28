import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { definirEmpresa, empresaEnHtml, temaEmpresa } from './vite.empresa.ts';
import { versionDeLaPantalla } from './vite.version.ts';

// La interfaz vive en web/ y se compila a dist/, que el Worker sirve como assets estáticos.
export default defineConfig({
  root: 'web',
  plugins: [react(), empresaEnHtml(), temaEmpresa(), versionDeLaPantalla()],
  define: definirEmpresa,
  build: { outDir: '../dist', emptyOutDir: true },
  server: {
    fs: { allow: ['..'] },   // src/empresa.ts está fuera de web/
    proxy: {
      '/api': 'http://localhost:8787',
      '/mcp': 'http://localhost:8787',
      '/hooks': 'http://localhost:8787',
      '/hubspot': 'http://localhost:8787',
    },
  },
});
