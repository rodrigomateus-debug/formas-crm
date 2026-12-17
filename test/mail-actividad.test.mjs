// Cómo se ve el cuerpo de un mail de Gmail en la actividad (web/src/mail.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limpiarMail, trozosMail } from '../web/src/mail.ts';

const MAIL = `Recibido, Janet. Ya consulto la fecha y te aviso.
Besos
Emi
[image: Maria Emilia Formosa][image: formas]
Maria Emilia Formosa
Ejecutiva de cuentas
11 6571 8718
<https://d5CKFv04.na1.hs-sales-engage.com/Ctc/ZY+23284/d5CKFv04/JI22-6qcW7lCdLW6lZ3l7W1ybrgr2BJ-xwW7bxDRT41qHMPW8Hl2>
formaspublicitarias.com <https://d5CKFv04.na1.hs-sales-engage.com/Ctc/otro-link-largo>`;

test('separa la firma, saca las imágenes y los links entre <…>', () => {
  const m = limpiarMail(MAIL);
  assert.equal(m.texto, 'Recibido, Janet. Ya consulto la fecha y te aviso.\nBesos\nEmi');
  assert.equal(m.firma, 'Maria Emilia Formosa\nEjecutiva de cuentas\n11 6571 8718\nformaspublicitarias.com');
  assert.ok(!m.firma.includes('hs-sales-engage'));
});

test('la firma con «--» también se separa; sin firma queda todo', () => {
  assert.deepEqual(limpiarMail('Hola\n-- \nJuan'), { texto: 'Hola', firma: 'Juan' });
  assert.deepEqual(limpiarMail('Solo texto\nen dos líneas'), { texto: 'Solo texto\nen dos líneas', firma: '' });
  // Un mail que es solo una imagen no deja el texto vacío por cortar en la primera línea.
  assert.equal(limpiarMail('[image: foto]\nMirá').texto, 'Mirá');
});

test('los links sueltos se acortan a su dominio', () => {
  const t = trozosMail('Ver https://www.formas.shop/p/123?utm=x, y https://ejemplo.com/a.');
  assert.deepEqual(t, [
    'Ver ', { url: 'https://www.formas.shop/p/123?utm=x', texto: 'formas.shop' },
    ', y ', { url: 'https://ejemplo.com/a', texto: 'ejemplo.com/a' }, '.',
  ]);
});

import { separarCita, nombreCorto, tamanoArchivo } from '../web/src/mail.ts';

test('la cita del mail anterior se separa aunque el «escribió:» venga en dos renglones', () => {
  const body = 'Reserva ok, se vence el 21-12\nSaludos\n\nEl mié, 16 dic 2026 a las 10:41, Proveedor Demo (<\nventas@proveedor-demo.com>) escribió:\n\n> Proveedor Demo\n>\n> Se recibió la reserva';
  const r = separarCita(body);
  assert.equal(r.propio, 'Reserva ok, se vence el 21-12\nSaludos');
  assert.ok(r.citado.startsWith('El mié, 16 dic 2026'));
  assert.ok(r.citado.includes('Se recibió la reserva') && !r.citado.includes('> '), 'sin los «>»');
});

test('otras citas: Outlook, «-----Original Message-----», «>» sueltos; sin cita queda todo', () => {
  assert.equal(separarCita('Dale\n\nDe: Juan <juan@x.com>\nEnviado: lunes\nPara: yo').propio, 'Dale');
  assert.equal(separarCita('Ok\n-----Original Message-----\nHola').propio, 'Ok');
  assert.equal(separarCita('Visto\n> línea 1\n> línea 2').citado, 'línea 1\nlínea 2');
  assert.deepEqual(separarCita('Solo texto\n> una cita de una línea no corta'), { propio: 'Solo texto\n> una cita de una línea no corta', citado: '' });
  // Un mail que empieza citando no queda vacío.
  assert.equal(separarCita('El lun escribió:\nhola').citado, '');
});

test('nombre corto y tamaño de archivo', () => {
  assert.equal(nombreCorto({ email: 'compras@x.com', nombre: '' }), 'compras');
  assert.equal(nombreCorto({ email: 'compras@x.com', nombre: 'Ana Gómez' }), 'Ana Gómez');
  assert.equal(tamanoArchivo(2048), '2 KB');
  assert.equal(tamanoArchivo(2.5 * 1024 * 1024), '2,5 MB');
});
