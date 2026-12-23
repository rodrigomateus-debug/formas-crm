# Propietarios anteriores (pedido de Rodrigo del 17/12/2026)

En **Contactos** y **Empresas**, la propiedad **«Propietarios anteriores»** lista con su foto a quienes tuvieron el
registro antes que el propietario de hoy, para saber a quién preguntar por cualquier duda.

## Cómo se calcula

- Sale del historial de «Propietario» (tabla `changes`, `prop = 'owner_id'`): `src/worker/propietariosCalc.ts`.
- Entra quien lo tuvo **al menos 30 días**, sumando todas sus veces. El mínimo es solo para que un error de tipeo o un
  cambio por equivocación que se corrige enseguida no ensucie la lista (en el detalle aparecen aparte, como `de_paso`).
- No incluye al propietario de hoy. Si alguien lo tuvo, lo dejó y lo volvió a tomar, no figura mientras lo tenga.
- Los que ya no están en Formas siguen apareciendo (son para quienes más sirve), con «ya no está» en el filtro y en la
  ficha.
- Se guarda en la propiedad (ids separados por «;», del más reciente al más viejo) para que la tabla, el orden, el
  filtro, exportar y el conector la usen como cualquier otra. Es de solo lectura: nadie la edita.

### Cuándo se actualiza

- Al cambiar el propietario desde el Hub (pantalla, celular, conector, editar en lote): en el momento (`updateRecord`).
- Al combinar dos registros: se recalcula con el historial del que queda (no se copia la del duplicado).
- Al eliminar un usuario y pasar sus registros a otro, y cuando la carga de HubSpot cambia un propietario: el registro va a
  la cola `propietarios_cola` y el [mantenimiento](SALUD.md#trabajo-que-se-puede-postergar) procesa hasta 300 por turno (`drenarCola`).
- Los registros que ya tenían cambios de propietario antes de esto los anotó la migración `0168` en la misma cola.

## Datos viejos (HubSpot)

HubSpot no mandó el historial de propietarios: el Hub solo tiene el propietario del momento en que se cargó cada
registro. Por eso:

- Para el primer tramo se cuenta **desde la fecha de creación** del registro (la de HubSpot) hasta el primer cambio hecho en
  el Hub. Quien lo tenía al cargarse figura como anterior si pasó más de un mes. La ficha lo aclara («Desde que se cargó de
  HubSpot»).
- Los propietarios que hubo en HubSpot antes de esa carga **no se conocen**. Se podrían completar una sola vez leyendo el
  historial de `hubspot_owner_id` de HubSpot (que sí tiene fechas), pero eso es traer datos de HubSpot y está frenado por
  pedido de Rodrigo (16/12/2026): queda para cuando él lo decida.
- Hasta ahora la carga de HubSpot cambiaba el propietario sin dejar rastro en el historial; desde este cambio lo anota
  (`source = 'hubspot'`), así no se pierde si se vuelve a sincronizar.

## Qué no es

- **No es el propietario.** No entra en el filtro rápido «Propietario», ni en «Míos», ni en «Sin asignar», ni en el
  tablero agrupado por propietario, ni en las búsquedas por `owner_id`.
- **No da permisos.** Un propietario anterior no pasa a ver ni a editar el registro por eso: lo que ve cada perfil sigue
  igual ([PERFILES.md](PERFILES.md)).

## Dónde se ve

- **Tabla** de Contactos y Empresas: columna «Propietarios anteriores» (foto y nombre de los dos más recientes y «+N»),
  ordenable (por el nombre del más reciente).
- **Filtro propio** «Propietarios anteriores» en la fila de filtros de Contactos y Empresas, con foto, aparte de
  «Propietario»; también en «Filtros» (es alguno de / no es ninguno de / tiene valor / está vacío). Se guarda en la vista.
- **Ficha**: en «Información», debajo de «Propietario», cada uno con cuánto tiempo lo tuvo y hasta cuándo. «Historial»
  abre el historial de «Propietario».
- **Perfiles**: lo ven todos los que ven el registro (Comercial, Back office, Marketing, Admin, y Producción/Logística en
  los proveedores e impresores). Nadie lo edita.
- **Conector**: `propietarios_anteriores` (detalle de un registro) y `search_records` con
  `{ prop: "propietarios_anteriores", op: "in", values: [id] }`.
