import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { VersionNueva } from '../../src/VersionNueva';
import './estilos.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <VersionNueva archivo={`${import.meta.env.BASE_URL}version.json`} nombre="Prioridades" />
  </StrictMode>,
);

// Para poder instalarla (public/sw.js).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const base = import.meta.env.BASE_URL;
    navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => { /* sin service worker anda igual */ });
  });
}
