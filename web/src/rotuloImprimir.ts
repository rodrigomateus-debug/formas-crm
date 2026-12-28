// Imprimir los rótulos y recordar el papel: lo usan la ventana «Rótulos» (Rotulos.tsx) y el Rotulador (web/rotulador).
import { medidaRotulo, type MedidaRotulo } from './rotulo';
import './rotulos.css';

const PAPEL = 'crm:rotulos-papel';
export const papelGuardado = () => { try { return medidaRotulo(localStorage.getItem(PAPEL)).id; } catch { return medidaRotulo(null).id; } };
export const guardarPapel = (m: MedidaRotulo) => { try { localStorage.setItem(PAPEL, m); } catch { /* solo se recuerda */ } };

// Imprime la hoja desde un marco oculto, así sale con el tamaño del rótulo y no con el de la página del Hub.
export function imprimir(html: string) {
  return new Promise<void>((listo, mal) => {
    const f = document.createElement('iframe');
    f.className = 'rot-hoja'; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
    const sacar = () => window.setTimeout(() => f.remove(), 500);
    f.onload = async () => {
      const w = f.contentWindow!;
      for (let i = 0; i < 100 && !w.document.documentElement.dataset.listo; i++) await new Promise((r) => setTimeout(r, 50));
      const estado = w.document.documentElement.dataset.listo;
      if (estado !== 'si') { sacar(); mal(new Error(estado ? 'No entra todo en el rótulo: acortá la dirección o el destinatario.' : 'No se pudo preparar la impresión. Probá de nuevo.')); return; }
      w.onafterprint = sacar;
      w.focus(); w.print(); listo();
    };
    f.srcdoc = html;
    document.body.appendChild(f);
  });
}
