import type { Ctx, Env, User } from './env';
import { HttpError } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Salud del Hub desde Claude (pedido de Rodrigo del 17/12/2026; errores.ts, docs/SALUD.md): la lista de errores anotados
// (servidor, pantalla, tareas programadas y conector) y marcarlos resueltos o volver a abrirlos. Solo administradores, como
// Configuración → Salud del Hub; pasa por las mismas rutas (mcpPuente.ts). Es lo que lee la guardia de Claude para
// encontrar qué arreglar. También los chequeos de datos (chequeos.ts): arreglar uno cambia datos y solo se hace si el
// usuario lo pide (decisión de Rodrigo del 17/12/2026: los arreglos de datos nunca se aplican solos).

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}
const soloAdmin = (u: User) => u.role === 'admin';

export const SALUD_TOOLS: Tool[] = [
  {
    name: 'salud_errores',
    description: 'Salud del Hub (solo administradores): los errores que tuvo el Hub, agrupados (el mismo error con otro número de pedido cuenta como uno). '
      + 'Cada uno trae origen (servidor = una ruta de la API que contestó 500; pantalla = algo que se rompió en el navegador; tarea = una tarea programada; '
      + 'conector = una herramienta de Claude; humo = la prueba de humo después de un deploy), ruta, mensaje, detalle (stack), veces, primera y última vez, personas que lo tuvieron y si se reabrió '
      + '(volvió a pasar después de marcarlo resuelto). `estado`: abiertos (por defecto), resueltos o todos. Para arreglar uno, buscá la ruta y el '
      + 'mensaje en el código de formas-crm, abrí un PR con el arreglo y su prueba, y marcalo con salud_error_marcar con el link del PR en la nota.',
    readOnly: true,
    ver: soloAdmin,
    inputSchema: {
      type: 'object',
      properties: {
        estado: { type: 'string', enum: ['abiertos', 'resueltos', 'todos'] },
        origen: { type: 'string', enum: ['servidor', 'pantalla', 'tarea', 'conector', 'humo'] },
        limite: { type: 'integer', description: 'Cuántos traer (1 a 300, por defecto 100), los más recientes primero.' },
      },
    },
    run: async (a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/salud/errores', { query: { estado: a.estado, origen: a.origen, limite: a.limite } }),
  },
  {
    name: 'salud_error_marcar',
    description: 'Salud del Hub (solo administradores): marca un error como resuelto (resuelto: true) o lo vuelve a abrir (false), con una `nota` '
      + 'opcional de qué se hizo (por ejemplo «PR #390»). Si después vuelve a pasar, se reabre solo. `firma`: la que trae salud_errores.',
    ver: soloAdmin,
    inputSchema: {
      type: 'object',
      properties: { firma: { type: 'string' }, resuelto: { type: 'boolean' }, nota: { type: 'string' } },
      required: ['firma', 'resuelto'],
    },
    run: async (a, ctx, env, _base, exec) => {
      if (!a.firma) throw new HttpError(400, 'Falta `firma` (la da salud_errores).');
      await llamarApi(env, ctx, exec, 'PATCH', `/salud/errores/${encodeURIComponent(a.firma)}`, { body: { resuelto: a.resuelto, nota: a.nota } });
      return { ok: true, mensaje: a.resuelto ? 'Marcado como resuelto. Si vuelve a pasar, se reabre solo.' : 'Vuelve a estar abierto.' };
    },
  },
  {
    name: 'salud_chequeos',
    description: 'Salud del Hub (solo administradores): los chequeos de datos que corren todas las madrugadas (proveedores o impresores atados a '
      + 'empresas combinadas o archivadas, subartículos sin su artículo, PDV repetidos, empresas con el mismo CUIT, asociaciones y Producción de '
      + 'registros combinados). Cada uno trae cuántos encontró, hasta 10 ejemplos con su link, desde cuándo y si tiene arreglo seguro (`arreglo`). '
      + 'Con `correr: true` los vuelve a correr ahora (como mucho una vez por minuto). Los arreglos de datos NO se aplican solos: proponéselos '
      + 'al usuario y usá salud_chequeo_arreglar solo si él lo pide.',
    ver: soloAdmin,
    inputSchema: { type: 'object', properties: { correr: { type: 'boolean', description: 'true: correrlos ahora antes de contestar.' } } },
    run: async (a, ctx, env, _base, exec) => (a.correr
      ? llamarApi(env, ctx, exec, 'POST', '/salud/chequeos/correr')
      : llamarApi(env, ctx, exec, 'GET', '/salud/chequeos')),
  },
  {
    name: 'salud_chequeo_arreglar',
    description: 'Salud del Hub (solo administradores): aplica el arreglo seguro de un chequeo de datos (los que traen `arreglo` en salud_chequeos), '
      + 'como el botón «Arreglar» de la pantalla. Cambia datos del Hub: usala SOLO cuando el usuario lo pidió para ese chequeo. Devuelve cuántos '
      + 'arregló y cuántos quedan.',
    ver: soloAdmin,
    inputSchema: { type: 'object', properties: { clave: { type: 'string', description: 'La clave del chequeo (la da salud_chequeos).' } }, required: ['clave'] },
    run: async (a, ctx, env, _base, exec) => {
      if (!a.clave) throw new HttpError(400, 'Falta `clave` (la da salud_chequeos).');
      const r = await llamarApi(env, ctx, exec, 'POST', `/salud/chequeos/${encodeURIComponent(a.clave)}/arreglar`) as { arreglados: number; quedan: number };
      return { ok: true, arreglados: r.arreglados, quedan: r.quedan };
    },
  },
  {
    name: 'salud_humo',
    description: 'Salud del Hub (solo administradores): cómo salió la última prueba de humo, la que abre las pantallas principales de producción '
      + 'en un navegador después de cada deploy y cada mañana hábil (solo mira, no cambia nada). Trae cuándo, si salió bien, cuántas pantallas '
      + 'abrió, qué falló en cuál, el commit publicado y el link a la corrida de GitHub. Lo que falla también queda en salud_errores con origen humo.',
    readOnly: true,
    ver: soloAdmin,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/salud/humo'),
  },
  {
    name: 'salud_base',
    description: 'Salud del Hub (solo administradores): la solidez de la base D1 de todo el Hub, para ver venir los problemas de escala. Trae el '
      + '`semaforo` (verde, amarillo o rojo) y `alertas` (nivel, titulo, detalle y un `arreglo` sugerido): base cerca del límite de 10 GB o '
      + 'creciendo rápido, tablas que crecen más de 25 % por semana, consultas pesadas, que leen de más o que recorren una tabla grande entera '
      + '(con su plan de EXPLAIN QUERY PLAN), minutos con la base muy ocupada y qué consulta fue, escrituras masivas y tareas programadas que '
      + 'tardan de más o se pisan. También el `informe` del día (tamaño, totales por día, filas por tabla, consultas más pesadas de las últimas '
      + '24 h y `tiemposApi` con tiempos por grupo, rutas, porcentaje calculable de D1 ocupada y uso de la caché), la `historia` y las `corridas` de las tareas programadas con el total de `postergadas` de mantenimiento. Lo mide el workflow «Solidez de la base» a las 4:40. Para arreglar: '
      + 'buscar la consulta en el código de formas-crm y proponer el índice (migración nueva) o el cambio de la consulta en un PR con su prueba; '
      + 'nunca cambiar datos.',
    readOnly: true,
    ver: soloAdmin,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/salud/base'),
  },
  {
    name: 'salud_resumen',
    description: 'Salud del Hub (solo administradores): TODO junto, para empezar por acá. El `riesgo` de que el Hub (o algo que frena el trabajo) '
      + 'falle en los próximos 7 días, en %, el de ayer (`riesgoAyer`), los 3 `motivos` que más pesan, los 7 `frentes` (base de datos, servidor, '
      + 'publicaciones, acceso, conexiones con otros servicios, tareas programadas, datos y código) con su color, y todas las `alertas` de las '
      + 'cinco partes (errores, chequeos de datos, prueba de humo y solidez de la base) con su arreglo sugerido. En `beta`, lo que está en prueba, si ya cumplió todo (`lista`) y qué le falta. Es lo que lee la guardia de '
      + 'Claude cada mañana; para el detalle de cada parte, salud_base, salud_errores, salud_chequeos y salud_humo.',
    readOnly: true,
    ver: soloAdmin,
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, ctx, env, _base, exec) => llamarApi(env, ctx, exec, 'GET', '/salud/resumen'),
  },
];
