// Prueba de PANTALLA: tocar el mail en Configuración → Usuarios lo cambia (23/12/2026). Necesita `npm run build` y `npm run dev`.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const CRM = process.env.CRM_URL ?? 'http://localhost:8787';
let chromium = null, motivo = '';
try { ({ chromium } = await import('playwright')); } catch (e) { motivo = `sin playwright (${e.message})`; }
let navegador = null;
if (chromium) {
  try { navegador = await chromium.launch(); } catch (e) { motivo = `sin Chromium (${e.message.split('\n')[0]})`; }
}
if (!navegador && process.env.CI) throw new Error(`Las pruebas de pantalla tienen que correr en CI: ${motivo}`);
const opciones = navegador ? {} : { skip: motivo };
test.after(() => navegador?.close());

test('pantalla Usuarios: cambiar el mail de ingreso', opciones, async () => {
  const RUN = Date.now().toString(36);
  const alta = async (nombre) => (await (await fetch(`${CRM}/api/users`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${nombre.toLowerCase()}.${RUN}@formas.ar`, name: `${nombre} Ejemplo ${RUN}`, role: 'member', profile: 'comercial' }) })).json());
  const u = await alta('Paula'), otra = await alta('Otra');
  const nuevo = `paula.${RUN}@formaspublicitarias.com`;
  for (const viewport of [{ width: 1400, height: 800 }, { width: 390, height: 800 }]) {
    const p = await navegador.newPage({ viewport });
    p.setDefaultTimeout(15000);
    try {
      await p.goto(`${CRM}/settings`);
      await p.getByRole('textbox', { name: 'Buscar usuarios' }).fill(u.name);
      await p.getByRole('button', { name: `Cambiar el mail de ${u.name}` }).click();
      const campo = p.getByLabel('Mail con el que entra');
      const guardar = p.getByRole('button', { name: 'Guardar', exact: true });
      if (viewport.width > 1000) {
        assert.equal(await campo.inputValue(), u.email);
        assert.equal(await guardar.isDisabled(), true, 'sin cambios no se guarda');
        // Uno que ya está en uso: el error queda en el cuadro y no se pierde lo escrito.
        await campo.fill(otra.email);
        await guardar.click();
        await p.getByRole('alert').filter({ hasText: 'Ya hay un usuario con ese mail' }).waitFor();
        assert.equal(await campo.inputValue(), otra.email);
        await campo.fill(nuevo);
        await guardar.click();
        await p.getByRole('button', { name: `Cambiar el mail de ${u.name}` }).filter({ hasText: nuevo }).waitFor();
      } else {
        assert.equal(await campo.inputValue(), nuevo);
        const caja = await guardar.boundingBox();
        assert.ok(caja && caja.x >= 0 && caja.x + caja.width <= viewport.width, 'el cuadro entra en el celular');
      }
    } finally { await p.close(); }
  }
});
