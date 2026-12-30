// Qué marcas podría tener cada cliente, según lo que ya está escrito en el Hub (docs/MARCAS.md). Es una propuesta: la confirma una persona.
// Una palabra es candidata si se repite en los negocios y logos de una empresa y no aparece en los de ninguna otra: así quedan afuera los
// productos y las palabras de todos los días. Sin imports, para que la prueba lo use tal cual.

export interface TextoDeEmpresa { company_id: number; texto: string; de: 'negocio' | 'logo' | 'cargo' }
export interface EmpresaParaProponer { id: number; nombre: string; grupo: number | null; personas: string[] }
export interface Candidata { company_id: number; nombre: string; origen: string }

const MIN_LETRAS = 3, MAX_POR_EMPRESA = 8;
export const claveMarca = (v: unknown) => String(v ?? '').slice(0, 300).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Lo que puede aparecer en un solo cliente y no es una marca. El resto lo saca la comparación entre empresas.
const COMUNES = new Set((`logo logos color negativo positivo isotipo isologo blanco negro vector curvas final nuevo nueva version boceto archivo horizontal vertical `
  + `remera remeras gorra gorras taza tazas vaso vasos botella botellas mochila mochilas bolsa bolsas campera camperas chomba chombas buzo buzos lapicera lapiceras `
  + `cuaderno cuadernos agenda agendas kit kits regalo regalos evento eventos stand feria congreso merchandising merch uniforme uniformes indumentaria pedido cotizacion `
  + `presupuesto reposicion navidad fin ano aniversario dia madre padre mujer nino invierno verano primavera otono enero febrero marzo abril mayo junio julio agosto `
  + `septiembre setiembre octubre noviembre diciembre lunes martes miercoles jueves viernes sabado domingo compras marketing recursos humanos gerente gerencia jefe jefa `
  + `analista responsable coordinador coordinadora director directora comercial ventas trade brand manager planta oficina sucursal equipo proyecto campana lanzamiento `
  + `para con sin por del las los una uno unos unas entre desde hasta sobre argentina buenos aires cordoba rosario mendoza sa srl sas shop corporate formas`).split(' '));

// Las palabras de un texto y los pares seguidos («Casa Nube»), cada una como estaba escrita.
function partes(texto: string) {
  const out = new Map<string, string>();
  for (const tramo of texto.split(/[|/·:;,()\[\]"«»]+|\s[-–—]+\s|_/)) {
    const ps = tramo.split(/\s+/).map((p) => p.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
    ps.forEach((p, i) => {
      out.set(claveMarca(p), p);
      if (i + 1 < ps.length) out.set(`${claveMarca(p)} ${claveMarca(ps[i + 1])}`, `${p} ${ps[i + 1]}`);
    });
  }
  return out;
}
const sirve = (clave: string) => clave.split(' ').every((p) => p.length >= MIN_LETRAS && !/\d/.test(p) && !COMUNES.has(p));
const conMayuscula = (s: string) => s.split(' ').every((p) => /^\p{Lu}/u.test(p));

export function candidatas(empresas: EmpresaParaProponer[], textos: TextoDeEmpresa[], yaEstan: Map<number, Set<string>> = new Map()): Candidata[] {
  const de = new Map(empresas.map((e) => [e.id, e]));
  const grupo = (id: number) => { const g = de.get(id)?.grupo; return g ? `g${g}` : `e${id}`; };
  const MUCHOS = '*';
  const enQuien = new Map<string, string>();   // palabra → la empresa o el grupo donde aparece, o MUCHOS
  type Cuenta = { negocio: number; logo: number; cargo: number; formas: Map<string, number> };
  const porEmpresa = new Map<number, Map<string, Cuenta>>();
  for (const t of textos) {
    const g = grupo(t.company_id);
    for (const [k, escrita] of partes(t.texto)) {
      if (!sirve(k)) continue;
      const antes = enQuien.get(k);
      enQuien.set(k, antes === undefined || antes === g ? g : MUCHOS);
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
    const ajenas = new Set([e.nombre, ...e.personas].flatMap((x) => claveMarca(x).split(' ')));
    let buenas = [...mapa].filter(([k, c]) => enQuien.get(k) !== MUCHOS && total(c) >= 2 && c.negocio + c.logo > 0 && !k.split(' ').some((p) => ajenas.has(p))
      && [...c.formas].reduce((s, [f, n]) => s + (conMayuscula(f) ? n : 0), 0) * 2 > total(c));
    // «Casa Nube» en lugar de «Casa» y «Nube», si casi siempre van juntas.
    const pares = buenas.filter(([k]) => k.includes(' '));
    const enPar = (k: string, c: Cuenta) => pares.some(([p, x]) => p.split(' ').includes(k) && total(x) >= total(c) * 0.7);
    buenas = buenas.filter(([k, c]) => k.includes(' ') ? k.split(' ').some((p) => { const u = mapa.get(p); return !u || total(c) >= total(u) * 0.7; }) : !enPar(k, c));
    // Con una sola no hay nada que separar.
    if (buenas.length + ya.size < 2) continue;
    for (const [k, c] of buenas.filter(([x]) => !ya.has(x)).sort((a, b) => total(b[1]) - total(a[1])).slice(0, MAX_POR_EMPRESA)) {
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
