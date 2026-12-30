import { useState } from 'react';

// Una marca del cliente (docs/MARCAS.md): su imagen, si tiene, en lugar del nombre (Ro, 30/12/2026). El nombre queda para el lector de pantalla y al
// pasar el mouse, y vuelve a verse si la imagen no carga.
export interface Marca { id: number; company_id: number; empresa: string; nombre: string; imagen: string | null }

// Un logo blanco con fondo transparente no se ve sobre claro: va sobre oscuro. Se mira la imagen ya cargada, achicada.
function esClara(img: HTMLImageElement) {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 24;
    const x = c.getContext('2d', { willReadFrequently: true });
    if (!x) return false;
    x.drawImage(img, 0, 0, 24, 24);
    const d = x.getImageData(0, 0, 24, 24).data;
    let luz = 0, peso = 0, vacios = 0;
    for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] / 255; if (a < 0.1) vacios++; luz += a * (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]); peso += a; }
    return vacios > 58 && peso > 0 && luz / peso > 215;   // con al menos un 10 % transparente
  } catch { return false; }
}

export function MarcaNombre({ marca, grande }: { marca: Pick<Marca, 'nombre' | 'imagen'>; grande?: boolean }) {
  const [rota, setRota] = useState<string | null>(null);
  const [clara, setClara] = useState(false);
  if (!marca.imagen || rota === marca.imagen) return <span className="marca-nombre">{marca.nombre}</span>;
  return <span className={`marca-img${grande ? ' grande' : ''}${clara ? ' oscura' : ''}`} title={marca.nombre}>
    <img src={marca.imagen} alt={marca.nombre} onLoad={(e) => setClara(esClara(e.currentTarget))} onError={() => setRota(marca.imagen)} /></span>;
}
