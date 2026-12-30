# Marcas del cliente

Idea del buzón y pedido de Ro del 30/12/2026. Una empresa puede tener varias marcas: unidades de negocio distintas de la misma empresa, cada una
con sus logos. En beta (`marcas-cliente`).

- **No son las razones sociales**, que son administrativas ([GRUPOS.md](GRUPOS.md)), ni las marcas de los productos de formas.shop.
- En la ficha se llaman «Marcas»; donde haga falta aclarar, «Marcas del cliente». Nunca «unidad de negocio», que ya es Shop, Corporate y NoEstres.
- Cuenta como marca lo que tiene logo propio y se le vende por separado. No van plantas, áreas ni programas internos.

## Dónde está

- **Empresa → pestaña Marcas** (`web/src/pages/Marcas.tsx`; en el celular, una sección): cada marca con sus logos, y los generales al final. Se
  sube un logo directo a una marca, o se lo pasa desde su cuadro («Marca»).
- **La imagen** (`MarcaNombre.tsx`): un PNG (también JPG o WebP, hasta 2 MB) que se muestra en lugar del nombre en todas las pantallas. También
  se puede usar un logo de la marca que ya esté en PNG. Si no carga, vuelve el nombre. Un logo blanco con fondo transparente va sobre oscuro. Es
  solo para mostrar: el original para producir va en los logos.
- **Tarjeta «Logos»** y el cuadro para elegir el logo de un producto: agrupados por marca ([LOGOS.md](LOGOS.md)).
- **Empresas → Marcas para confirmar**: las propuestas de todas las empresas de cada persona. Sin nada pendiente no se ve.

Las marcas se ven en todas las empresas que **se miden junto**, sin repetirlas en cada una. En las que se miden aparte, no.

## Cómo se cargan sin ir de a una

Una vez por semana, de noche, `proponerMarcas` mira los nombres de los negocios, los logos y los cargos de los contactos. Propone lo que se repite
en un cliente y casi no aparece en los demás (`marcasPropuestas.ts`), solo si le encuentra dos o más. Saca productos, áreas, siglas internas y lugares.
Medido el 30/12/2026 con títulos reales de 16 clientes grandes: 36 de 54 propuestas eran marcas (dos de cada tres). Una marca nombrada una sola vez
no se propone: se agrega a mano o la propone Claude. Se suman las que encontró «Información» y las
que proponga Claude (`marcas_cambiar`, `proponer`). **Siempre las confirma una persona**, y lo descartado no vuelve.

## Permisos

| Quién | Qué |
| --- | --- |
| Quien tiene la empresa, su back office y administradores | Crean, confirman, renombran, quitan y cambian la imagen |
| Las demás personas que ven la empresa | Ven las marcas y usan sus logos. Las propuestas no |
| Quien ve la empresa en resumen | Solo los nombres |
| Producción, Logística y Depósito | Como hoy con los logos: no crean ni cambian marcas |

A qué marca va cada logo lo cambia quien ya puede cambiar los logos.

## Datos

Migración 0247: `marcas_cliente` (`estado`: activa, propuesta o descartada; la imagen, en R2 bajo `marcas/`) y `logos.marca_id`. El campo «Marcas» de
la empresa se arma solo con las activas y es de solo lectura: sirve para buscar, filtrar y ver la columna. Al combinar empresas, las marcas que se
llaman igual quedan en una, con todos sus logos. Quitar una marca pasa sus logos a los generales. En Drive, los logos subidos a una marca van a
`<empresa>/Logos/<marca>`; si después cambian de marca, el archivo no se mueve.

Desde Claude: `marcas_ver`, `marcas_cambiar`, `marcas_imagen` y `logo_cambiar` con `marca_id`. Un administrador puede buscar propuestas en el momento con
`POST /api/marcas/buscar`. Pruebas: `test/marcas.test.mjs`, `test/marcas-propuestas.test.mjs` y `test/pantalla-marcas.test.mjs`.

## Lo que sigue

2. La marca en contactos, negocios y bocetos. 3. En pedidos, Producción y Depósito. 4. En reportes.
