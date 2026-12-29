import { useState } from 'react';
import { Icon, useToast } from './lib';
import { htmlPrueba, medidaRotulo, type MedidaRotulo } from './rotulo';
import { imprimir } from './rotuloImprimir';

// Cómo dejar lista la impresora (29/12/2026; docs/ROTULOS.md). El papel lo decide el driver, no la página: si tiene cargada otra
// medida, el rótulo sale achicado o cortado. La usan la ventana «Rótulos» y el Rotulador.
export function AyudaImpresora({ medida }: { medida: MedidaRotulo }) {
  const toast = useToast();
  const [yendo, setYendo] = useState(false);
  const m = medidaRotulo(medida);
  const probar = async () => {
    setYendo(true);
    try { await imprimir(htmlPrueba(medida)); } catch (e) { toast((e as Error).message, true); }
    setYendo(false);
  };
  return (
    <details className="rot-ayuda">
      <summary>¿Sale achicado o cortado?</summary>
      <p>La impresora tiene cargado otro tamaño de papel. Se arregla una sola vez en cada computadora:</p>
      <ol>
        <li>En Windows, abrí <b>Impresoras y escáneres</b>, elegí la Zebra y entrá a <b>Preferencias de impresión</b>.</li>
        <li>Poné el papel en <b>{m.ancho} mm de ancho × {m.alto} mm de alto</b>, vertical, y guardá.</li>
        <li>Calibrá la impresora, para que reconozca dónde termina cada etiqueta.</li>
        <li>Al imprimir desde el Hub, en <b>Más ajustes</b>: ese mismo papel, márgenes <b>Ninguno</b> y escala <b>100</b>.</li>
      </ol>
      <button type="button" className="btn sm" disabled={yendo} onClick={() => void probar()}><Icon name="printer" size={15} />Imprimir etiqueta de prueba</button>
      <p>Está bien si se ven los cuatro lados del marco y la línea mide 80 mm con una regla.</p>
    </details>
  );
}
