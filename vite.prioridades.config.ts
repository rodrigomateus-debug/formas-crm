import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// «Prioridades»: la app aparte para el celular (pedido de Ro del 18/12/2026, docs/PRIORIDADES.md). Solo la bandeja de lo que
// le toca a cada uno, sin el resto del Hub. Usa el mismo login (la cookie de sesión del Hub vale para todo hub.formas.ar) y
// las rutas /api/bandeja*. Se compila después de la interfaz del Hub, a dist/prioridades/, y Cloudflare la sirve en /prioridades/.
export default defineConfig({
  root: 'web/prioridades',
  base: '/prioridades/',
  plugins: [react()],
  build: { outDir: '../../dist/prioridades', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:8787', '/login': 'http://localhost:8787', '/auth': 'http://localhost:8787' } },
});
