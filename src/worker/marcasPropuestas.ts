// Qué marcas podría tener cada cliente, según lo que ya está escrito en el Hub (docs/MARCAS.md). Es una propuesta: la confirma una persona.
// Una palabra es candidata si se repite en los negocios y logos de una empresa y casi no aparece en los de las demás: así quedan afuera los
// productos y las palabras de todos los días, sin perder una marca porque una agencia la nombró una vez. Sin imports, para que la prueba lo use tal cual.

export interface TextoDeEmpresa { company_id: number; texto: string; de: 'negocio' | 'logo' | 'cargo' }
export interface EmpresaParaProponer { id: number; nombre: string; grupo: number | null; personas: string[] }
export interface Candidata { company_id: number; nombre: string; origen: string }

const MIN_LETRAS = 3, MAX_POR_EMPRESA = 15, SUYA = 0.8;
export const claveMarca = (v: unknown) => String(v ?? '').slice(0, 300).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Lo que puede aparecer en un solo cliente y no es una marca, en singular o plural: productos, palabras de una cotización, áreas y lugares. El
// resto lo saca la comparación entre empresas.
const COMUNES = new Set((`logo color negativo positivo isotipo isologo blanco negro rojo verde azul rosa plateado dorado vector curva final nuevo nueva version boceto archivo horizontal vertical `
  + `remera gorra gorro taza vaso botella mochila bolsa bolso campera chomba buzo chaleco camiseta delantal toalla toallon lapicera boligrafo birome cuaderno agenda termo mate matera matero jarro mug `
  + `cooler frapera posavasos cuchara lampara led fichero oro plata barista conservadora lunchera cafetera heladera parlante auricular valija neceser necesser necessaire paraguas llavero cinta credencial pin pelota abanico vincha manta estuche funda organizador `
  + `sobre sticker iman banner bandera tarjeta caja espejo reloj silla mesa set kit combo tote totebag gimmick presskit gwp regalo obsequio premio material producto articulo accesorio varios elemento `
  + `estatuilla carton diseno tela lienzo friselina vinilo plastico polipapel aluminio termico metalico descartable importado nacional importacion personalizado sublimado premium economico `
  + `evento stand feria expo rural congreso convencion jornada fiesta sorteo merchandising merchandise merchan merch pop uniforme indumentaria pedido cotizacion coti presupuesto propuesta solicitud consulta `
  + `licitacion compra recompra reposicion stock adicional entrega cierre urgente ticket unidad cantidad anual mensual semestre catalogo muestra repeticion planificacion lanzamiento campana accion activacion `
  + `incentivo programa proyecto reconocimiento bienvenida ingreso onboarding capacitacion academia escuela aniversario cumpleanos navidad fin ano dia semana mes madre padre mujer hombre nino familia `
  + `trabajador empleado cliente paciente medico secretaria mayorista distribuidor institucional institucion invierno verano lluvia primavera otono enero febrero marzo abril mayo junio julio agosto septiembre `
  + `setiembre octubre noviembre diciembre lunes martes miercoles jueves viernes sabado domingo mundial seleccion marketing recurso humano gerente gerencia jefe jefa analista responsable coordinador `
  + `coordinadora director directora comercial venta trade retail brand manager product planta oficina sucursal centro equipo area linea division fase ciclo etapa especial promocional excelencia operacional vip seguro finanza operacion compliance `
  + `farmacia drogueria farmacovigilancia cardio cardiologia neuro neurologia neurociencia gineco ginecologia endometriosis oncologia dermato dermatologia pediatria clinica diabetes metabolismo respiratoria `
  + `enfermedad rara vida autoparte repuesto neumatico agronegocio helado golosina alimento bebida bodega solar facial tour club `
  + `para con sin por del las los una uno unos unas entre desde hasta sobre otro otra san santo santa villa argentina paraguay uruguay chile brasil latam buenos aires capital cordoba rosario mendoza corrientes `
  + `tucuman salta neuquen bariloche magdalena pilar tigre sa srl sas shop corporate formas`).split(' '));
const comun = (p: string) => COMUNES.has(p) || COMUNES.has(p.replace(/s$/, '')) || COMUNES.has(p.replace(/es$/, ''));
// Las siglas internas («DPP», «SNC») se repiten mucho y casi nunca son una marca.
const sigla = (p: string) => p.length <= 4 && !/[aeiouy]/.test(p);

// Las palabras de un texto y los pares seguidos («Casa Nube»), cada una como estaba escrita.
const sinApostrofo = (s: string) => s.replace(/(\p{L})['’´`](?=\p{L})/gu, '$1');   // «D'Alba» y «Dalba» son la misma
function partes(texto: string) {
  const out = new Map<string, string>();
  for (const tramo of sinApostrofo(texto).replace(/(\p{L}{3})-(?=\p{L}{3})/gu, '$1 | ').split(/[|/·:;,()\[\]"«»]+|\s[-–—]+\s|_/)) {
    const ps = tramo.split(/\s+/).map((p) => p.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
    ps.forEach((p, i) => {
      const antes = i > 0 ? ps[i - 1] : '';
      if (/^(san|santo|santa|villa)$/i.test(antes)) return;   // «San Telmo» es un lugar
      // «La Marmita» y «Tip Top» se proponen enteras, aunque se cuenten por «Marmita» y «Top».
      const entera = /^(L[aoAO]s?|L[AO]S|E[lL])$/.test(antes) || (p.length === 3 && /^\p{L}{3}$/u.test(antes));
      out.set(claveMarca(p), entera ? `${antes} ${p}` : p);
      if (i + 1 < ps.length) out.set(`${claveMarca(p)} ${claveMarca(ps[i + 1])}`, `${p} ${ps[i + 1]}`);
    });
  }
  return out;
}
const sirve = (clave: string) => clave.split(' ').every((p) => p.length >= MIN_LETRAS && !/\d/.test(p) && !comun(p) && !sigla(p));
const conMayuscula = (s: string) => s.split(' ').every((p) => /^\p{Lu}/u.test(p));

export function candidatas(empresas: EmpresaParaProponer[], textos: TextoDeEmpresa[], yaEstan: Map<number, Set<string>> = new Map()): Candidata[] {
  const de = new Map(empresas.map((e) => [e.id, e]));
  const grupo = (id: number) => { const g = de.get(id)?.grupo; return g ? `g${g}` : `e${id}`; };
  const enQuien = new Map<string, Map<string, number>>();   // palabra → cuántas veces la nombra cada empresa o grupo
  const esSuya = (k: string, g: string) => { const q = enQuien.get(k)!; return (q.get(g) ?? 0) >= SUYA * [...q.values()].reduce((a, b) => a + b, 0); };
  type Cuenta = { negocio: number; logo: number; cargo: number; formas: Map<string, number> };
  const porEmpresa = new Map<number, Map<string, Cuenta>>();
  for (const t of textos) {
    const g = grupo(t.company_id);
    for (const [k, escrita] of partes(t.texto)) {
      if (!sirve(k)) continue;
      const quienes = enQuien.get(k) ?? new Map<string, number>();
      enQuien.set(k, quienes.set(g, (quienes.get(g) ?? 0) + 1));
      if (!de.has(t.company_id)) continue;
      const mapa = porEmpresa.get(t.company_id) ?? new Map<string, Cuenta>();
      const c = mapa.get(k) ?? { negocio: 0, logo: 0, cargo: 0, formas: new Map() };
      c[t.de]++; c.formas.set(escrita, (c.formas.get(escrita) ?? 0) + 1);
      mapa.set(k, c); porEmpresa.set(t.company_id, mapa);
    }
  }
  const total = (c: Cuenta) => c.negocio + c.logo + c.cargo;
  const salen: Array<Candidata & { n: number; grupo: string; clave: string }> = [];
  for (const [id, mapa] of porEmpresa) {
    const e = de.get(id)!, ya = yaEstan.get(id) ?? new Set<string>();
    // El nombre de la empresa y el de su gente no son marcas.
    const ajenas = new Set([e.nombre, ...e.personas].flatMap((x) => [...claveMarca(x).split(' '), ...claveMarca(sinApostrofo(x)).split(' ')]));
    let buenas = [...mapa].filter(([k, c]) => esSuya(k, grupo(id)) && total(c) >= 2 && c.negocio + c.logo > 0 && !k.split(' ').some((p) => ajenas.has(p))
      && [...c.formas].reduce((s, [f, n]) => s + (conMayuscula(f) ? n : 0), 0) * 2 > total(c));
    // «Casa Nube» en lugar de «Casa» y «Nube», si casi siempre van juntas.
    const pares = buenas.filter(([k]) => k.includes(' '));
    const enPar = (k: string, c: Cuenta) => pares.some(([p, x]) => p.split(' ').includes(k) && total(x) >= total(c) * 0.7);
    buenas = buenas.filter(([k, c]) => k.includes(' ') ? k.split(' ').some((p) => { const u = mapa.get(p); return !u || total(c) >= total(u) * 0.7; }) : !enPar(k, c));
    // Con una sola no hay nada que separar.
    if (buenas.length + ya.size < 2) continue;
    // «Alfa Brisa» y «Brisa Norte» son lo mismo: queda la más nombrada.
    const usadas = new Set<string>();
    const distintas = buenas.sort((a, b) => total(b[1]) - total(a[1])).filter(([k]) => { const ps = k.split(' '), repite = ps.some((p) => usadas.has(p)); ps.forEach((p) => usadas.add(p)); return !repite; });
    for (const [k, c] of distintas.filter(([x]) => !ya.has(x)).slice(0, MAX_POR_EMPRESA)) {
      const nombre = [...c.formas].sort((a, b) => b[1] - a[1])[0][0];
      const dice = (n: number, uno: string, varios: string) => (n ? `${n} ${n === 1 ? uno : varios}` : '');
      salen.push({ company_id: id, nombre, clave: k, grupo: grupo(id), n: total(c),
        origen: `En ${[dice(c.negocio, 'negocio', 'negocios'), dice(c.logo, 'logo', 'logos'), dice(c.cargo, 'contacto', 'contactos')].filter(Boolean).join(', ')}` });
    }
  }
  // En un grupo, cada marca va una vez: en la empresa que más la nombra.
  const mejor = new Map<string, (typeof salen)[number]>();
  for (const s of salen) { const k = `${s.grupo}|${s.clave}`, x = mejor.get(k); if (!x || s.n > x.n) mejor.set(k, s); }
  return [...mejor.values()].map(({ company_id, nombre, origen }) => ({ company_id, nombre, origen }));
}
