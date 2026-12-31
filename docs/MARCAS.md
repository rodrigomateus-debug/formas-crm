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

- **Contacto y negocio** (`MarcaRegistro.tsx`; también en la vista previa y el celular): arriba, de qué marca es. Puede ser de varias. Si la empresa
  no tiene marcas, no se ve.
- **En cada marca de la empresa** (`MarcaTodo.tsx`): Logos, Contactos, Negocios y Bocetos.
- **Listas**: columna y filtro «Marca del cliente» en Contactos y Negocios, y el buscador los encuentra por la marca.

Las marcas se ven en todas las empresas que **se miden junto**, sin repetirlas en cada una. En las que se miden aparte, no.

## Cómo se cargan sin ir de a una

Una vez por semana, de noche, `proponerMarcas` mira los nombres de los negocios, los logos y los cargos de los contactos. Propone lo que se repite
en un cliente y casi no aparece en los demás (`marcasPropuestas.ts`), solo si le encuentra dos o más. Saca productos, áreas, siglas internas y lugares.
Medido el 30/12/2026 con títulos reales de 16 clientes grandes: 36 de 54 propuestas eran marcas (dos de cada tres). Una marca nombrada una sola vez
no se propone: se agrega a mano o la propone Claude. Se suman las que encontró «Información» y las
que proponga Claude (`marcas_cambiar`, `proponer`). **Siempre las confirma una persona**, y lo descartado no vuelve.

## La marca en contactos, negocios y bocetos

El Hub **sugiere y una persona confirma**; nada se marca solo (`marcasRegistros.ts`). Vale la primera pista que diga algo:

- Negocio: el nombre, el logo elegido para un producto y la marca confirmada de sus contactos.
- Contacto: el cargo y la casilla (ana@brumal.com.ar).

Medido el 30/12/2026 con 798 negocios y 629 contactos reales de 13 clientes grandes, con sus marcas ya cargadas: de 202 negocios que dicen una marca,
182 bien, 2 a medias y 18 sin sugerencia; ninguna equivocada. De 37 contactos, 36. Lo que se escapa son abreviaturas y errores de tipeo. Los demás
no dicen ninguna marca.

A lo que se dice que no, no se vuelve a sugerir. **Ordenar lo anterior**, en la pestaña Marcas de la empresa, junta los contactos y negocios viejos con
su marca propuesta y se confirman todos de una vez; lo destildado queda descartado. Los que no tienen ninguna pista se cuentan y se eligen en su ficha.

**Los bocetos no se marcan a mano.** Son de la marca del logo elegido para ese producto; si no hay, de la que nombra el archivo o el producto; si no, de
las de su negocio; y si no, de la que nombra el pedido o negocio. Buscar bocetos por una marca trae los de esa marca y no todos los de la empresa.
«Usados antes» muestra primero los de la marca del registro, y el logo sugerido es el de esa marca.

## Permisos

| Quién | Qué |
| --- | --- |
| Quien tiene la empresa, su back office y administradores | Crean, confirman, renombran, quitan y cambian la imagen |
| Las demás personas que ven la empresa | Ven las marcas y usan sus logos. Las propuestas no |
| Quien ve la empresa en resumen | Solo los nombres |
| Producción, Logística y Depósito | Como hoy con los logos: no crean ni cambian marcas |

La marca de un contacto o negocio la elige quien puede cambiarlo, aunque la empresa sea de otra persona. Producción, Logística y Depósito, no; Marketing, solo
en contactos. «Ordenar lo anterior» es de quien tiene la empresa, y alcanza solo a los registros que puede cambiar. Tener una marca no da permiso para ver
nada nuevo: las listas y las cuentas de cada marca muestran lo que esa persona ya ve.

A qué marca va cada logo lo cambia quien ya puede cambiar los logos.

## Datos

Migración 0247: `marcas_cliente` (`estado`: activa, propuesta o descartada; la imagen, en R2 bajo `marcas/`) y `logos.marca_id`. El campo «Marcas» de
la empresa se arma solo con las activas y es de solo lectura: sirve para buscar, filtrar y ver la columna. Al combinar empresas, las marcas que se
llaman igual quedan en una, con todos sus logos. Quitar una marca pasa sus logos a los generales. En Drive, los logos subidos a una marca van a
`<empresa>/Logos/<marca>`; si después cambian de marca, el archivo no se mueve.

Migración 0251: `marca_registros` (`estado`: si o no) y el campo `marcas` de contactos y negocios, de solo lectura, que se arma con las activas
(`marcasTexto.ts`). Se reescribe al renombrar, quitar o recuperar una marca y al combinar, sin tocar la fecha de modificación.

Desde Claude: `marca_de_registro`, `marcas_ordenar`, `marcas_ver` (con `marca_id` y `que`, lo de una marca), `marcas_cambiar`, `marcas_imagen` y `logo_cambiar` con `marca_id`. Un administrador puede buscar propuestas en el momento con
`POST /api/marcas/buscar`. Pruebas: `test/marcas.test.mjs`, `test/marcas-propuestas.test.mjs`, `test/marcas-registros.test.mjs`, `test/pantalla-marcas.test.mjs`
y `test/pantalla-marcas-registros.test.mjs`.

## Lo que sigue

3. En pedidos, Producción y Depósito. 4. En reportes.
