import type { Ctx, Env } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// EOS desde Claude (eosEquipos.ts, eosReunion.ts, docs/EOS.md). Por las rutas de la pantalla (mcpPuente.ts), con los mismos
// permisos: cada uno ve y maneja solo los equipos en los que participa, sea administrador o no; las notas de una reunión no se
// ven hasta que cargaron todos, y el repaso y lo que se habló, solo los que estuvieron.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}
const N = { type: 'number' }, T = { type: 'string' }, B = { type: 'boolean' };
const EQUIPO = { type: 'number', description: 'Id del equipo (sale de «eos» sin parámetros).' };
const DUENIO = { type: 'number', description: 'Id de quien queda a cargo; tiene que participar del equipo.' };
const REUNION = { type: 'number', description: 'Id de la reunión (sale de «eos» o de «eos_reuniones»).' };
const VINCULOS = { type: 'array', description: 'Solo al anotarlo: lo que va vinculado, hasta 10. Cada uno {registro: id} (contacto, empresa, negocio o pedido, de search_records), {documento: id} (de documentos) o {url, nombre} (un link https). A algo ya anotado, eos_vincular.',
  items: { type: 'object', properties: { registro: { type: 'number' }, documento: { type: 'number' }, url: { type: 'string' }, nombre: { type: 'string' } } } };
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const menos = (a: Record<string, any>, ...k: string[]) => Object.fromEntries(Object.entries(a).filter(([x, v]) => !k.includes(x) && v !== undefined));
// Sin id, crea; con id, cambia; con borrar, lo saca de la lista.
const guarda = (ruta: string): Tool['run'] => (a, ctx, env, _b, exec) => (a.id
  ? a.borrar ? llamarApi(env, ctx, exec, 'DELETE', `/eos/${ruta}/${a.id}`) : llamarApi(env, ctx, exec, 'PATCH', `/eos/${ruta}/${a.id}`, { body: menos(a, 'id', 'equipo', 'borrar', 'vinculos') })
  : llamarApi(env, ctx, exec, 'POST', `/eos/equipos/${a.equipo}/${ruta}`, { body: menos(a, 'equipo', 'borrar') }));

export const EOS_TOOLS: Tool[] = [
  {
    name: 'eos',
    description: 'EOS: sin parámetros, los equipos en los que participás. Con equipo, todo lo suyo: tablero (los valores van de la semana más nueva a la más vieja, en el orden de «semanas»), '
      + 'rocas con su estado («va»: camino, riesgo, fuera, hecha…), asuntos por votos, to-dos, uno a uno, titulares y la reunión en curso o la última. Lo que cambia poco (Responsables, la Visión, The Formas Way) está en eos_fijo. Solo lo ve quien participa.',
    readOnly: true, inputSchema: obj({ equipo: EQUIPO }),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', a.equipo ? `/eos/equipos/${a.equipo}?fijo=0` : '/eos'),
  },
  {
    name: 'eos_mio',
    description: 'EOS: lo tuyo en todos tus equipos, como la pestaña EOS del Inicio: cuándo es la próxima reunión y qué te falta («falta»: ids de números, to-dos e hitos), tus to-dos, números, rocas y uno a uno, tu rol, la pregunta de la semana (se contesta con eos_asunto_guardar, origen pregunta) y cómo viene cada equipo en total. '
      + 'Con «tarea_id», ya está en tus recordatorios. Empezá por acá si te preguntan qué tienen que llevar o qué les falta.',
    readOnly: true, inputSchema: obj({}),
    run: (_a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/eos/mio'),
  },
  {
    name: 'eos_recordatorio',
    description: 'EOS: pasar un to-do o un hito tuyo a tus Tareas del Hub, o sacarlo (recordar: false). Solo lo que está a tu cargo, y solo si la persona lo pide: la tarea la ve también quien ve sus tareas. Quedan unidos: tildar uno tilda el otro.',
    inputSchema: obj({ cosa: { type: 'string', enum: ['todo', 'hito'] }, id: N, recordar: B }, ['cosa', 'id']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/eos/${a.cosa === 'hito' ? 'hitos' : 'todos'}/${a.id}/recordar`, { body: { recordar: a.recordar !== false } }),
  },
  {
    name: 'eos_uno_horarios',
    description: 'EOS: horarios libres de los dos para hablar un uno a uno, en los próximos 5 días hábiles. Solo para una de esas dos personas. minutos: 15, 30 (si no se dice), 45 o 60.',
    readOnly: true, inputSchema: obj({ id: { type: 'number', description: 'Id del uno a uno.' }, minutos: N }, ['id']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/eos/uno/${a.id}/horarios${a.minutos ? `?minutos=${a.minutos}` : ''}`),
  },
  {
    name: 'eos_uno_agendar',
    description: 'EOS: agendar un uno a uno en Google Calendar, con Meet, e invitar a la otra persona por mail; si ya estaba agendado, lo mueve. Mostrale antes el horario a la persona y esperá su confirmación. inicio: uno de los de eos_uno_horarios.',
    inputSchema: obj({ id: { type: 'number', description: 'Id del uno a uno.' }, inicio: { type: 'string', description: 'ISO 8601, con zona horaria.' }, minutos: N }, ['id', 'inicio']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/eos/uno/${a.id}/agendar`, { body: menos(a, 'id') }),
  },
  {
    name: 'eos_equipos',
    description: 'EOS: cómo están armados todos los equipos (líder, gente, día, minutos de cada parte), para quien dirige la empresa. No trae lo que se carga adentro.',
    readOnly: true, inputSchema: obj({}),
    run: (_a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/eos/config'),
  },
  {
    name: 'eos_equipo_guardar',
    description: 'EOS: crear un equipo (sin id; solo quien dirige la empresa) o cambiar cómo está armado (con id; también su líder, menos líder, de quién depende y cerrarlo). '
      + 'Lo que tenía a cargo alguien que sale queda sin responsable. Confirmá con la persona antes de crear, sacar gente o cerrar.',
    inputSchema: obj({ id: N, nombre: T, lider_id: N, miembros: { type: 'array', items: N, description: 'Ids de todos los que participan (reemplaza la lista).' }, padre_id: { type: ['number', 'null'], description: 'De qué equipo depende.' },
      dia: { type: 'number', description: '1 lunes … 7 domingo.' }, hora: { type: 'string', description: 'HH:MM.' }, minutos: { type: 'array', items: N, description: 'Los minutos de las 7 partes: buenas noticias, tablero, rocas, titulares, to-dos y uno a uno, asuntos y cierre.' },
      meet_url: { type: ['string', 'null'] }, pregunta: { type: ['string', 'null'], description: 'La pregunta de la semana, que cada uno contesta desde su Inicio si quiere. Vacía la saca.' }, activo: B }),
    run: (a, ctx, env, _b, exec) => (a.id ? llamarApi(env, ctx, exec, 'PATCH', `/eos/equipos/${a.id}`, { body: menos(a, 'id') }) : llamarApi(env, ctx, exec, 'POST', '/eos/equipos', { body: menos(a) })),
  },
  {
    name: 'eos_numeros_automaticos',
    description: 'EOS: qué números del tablero puede cargar solo el Hub y qué cuenta cada uno. Para administradores y Dirección.',
    readOnly: true, inputSchema: obj({}),
    run: (_a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', '/eos/fuentes'),
  },
  {
    name: 'eos_numero_guardar',
    description: 'EOS: sumar un número al tablero (sin id, con equipo), cambiarlo (con id) o sacarlo (id y borrar). Hasta 15 por equipo. Lo hace el líder. Con «fuente» lo carga el Hub (eos_numeros_automaticos).',
    inputSchema: obj({ id: N, equipo: EQUIPO, nombre: T, duenio_id: DUENIO, meta: { type: ['number', 'null'] }, regla: { type: 'string', enum: ['min', 'max'], description: 'min: la meta es el piso; max: el techo.' }, unidad: { type: 'string', enum: ['n', 'pesos', 'pct'] },
      fuente: { type: ['string', 'null'] }, fuente_unidad: { type: ['string', 'null'], description: 'shop, corporate o noestres; vacío, todas.' }, orden: N, borrar: B }),
    run: guarda('numeros'),
  },
  {
    name: 'eos_valor_cargar',
    description: 'EOS: cargar a mano el valor de un número del tablero. Sin semana, la última cerrada. Un valor vacío lo borra. Lo hace su responsable o el líder.',
    inputSchema: obj({ id: { type: 'number', description: 'Id del número.' }, valor: { type: ['number', 'null'] }, semana: { type: 'string', description: 'Un día de esa semana, AAAA-MM-DD.' } }, ['id', 'valor']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PUT', `/eos/numeros/${a.id}/valor`, { body: menos(a, 'id') }),
  },
  {
    name: 'eos_roca_guardar',
    description: 'EOS: crear una roca (sin id, con equipo) o cambiarla (con id): título, qué significa terminada, responsable, fechas, si es de la empresa (solo en el equipo de Dirección, y las ve solo quien está en él), hitos (la lista completa) o el número con el que se mide. '
      + 'estado: hecha, no_hecha, baja o abierta. riesgo: por qué está en riesgo (vacío lo saca). Si va en camino o no, sale solo.',
    inputSchema: obj({ id: N, equipo: EQUIPO, titulo: T, hecha_cuando: T, duenio_id: DUENIO, desde: T, vence: { type: 'string', description: 'AAAA-MM-DD.' }, empresa: B, numero_id: { type: ['number', 'null'] }, num_desde: N, num_meta: N, meta_id: { type: ['number', 'null'], description: 'A qué meta del año de la Visión responde (eos_fijo).' },
      hitos: { type: 'array', items: obj({ id: N, titulo: T, vence: T }, ['titulo', 'vence']) }, estado: { type: 'string', enum: ['abierta', 'hecha', 'no_hecha', 'baja'] }, riesgo: { type: ['string', 'null'] }, vinculos: VINCULOS }),
    run: guarda('rocas'),
  },
  {
    name: 'eos_trimestre',
    description: 'EOS: el trimestre de un equipo. «informe»: rocas hechas, asuntos resueltos, to-dos a tiempo, nota promedio y números en meta (pares [bien, total]), con «detalle» de cada número. «cerrar»: las rocas del trimestre y cómo terminó cada una. «nuevas»: las del que sigue. '
      + 'Sin trimestre, el que toca cerrar. Las notas van promediadas y solo de las reuniones en que ya cargaron todos. Solo lo ve quien participa.',
    readOnly: true, inputSchema: obj({ equipo: EQUIPO, trimestre: { type: 'string', description: 'Año y número: 2027-1. Los que hay están en «otros».' } }, ['equipo']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/eos/equipos/${a.equipo}/trimestre${a.trimestre ? `?de=${encodeURIComponent(String(a.trimestre))}` : ''}`),
  },
  {
    name: 'eos_roca_cerrar',
    description: 'EOS: cerrar una roca al terminar el trimestre: hecha true o false, o null para volver a abrirla. Si no se hizo, sigue dice cómo: pasa (al trimestre que sigue, con los hitos que faltaban), achica (pasa con otro titulo: lo que sí se puede hacer) o baja. '
      + 'La que pasa es una roca nueva, unida a esta. La cierra su responsable o quien lidera; cómo sigue una de la empresa, solo quien lidera. Preguntale a la persona antes: no lo decidas vos. Las rocas nuevas, con eos_roca_guardar.',
    inputSchema: obj({ id: N, hecha: { type: ['boolean', 'null'] }, sigue: { type: 'string', enum: ['pasa', 'achica', 'baja'] }, titulo: T }, ['id', 'hecha']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PUT', `/eos/rocas/${a.id}/cierre`, { body: menos(a, 'id') }),
  },
  {
    name: 'eos_hito_marcar', description: 'EOS: marcar un hito de una roca como hecho, o sacarle la marca.',
    inputSchema: obj({ id: N, hecho: B }, ['id', 'hecho']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PATCH', `/eos/hitos/${a.id}`, { body: { hecho: a.hecho } }),
  },
  {
    name: 'eos_asunto_guardar',
    description: 'EOS: anotar un asunto para la reunión (sin id, con equipo) o cambiarlo (con id): resuelto con su solución, plazo semana o trimestre, o borrarlo. origen y origen_id: de qué número, roca, titular o uno a uno sale (no se repite si ya está). voto: sumar o sacar tu voto. Para llevar un negocio o un pedido a la reunión, va en vinculos.',
    inputSchema: obj({ id: N, equipo: EQUIPO, titulo: T, detalle: T, plazo: { type: 'string', enum: ['semana', 'trimestre'] }, origen: { type: 'string', enum: ['numero', 'roca', 'titular', 'uno', 'pregunta'], description: 'pregunta: es la respuesta a la pregunta de la semana (sin origen_id).' }, origen_id: N, proceso_id: { type: ['number', 'null'], description: 'Qué proceso de The Formas Way falló (eos_fijo).' }, solucion: T, resuelto: B, voto: B, borrar: B, vinculos: VINCULOS}),
    run: (a, ctx, env, b, exec) => (a.id && a.voto !== undefined ? llamarApi(env, ctx, exec, 'PUT', `/eos/asuntos/${a.id}/voto`, { body: { voto: a.voto } }) : guarda('asuntos')(menos(a, 'voto'), ctx, env, b, exec)),
  },
  {
    name: 'eos_todo_guardar',
    description: 'EOS: anotar un to-do (sin id, con equipo; vence a los 7 días si no se dice otra cosa) o cambiarlo (con id): hecho, responsable, fecha, o borrarlo.',
    inputSchema: obj({ id: N, equipo: EQUIPO, titulo: T, duenio_id: DUENIO, vence: T, asunto_id: { type: 'number', description: 'El asunto del que sale; se lleva lo que tenía vinculado.' }, hecho: B, borrar: B, vinculos: VINCULOS }),
    run: guarda('todos'),
  },
  {
    name: 'eos_uno_a_uno_guardar',
    description: 'EOS: anotar algo para hablar aparte entre dos personas del equipo (sin id, con equipo) o darlo por hablado (con id y resuelto); con borrar, sacarlo si se anotó por error. A las dos semanas sin resolver, tarjeta amarilla.',
    inputSchema: obj({ id: N, equipo: EQUIPO, titulo: T, a_id: DUENIO, b_id: DUENIO, resuelto: B, borrar: B, vinculos: VINCULOS }),
    run: guarda('uno'),
  },
  {
    name: 'eos_titular_guardar',
    description: 'EOS: dejar para la próxima reunión un titular, una buena noticia o un reconocimiento (con para_id: a esa persona le llega un aviso en el Hub). Con id y borrar, sacarlo.',
    inputSchema: obj({ id: N, equipo: EQUIPO, tipo: { type: 'string', enum: ['titular', 'noticia', 'reconocimiento'] }, texto: T, para_id: N, valor: { type: 'string', description: 'En un reconocimiento: por cuál de los valores de la Visión, escrito igual (eos_fijo).' }, borrar: B, vinculos: VINCULOS }),
    run: (a, ctx, env, b, exec) => guarda('titulares')(a.id ? { ...a, borrar: true } : a, ctx, env, b, exec),
  },
  {
    name: 'eos_fijo',
    description: 'EOS: lo que cambia poco de un equipo. Responsables: «funciones» (de quién es cada una, de cuál depende en padre_id y por qué responde; sin user_id ni persona, está sin cubrir; se_fue: la tenía alguien que ya no usa el Hub) y «flechas» (quién trabaja con quién y qué se pasan). '
      + 'La Visión: valores, foco, meta a 10 años, marketing, foto a 3 años, y «metas», el plan de cada año. The Formas Way: «procesos» con sus pasos, su responsable y los asuntos de este trimestre que lo marcaron («fallas»). «pantallas»: las del Hub que puede llevar un paso. Solo lo ve quien participa.',
    readOnly: true, inputSchema: obj({ equipo: EQUIPO }, ['equipo']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/eos/equipos/${a.equipo}/fijo`),
  },
  {
    name: 'eos_responsables_guardar',
    description: 'EOS: cambiar Responsables de un equipo, todo junto: entra entero o no entra nada. funciones: cada una con id la cambia (solo lo que mandes) y sin id la crea; primero la función y después quién la cubre, de a una persona (user_id, o persona si no usa el Hub; los dos vacíos, sin cubrir). '
      + 'archivada la saca, y lo que dependía de ella pasa a la de arriba. flechas: con quién trabaja, y qué le pasa o le pide. Lo hace cualquiera que participe. Mostrale antes el cambio a la persona. No es para evaluar a nadie.',
    inputSchema: obj({ equipo: EQUIPO,
      funciones: { type: 'array', items: obj({ id: N, nombre: T, user_id: { type: ['number', 'null'] }, persona: { type: ['string', 'null'] }, padre_id: { type: ['number', 'null'], description: 'Id de la función de la que depende; vacío, de ninguna.' }, hace: { type: 'array', items: T, description: 'Por qué responde, hasta 10 renglones.' },
        area: { type: ['string', 'null'], description: 'direccion, ventas, produccion, administracion o marketing: qué números ve primero en su Inicio quien la cubre. Vacía, según su perfil.' }, archivada: B }) },
      flechas: { type: 'array', items: obj({ de_id: N, a_id: N, texto: { type: ['string', 'null'] } }, ['de_id', 'a_id']) }, sacar_flechas: { type: 'array', items: N, description: 'Ids de flechas.' } }, ['equipo']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PUT', `/eos/equipos/${a.equipo}/responsables`, { body: menos(a, 'equipo') }),
  },
  {
    name: 'eos_vision_guardar',
    description: 'EOS: escribir la Visión de un equipo; cambia solo lo que mandes. El plan del año va con eos_meta_guardar. Lo hace cualquiera que participe. Podés dejar un borrador, pero la deciden ellos: mostrásela antes de guardarla.',
    inputSchema: obj({ equipo: EQUIPO, valores: { type: 'array', items: T, description: 'Hasta 8.' }, foco: T, meta_10: { type: 'string', description: 'La meta a 10 años.' }, marketing: { type: 'string', description: 'La estrategia de marketing.' }, foto_3: { type: 'array', items: T, description: 'La foto a 3 años, hasta 15 renglones.' } }, ['equipo']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PUT', `/eos/equipos/${a.equipo}/vision`, { body: menos(a, 'equipo') }),
  },
  {
    name: 'eos_meta_guardar',
    description: 'EOS: sumar una meta al plan del año de la Visión (sin id, con equipo; sin anio, este), cambiarla (con id) o borrarla. Hasta 10 por año. Una roca dice a cuál responde con meta_id.',
    inputSchema: obj({ id: N, equipo: EQUIPO, titulo: T, anio: N, borrar: B }),
    run: guarda('metas'),
  },
  {
    name: 'eos_proceso_guardar',
    description: 'EOS: sumar un proceso clave a The Formas Way (sin id, con equipo), cambiarlo (con id) o sacarlo (id y borrar). Hasta 12. pasos: la lista completa, solo los que no se pueden saltear; ruta: la pantalla del Hub donde se hace (de «pantallas», en eos_fijo). numero_id: el número del tablero en el que se ve si se sigue. '
      + 'Lo cambia su responsable o quien lidera. Si lo escribís vos, dejalo con borrador: true para que lo revisen.',
    inputSchema: obj({ id: N, equipo: EQUIPO, nombre: T, duenio_id: DUENIO, numero_id: { type: ['number', 'null'] }, pasos: { type: 'array', items: obj({ texto: T, ruta: { type: ['string', 'null'] } }, ['texto']) }, detalle_url: { type: ['string', 'null'], description: 'Link https a donde está escrito en detalle.' }, borrador: B, orden: N, borrar: B }),
    run: guarda('procesos'),
  },
  {
    name: 'eos_inicio_numeros',
    description: 'EOS: elegir qué números del tablero de un equipo ves vos en tu Inicio. Sin numeros, vuelve a los que te tocan: los que tenés a cargo y los de tu función.',
    inputSchema: obj({ equipo: EQUIPO, numeros: { type: ['array', 'null'], items: N } }, ['equipo']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PUT', `/eos/equipos/${a.equipo}/inicio`, { body: { numeros: a.numeros ?? null } }),
  },
  {
    name: 'eos_vincular',
    description: 'EOS: vincular algo a un asunto, to-do, uno a uno, titular o roca que ya está anotado: contactos, empresas, negocios, pedidos, documentos y links (vinculos), o un archivo o una foto (archivo, hasta 20 MB). Lo que tiene cada uno está en «vinculos», en eos. '
      + 'De un registro que no está en el perfil de alguien, esa persona ve solo el nombre. El link no comparte el documento: quien no tiene acceso en Google no lo abre.',
    inputSchema: obj({ cosa: { type: 'string', enum: ['asunto', 'todo', 'uno', 'titular', 'roca'] }, id: { type: 'number', description: 'Id de esa cosa.' }, vinculos: { ...VINCULOS, description: 'Cada uno {registro: id}, {documento: id} o {url, nombre}.' },
      archivo: { type: 'object', description: 'base64, o url pública de donde bajarlo.', properties: { base64: T, url: T, nombre: { type: 'string', description: 'Con su extensión.' }, tipo: T }, required: ['nombre'] } }, ['cosa', 'id']),
    run: async (a, ctx, env, _b, exec) => {
      const de = { cosa: a.cosa, id: a.id }, subido = a.archivo ? await llamarApi(env, ctx, exec, 'POST', '/eos/vinculos/archivo', { body: { ...a.archivo, ...de } }) : null;
      return a.vinculos?.length || !subido ? llamarApi(env, ctx, exec, 'POST', '/eos/vinculos', { body: { ...de, vinculos: a.vinculos } }) : subido;
    },
  },
  {
    name: 'eos_vinculo_cambiar', description: 'EOS: cambiarle el nombre a un link o a un archivo vinculado, o sacar un vínculo (borrar). El id está en «vinculos».',
    inputSchema: obj({ id: N, nombre: T, borrar: B }, ['id']),
    run: (a, ctx, env, _b, exec) => (a.borrar ? llamarApi(env, ctx, exec, 'DELETE', `/eos/vinculos/${a.id}`) : llamarApi(env, ctx, exec, 'PATCH', `/eos/vinculos/${a.id}`, { body: { nombre: a.nombre } })),
  },
  {
    name: 'eos_de_una_ficha', description: 'EOS: qué hay abierto en tus equipos sobre un contacto, una empresa, un negocio o un pedido (asuntos, to-dos, uno a uno, titulares y rocas que lo tienen vinculado), y en qué equipos lo podés llevar a la reunión.',
    readOnly: true, inputSchema: obj({ registro: N }, ['registro']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/eos/ficha/${a.registro}`),
  },
  {
    name: 'eos_numero_detalle',
    description: 'EOS: qué hay detrás de un número del tablero que carga el Hub: los pedidos, negocios o no conformidades de una semana (sin semana, la última cerrada). En entregas a tiempo, primero los que llegaron tarde. «ocultos»: cuántos no están en tu perfil. El número quedó fijo el lunes y la lista es de ahora: si no coinciden, decilo.',
    readOnly: true, inputSchema: obj({ id: { type: 'number', description: 'Id del número.' }, semana: { type: 'string', description: 'Un día de esa semana, AAAA-MM-DD.' } }, ['id']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/eos/numeros/${a.id}/detalle${a.semana ? `?semana=${encodeURIComponent(a.semana)}` : ''}`),
  },
  {
    name: 'eos_roles',
    description: 'EOS: quién tiene cada uno de los cuatro roles (dirige, policia, anota, housekeeping) en la reunión en curso o en la próxima, cuántas veces le tocó cada uno a cada persona y cómo fue en las últimas reuniones. Se sortean solos al terminar cada reunión: nadie repite el de la última y todos pasan por los cuatro.',
    readOnly: true, inputSchema: obj({ equipo: EQUIPO }, ['equipo']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/eos/equipos/${a.equipo}/roles`),
  },
  {
    name: 'eos_rol_cambiar',
    description: 'EOS: darle un rol a otra persona (user_id) o sortearlo de nuevo (sortear). Si quien lo recibe ya tenía uno, se los cambian: en «pasan» está qué cambió. Los de la próxima reunión, quien lidera el equipo; los de la reunión en curso, quien la conduce, y solo entre los que están. Confirmá con la persona.',
    inputSchema: obj({ equipo: EQUIPO, rol: { type: 'string', enum: ['dirige', 'policia', 'anota', 'housekeeping'] }, user_id: N, sortear: B }, ['equipo', 'rol']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PUT', `/eos/equipos/${a.equipo}/roles`, { body: menos(a, 'equipo') }),
  },
  {
    name: 'eos_reuniones',
    description: 'EOS: las últimas reuniones de un equipo, con el atraso, quiénes vinieron, quién tuvo cada rol, cómo terminó el tablero, los to-dos hechos, los asuntos resueltos con su solución y la nota (solo si ya cargaron todos).',
    readOnly: true, inputSchema: obj({ equipo: EQUIPO }, ['equipo']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'GET', `/eos/equipos/${a.equipo}/reuniones`),
  },
  {
    name: 'eos_reunion_manejar',
    description: 'EOS: manejar la reunión. accion: empezar (con equipo; inicio HH:MM si arrancó a otra hora, fin igual o corre, modo aca o distancia), pasar (paso de 0 a 6), pausar, seguir, sumar (minutos), tratar (asunto_id), '
      + 'asistencia ({id de usuario: presente, tarde, se_fue o ausente}), terminar (cascada: lo que se cuenta a otros equipos, y a cuáles) o cancelar una empezada por error. Todos ven el cambio en el momento: confirmá con la persona.',
    inputSchema: obj({ accion: { type: 'string', enum: ['empezar', 'pasar', 'pausar', 'seguir', 'sumar', 'tratar', 'asistencia', 'terminar', 'cancelar'] }, equipo: EQUIPO, reunion: { type: 'number', description: 'Id de la reunión en curso.' }, inicio: T, fin: { type: 'string', enum: ['igual', 'corre'] },
      modo: { type: 'string', enum: ['aca', 'distancia'] }, paso: N, minutos: N, asunto_id: { type: ['number', 'null'] }, asistencia: { type: 'object', additionalProperties: { type: 'string' } }, cascada: T, equipos: { type: 'array', items: N } }, ['accion']),
    run: (a, ctx, env, _b, exec) => {
      const r = `/eos/reuniones/${a.reunion}`, cambia = (body: Record<string, unknown>) => llamarApi(env, ctx, exec, 'PATCH', r, { body });
      if (a.accion === 'empezar') return llamarApi(env, ctx, exec, 'POST', `/eos/equipos/${a.equipo}/reunion`, { body: menos(a, 'accion', 'equipo') });
      if (a.accion === 'asistencia') return llamarApi(env, ctx, exec, 'PUT', `${r}/asistencia`, { body: { asistencia: a.asistencia } });
      if (a.accion === 'terminar') return llamarApi(env, ctx, exec, 'POST', `${r}/terminar`, { body: { cascada: a.cascada, equipos: a.equipos } });
      if (a.accion === 'cancelar') return llamarApi(env, ctx, exec, 'DELETE', r);
      return cambia(a.accion === 'pasar' ? { paso: a.paso } : a.accion === 'sumar' ? { mas: a.minutos } : a.accion === 'tratar' ? { asunto_id: a.asunto_id ?? null } : { pausa: a.accion === 'pausar' });
    },
  },
  {
    name: 'eos_repaso',
    description: 'EOS: el repaso de Claude de una reunión que se grabó: lo que se habló y no quedó anotado, lo que no coincide con lo cargado (tipo corregir: datos.antes y datos.valor) y qué se dijo en cada caso. Con texto, además todo lo que se habló. '
      + 'Solo quienes estuvieron; el texto se borra a los 90 días. Las voces sin persona son «1A», «1B»… Es una conversación privada del equipo: no la copies a otro lado sin que te lo pidan.',
    readOnly: true, inputSchema: obj({ reunion: REUNION, texto: B }, ['reunion']),
    run: async (a, ctx, env, _b, exec) => {
      const r = `/eos/reuniones/${a.reunion}`, repaso = await llamarApi(env, ctx, exec, 'GET', `${r}/repaso`) as object;
      if (!a.texto) return repaso;
      const t = await llamarApi(env, ctx, exec, 'GET', `${r}/texto`) as { se_borra: string; lineas: Array<{ user_id: number | null; voz: string; seg: number; texto: string }> };
      return { ...repaso, se_borra: t.se_borra, texto: t.lineas.map((l) => `${Math.floor(l.seg / 60)}' ${l.user_id ?? l.voz}: ${l.texto}`) };
    },
  },
  {
    name: 'eos_repaso_decidir',
    description: 'EOS: agregar una propuesta del repaso (se carga como si la escribiera la persona; se puede cambiar el tipo, el título, de quién es y cuándo vence), descartarla o deshacer lo que se decidió. Preguntale a la persona antes de agregar.',
    inputSchema: obj({ propuesta: { type: 'number', description: 'Id de la propuesta (sale de «eos_repaso»).' }, hacer: { type: 'string', enum: ['agregar', 'descartar', 'deshacer'] }, tipo: { type: 'string', enum: ['todo', 'asunto', 'uno', 'titular'] }, titulo: T,
      duenio_id: DUENIO, vence: { type: 'string', description: 'AAAA-MM-DD.' }, a_id: DUENIO, b_id: DUENIO }, ['propuesta', 'hacer']),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'POST', `/eos/propuestas/${a.propuesta}`, { body: menos(a, 'propuesta') }),
  },
  {
    name: 'eos_grabacion_manejar',
    description: 'EOS: la grabación de una reunión. accion: pausar (la puede pausar cualquiera que participe), repasar (que siga o pruebe de nuevo si el repaso dio error) o borrar (saca el audio, el texto y las propuestas que no se agregaron; no se puede volver atrás: confirmá con la persona). '
      + 'Empezar a grabar se hace en la pantalla, porque usa el micrófono de esa compu.',
    inputSchema: obj({ reunion: REUNION, accion: { type: 'string', enum: ['pausar', 'repasar', 'borrar'] } }, ['reunion', 'accion']),
    run: (a, ctx, env, _b, exec) => {
      const r = `/eos/reuniones/${a.reunion}`;
      if (a.accion === 'pausar') return llamarApi(env, ctx, exec, 'POST', `${r}/grabacion/pausar`, { body: {} });
      return a.accion === 'borrar' ? llamarApi(env, ctx, exec, 'DELETE', `${r}/grabacion`) : llamarApi(env, ctx, exec, 'POST', `${r}/repaso`, { body: { otra: true } });
    },
  },
  {
    name: 'eos_nota_poner',
    description: 'EOS: poner tu nota de una reunión, del 1 al 10. clave: la del link de esa reunión. Si no es un 10, el motivo es obligatorio. Es la opinión de la persona: preguntásela, no la propongas. Sin nota, muestra cómo va (las de los demás, recién cuando cargaron todos).',
    inputSchema: obj({ clave: T, nota: N, motivo: T }, ['clave']),
    run: (a, ctx, env, _b, exec) => (a.nota === undefined ? llamarApi(env, ctx, exec, 'GET', `/eos/nota/${encodeURIComponent(a.clave)}`) : llamarApi(env, ctx, exec, 'POST', `/eos/nota/${encodeURIComponent(a.clave)}`, { body: { nota: a.nota, motivo: a.motivo } })),
  },
  {
    name: 'eos_logo_guardar',
    description: 'EOS: cargar el logo que se ve en el menú (PNG, WebP o SVG con fondo transparente, hasta 100 KB, como data URL en base64); se muestra en un solo color. Vacío lo saca. Solo quien dirige la empresa.',
    inputSchema: obj({ data: T }),
    run: (a, ctx, env, _b, exec) => llamarApi(env, ctx, exec, 'PUT', '/eos/logo', { body: { data: a.data ?? null } }),
  },
];
