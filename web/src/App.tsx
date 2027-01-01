import { EMPRESA, tieneOperaciones, tieneSeccion, type ClaveSeccion } from '../../src/empresa';
import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent as TeclaEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Cargando, useMeta, registrarRuta, OBJECTS, Icon, verComo, esVentas, esOperaciones, esMarketing, soloLogistica, nombresPerfiles, perfilesDe, tienePerfil, ROLE_LABEL, SIN_CREAR_PEDIDOS, type ObjectType, type User, usaTipo, typeFromPath } from './lib';
import { opcionMenu } from './botones';
import { Avatar, CreateRecord, Modal } from './components';
import Home from './pages/Home';
import ObjectIndex from './pages/ObjectIndex';
import RecordPage from './pages/RecordPage';
import RemitosPage from './pages/Remitos';
import ProduccionPage from './pages/Produccion';
import CronogramaPage from './pages/Cronograma';
import RecorridosPage, { EncargoModal } from './pages/Recorridos';
import AnaliticasPage, { analiticasDe } from './pages/Analiticas';
import ProductosPage from './pages/Productos';
import DocumentosPage from './pages/Documentos';
import { veSecuencias } from './pages/SecuenciaSumar';
import EmailMarketingPage, { veEmailMarketing } from './pages/EmailMarketing';
import { CampanaPage } from './pages/Campanas';
import ChoferesPage from './pages/Choferes';
import NoConformidadesPage from './pages/NoConformidades';
import CharlaPage from './pages/Charla';
import ConversacionesPage, { useNoLeidas } from './pages/Conversacion';
import { PresenciaBoton } from './PresenciaBoton';
import { TemaBoton } from './TemaBoton';
import { useConectarClaude } from './ConectarClaude';
import { useInstalar } from './instalar';
import { Campanita } from './Notificaciones';
import { useAvisoMensajes } from './AvisoMensajes';
import { GlobalSearch } from './Buscador';
import { usarVersionCompleta } from './movil/modo';
import { CambiarHub } from './CambiarHub';
import Chispin from './Chispin';
import LlamadaCharla from './CharlaLlamada';
import { ContadorMenu, GrupoMenu, NombreAlPasar, usePrefMenu, useSoloIconos, type ItemMenu } from './MenuLateral';
import { ApodoModal } from './Apodo';
import { Beta } from './beta';
import { LogoEos } from './eos/Logo';
import GrabandoAfuera from './eos/GrabandoAfuera';
import { importarConRecarga } from './recargaVersion';
import { ANGOSTA, useMedia, useMenuEntero } from './pantallaChica';

// El menú sigue disponible mientras se baja la sección elegida.
const Settings = lazy(importarConRecarga(() => import('./pages/Settings')));
const Tasks = lazy(importarConRecarga(() => import('./pages/Tasks')));
const FacturacionBandejaPage = lazy(importarConRecarga(() => import('./pages/FacturacionBandeja')));
const ProveedoresImpresoresPage = lazy(importarConRecarga(() => import('./pages/ProveedoresImpresores')));
const DepositoPage = lazy(importarConRecarga(() => import('./deposito/Deposito')));
const SecuenciasPage = lazy(importarConRecarga(() => import('./pages/Secuencias')));
const SecuenciaPage = lazy(importarConRecarga(async () => ({ default: (await import('./pages/Secuencias')).SecuenciaPage })));
const EosPage = lazy(importarConRecarga(() => import('./eos/EosEquipo')));
const EditorPlantillaPage = lazy(importarConRecarga(async () => ({ default: (await import('./pages/Plantillas')).EditorPlantillaPage })));

// Pantalla con la que abre cada perfil (pedido de Rodrigo del 16/11/2026); el resto, Inicio.
// Como veDeposito de alcance.ts: Logística, Producción y los administradores (los de la mesa tienen su propia pantalla).
const veDepositoWeb = (u: User) => u.role === 'admin' || tienePerfil(u, 'logistica') || tienePerfil(u, 'produccion');
const PANTALLA_INICIAL: Record<string, string> = { produccion: '/produccion', logistica: '/cronograma' };

// El CRM de escritorio. La versión celular (movil/) la elige Raiz.tsx.
export default function App({ puedeVolver = false }: { puedeVolver?: boolean }) {
  const { meta } = useMeta();
  const [menu, setMenu] = useState(false);
  // Notebook (pantallaChica.ts): menú compacto, con el botón de arriba para verlo entero.
  const angosta = useMedia(ANGOSTA);
  const { entero, cambiar: cambiarMenu } = useMenuEntero();
  // Solo los íconos, a elección de cada uno (menuIconos.css); con la flechita del encabezado del menú.
  const { soloIconos, cambiar: cambiarIconos } = useSoloIconos();
  const barra = useRef<HTMLDivElement>(null);
  const loc = useLocation();
  // Antes de dibujar la pantalla nueva: así cada lista sabe si se vuelve a ella desde una ficha o se entra de cero.
  registrarRuta(loc.pathname);
  useEffect(() => setMenu(false), [loc.pathname]);
  const ventas = esVentas(meta.me);
  // Perfiles Producción y Logística: sin la parte comercial (contactos, empresas y negocios).
  const produccion = esOperaciones(meta.me);   // Producción y Logística: sin la parte comercial
  const logistica = tienePerfil(meta.me, 'logistica');   // la barra lateral de Logística suma Choferes
  // Marketing (src/worker/alcance.ts): sin Pedidos ni Operaciones (salvo las Notas de productos, para mirar).
  const marketing = esMarketing(meta.me);
  const sinOps = ventas || marketing;
  // Solo Logística (pedido de Rodrigo del 10/12/2026): sin Pedidos; los abre desde Producción, Cronograma y Entregas.
  const sinPedidos = marketing || soloLogistica(meta.me);
  // Solo Logística, tampoco Productos (los vendidos y sus notas; pedido de Rodrigo del 10/12/2026). Las notas de cada producto
  // las sigue viendo en el pedido y en Producción.
  const sinProductos = soloLogistica(meta.me);
  // Bandeja «Facturación» (FacturacionBandeja.tsx, 15/12/2026): el lado comercial y quienes aprueban; el número es lo que
  // le toca a quien mira (aprobar o contestar).
  const veFacturacion = !sinPedidos && !produccion;

  // Al abrir el Hub (no al tocar «Inicio»): el perfil Producción arranca en Producción y Logística en el Cronograma.
  const navigate = useNavigate();
  useEffect(() => {
    const inicio = meta.me.role === 'admin' ? undefined : PANTALLA_INICIAL[perfilesDe(meta.me)[0]];   // el perfil principal
    if (inicio && tieneOperaciones && loc.pathname === '/' && !loc.search.includes('eos=1')) navigate(inicio, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Las secciones de cada grupo del menú lateral, como vienen; las claves son las de src/worker/menu.ts.
  const menuPref = usePrefMenu();
  // Y solo las que usa esta empresa (src/empresa.ts).
  const si = (cond: boolean, it: ItemMenu) => (cond && tieneSeccion(it.clave as ClaveSeccion) ? [it] : []);
  const grupos: Array<{ clave: string; nombre: string; items: ItemMenu[] }> = [
    { clave: 'crm', nombre: 'CRM', items: [
      ...si(!produccion, { clave: 'contacts', nombre: 'Contactos', el: <NavLink to="/contacts" className="nav-link"><Icon name="contact" />Contactos</NavLink> }),
      // Empresas: también Producción y Logística, que ven solo los proveedores e impresores (records.ts buildWhere, 17/12/2026).
      ...si(true, { clave: 'companies', nombre: 'Empresas', el: <NavLink to="/companies" className="nav-link"><Icon name="company" />Empresas</NavLink> }),
      ...si(!produccion, { clave: 'deals', nombre: 'Negocios', el: <NavLink to="/deals" className="nav-link"><Icon name="deal" />Negocios</NavLink> }),
      ...si(!sinPedidos, { clave: 'orders', nombre: 'Pedidos', el: <NavLink to="/orders" className="nav-link"><Icon name="order" />Pedidos</NavLink> }),
    ] },
    // Marketing (21/12/2026): Email marketing (EmailMarketing.tsx, marketing.ts), que ven el perfil
    // Marketing y los administradores, y Documentos con tracking (documentos.ts), catálogos y propuestas con un enlace por persona.
    { clave: 'marketing', nombre: 'Marketing', items: [
      ...si(veEmailMarketing(meta.me), { clave: 'marketing', nombre: 'Email marketing', el: <NavLink to="/marketing" className="nav-link"><Icon name="email" />Email marketing</NavLink> }),
      // Secuencias (Secuencias.tsx, 22/12/2026): mails desde la casilla de cada comercial. Comercial, Back office, Marketing (mira) y admin.
      ...si(veSecuencias(meta.me), { clave: 'secuencias', nombre: 'Secuencias', el: <NavLink to="/secuencias" className="nav-link"><Icon name="send" />Secuencias<Beta de="secuencias" /></NavLink> }),
      ...si(!produccion, { clave: 'documentos', nombre: 'Documentos', el: <NavLink to="/documentos" className="nav-link"><Icon name="documento" />Documentos</NavLink> }),
    ] },
    // Operaciones, en el orden del trabajo: Producción, Cronograma, Recorridos y Entregas (y Choferes en Logística).
    // Perfil Ventas: Cronograma (para mirar: lo suyo con detalle, lo demás en general) y Recorridos. Marketing: nada.
    { clave: 'operaciones', nombre: 'Operaciones', items: [
      ...si(!sinOps, { clave: 'produccion', nombre: 'Producción', el: <NavLink to="/produccion" className="nav-link"><Icon name="printer" />Producción</NavLink> }),
      // Proveedores e impresores (ProveedoresImpresores.tsx, 17/12/2026): la lista de los desplegables de Producción.
      // En el menú dice solo «Proveedores», para que entre en un renglón como las demás (Rodrigo, 18/12/2026).
      ...si(!sinOps, { clave: 'proveedores', nombre: 'Proveedores', el: <NavLink to="/proveedores" className="nav-link"><Icon name="fabrica" />Proveedores</NavLink> }),
      ...si(!marketing, { clave: 'cronograma', nombre: 'Cronograma', el: <NavLink to="/cronograma" className="nav-link"><Icon name="calendar" />Cronograma</NavLink> }),
      // Depósito (deposito/Deposito.tsx, docs/DEPOSITO.md): lo que marcó la mesa, para que Logística lo verifique. Logística, Producción y admin.
      ...si(veDepositoWeb(meta.me), { clave: 'deposito', nombre: 'Depósito', el: <NavLink to="/deposito" className="nav-link"><Icon name="box" />Depósito</NavLink> }),
      // Recorridos: todos cargan lo que el chofer tiene que llevar o retirar (recorridos.ts).
      ...si(!marketing, { clave: 'recorridos', nombre: 'Recorridos', el: <NavLink to="/recorridos" className="nav-link"><Icon name="route" />Recorridos</NavLink> }),
      ...si(!sinOps, { clave: 'entregas', nombre: 'Entregas', el: <NavLink to="/entregas" className="nav-link"><Icon name="truck" />Entregas<ContadorMenu tipo="entregas" /></NavLink> }),
      // Facturación en Operaciones, después de Entregas (pedido de Rodrigo del 15/12/2026: en CRM quedaba desprolijo).
      ...si(veFacturacion, { clave: 'facturacion', nombre: 'Facturación', el: <NavLink to="/facturacion" className="nav-link"><Icon name="receipt" />Facturación<ContadorMenu tipo="facturacion" /></NavLink> }),
      // Perfil Logística: el código de cada chofer para su app, a mano (los administradores, en Entregas → Choferes).
      ...si(logistica, { clave: 'choferes', nombre: 'Choferes', el: <NavLink to="/choferes" className="nav-link"><Icon name="volante" />Choferes</NavLink> }),
      // No conformidades (NoConformidades.tsx, noConformidades.ts; pedido de Rodrigo del 09/12/2026): los reclamos de clientes.
      // Todos menos Marketing; cada uno ve las suyas o lo que su permiso deja.
      ...si(!marketing, { clave: 'no-conformidades', nombre: 'No conformidades', el: <NavLink to="/no-conformidades" className="nav-link"><Icon name="alert" />No conformidades</NavLink> }),
    ] },
    // Recursos (pedido de Rodrigo del 01/12/2026): lo que se consulta para trabajar, aparte de los módulos del día a día.
    // Productos (Productos.tsx): los vendidos y sus notas; lo ven todos, las notas las escriben Producción y los
    // administradores.
    { clave: 'recursos', nombre: 'Recursos', items: [
      ...si(!sinProductos, { clave: 'productos', nombre: 'Productos', el: <NavLink to="/productos" className="nav-link"><Icon name="remera" />Productos</NavLink> }),
    ] },
    // Reportes (pedido de Rodrigo del 01/12/2026): Analíticas, los números de cada área en una sola entrada (18/11/2026).
    // Adentro, una pestaña por tema según el perfil (Analiticas.tsx).
    { clave: 'reportes', nombre: 'Reportes', items: [
      ...si(analiticasDe(meta.me).length > 0, { clave: 'analiticas', nombre: 'Analíticas', el: <NavLink to="/analiticas" className="nav-link"><Icon name="chart" />Analíticas</NavLink> }),
    ] },
  ];
  // Mensajes sin leer en las conversaciones que sigue (y si lo mencionaron).
  const sinLeer = useNoLeidas();
  useAvisoMensajes();   // el sonido cuando le llega uno
  return (
    <div className={`shell${soloIconos ? ' solo-iconos' : entero ? ' menu-entero' : ''}`}>
      <nav className={`sidebar${menu ? ' open' : ''}`} aria-label="Menú principal">
        {/* El logo lleva a Inicio, como en cualquier sistema (pedido de Rodrigo del 01/12/2026); si ya está en Inicio, cierra el menú. */}
        <Link to="/" className="brand" aria-label={`${EMPRESA.hub}: ir a Inicio`} title="Ir a Inicio" onClick={() => setMenu(false)}><img src={EMPRESA.logoHub} alt="" /><img className="simbolo" src={EMPRESA.simboloHub} alt="" /><span>Hub</span></Link>
        {/* Achicar la barra a solo los íconos (31/12/2026): una flechita en el encabezado, sin texto (pedido de Rodrigo); achicada, mira para afuera.
            En el celular el menú se abre encima y no hace falta. */}
        <button type="button" className="menu-achicar" onClick={cambiarIconos} aria-label={soloIconos ? 'Mostrar los nombres del menú' : 'Dejar solo los íconos del menú'}
          title={soloIconos ? 'Mostrar los nombres' : 'Dejar solo los íconos'}><Icon name="chevron" size={18} /></button>
        {/* Solo esto se scrollea: el logo arriba y el nombre abajo quedan fijos (pedido de Rodrigo del 15/12/2026). */}
        <div className="sidebar-nav" ref={barra}>
        <NavLink to="/" end className="nav-link"><Icon name="home" />Inicio</NavLink>
        <NavLink to="/tasks" className="nav-link"><Icon name="task" />Tareas<ContadorMenu tipo="tareas" /></NavLink>
        <NavLink to="/conversaciones" className="nav-link"><Icon name="chat" />Conversaciones
          {sinLeer.no_leidos ? <span className={`count badge${sinLeer.menciones ? ' mencion' : ''}`} title={sinLeer.menciones ? `${sinLeer.no_leidos} sin leer · te mencionaron` : `${sinLeer.no_leidos} sin leer`}>{sinLeer.menciones ? '@ ' : ''}{sinLeer.no_leidos}</span> : null}</NavLink>
        {/* Charla semanal con la IA (Charla.tsx, pedido de Rodrigo del 08/12/2026): la entrevista de voz de cada semana. */}
        {tieneSeccion('charla') && (ventas || meta.me.role === 'admin') && <NavLink to="/charla" className="nav-link"><Icon name="mic" />Charla semanal<Beta de="charla" /></NavLink>}
        {/* EOS (docs/EOS.md, pedido de Dirección del 31/12/2026): es de toda la empresa, así que va aparte de los grupos y con su logo. Solo
            lo ve quien participa de alguna reunión. */}
        {tieneSeccion('eos') && meta.eos?.participa && <NavLink to="/eos" className={({ isActive }) => `nav-eos${isActive ? ' active' : ''}`}><LogoEos v={meta.eos.logo} /><Beta de="eos" /></NavLink>}
        {/* Cada grupo, con una línea sutil arriba (pedido de Rodrigo del 16/11/2026): CRM, Marketing, Operaciones, Recursos y Reportes.
            Cada uno con su ícono para ordenar, ocultar o mostrar sus secciones (MenuLateral.tsx, 15/12/2026). Cada entrada
            sale solo si el perfil la ve (lo mismo que src/worker/menu.ts); sin ninguna, no aparece ni el título. */}
        {grupos.map((g) => <GrupoMenu key={g.clave} clave={g.clave} nombre={g.nombre} items={g.items} pref={menuPref.pref[g.clave]} onGuardar={menuPref.guardar} error={menuPref.error} />)}
        </div>
        {soloIconos && <NombreAlPasar barra={barra} />}
        {/* Tocando el nombre (pedido de Rodrigo del 10/12/2026, como en la mayoría de las apps): Configuración (solo
            administradores), Claude conectado y cerrar sesión. Ya no van sueltos en el menú. El tema pasó arriba a la
            derecha, al lado de la campanita (TemaBoton.tsx, pedido de Rodrigo del 16/12/2026). */}
        <UserMenu name={meta.me.name} email={meta.me.email} photo={meta.me.photo_url} admin={meta.me.role === 'admin'} superadmin={!!meta.superadmin} mirando={!!meta.real_user} />
      </nav>
      <div className="main">
        {meta.real_user && <VerComoCartel />}
        <header className="topbar">
          <button className="btn ghost icon menu-btn" onClick={() => (angosta ? cambiarMenu() : setMenu(!menu))} aria-expanded={angosta ? entero : menu}
            aria-label={angosta ? (entero ? 'Achicar el menú' : 'Agrandar el menú') : 'Abrir menú'} title={angosta ? (entero ? 'Achicar el menú' : 'Agrandar el menú') : undefined}><Icon name="menu" size={20} /></button>
          <GlobalSearch />
          <span className="grow" />
          {/* Quién está usando el Hub ahora (PresenciaBoton.tsx, 24/12/2026). */}
          <PresenciaBoton />
          {/* Notificaciones (Notificaciones.tsx): menciones, respuestas, asignaciones y faltantes de entrega. */}
          {/* El tema (claro, oscuro, alto contraste o automático), chiquito al lado de la campanita (TemaBoton.tsx, 16/12/2026). */}
          <TemaBoton />
          <Campanita />
          {puedeVolver && <button type="button" className="btn" onClick={() => usarVersionCompleta(false)}>Versión celular</button>}
          <CreateMenu />
        </header>
        <Suspense fallback={<Cargando />}><Routes>
          <Route path="/" element={<Home />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/conversaciones" element={<ConversacionesPage />} />
          {/* Charla semanal con la IA (Charla.tsx): el lado comercial y los administradores. Quien recibe el resumen por mail
              (aunque sea de otro perfil) entra con el link (/charla?ver=N) a mirar esa charla; el servidor decide si puede. */}
          {tieneSeccion('charla') && <Route path="/charla" element={<CharlaPage />} />}
          {tieneSeccion('entregas') && !sinOps && <Route path="/entregas" element={<RemitosPage />} />}
          {tieneSeccion('facturacion') && veFacturacion && <Route path="/facturacion" element={<FacturacionBandejaPage />} />}
          {tieneSeccion('produccion') && !sinOps && <Route path="/produccion" element={<ProduccionPage />} />}
          {tieneSeccion('proveedores') && !sinOps && <Route path="/proveedores" element={<ProveedoresImpresoresPage />} />}
          {tieneSeccion('cronograma') && !marketing && <Route path="/cronograma" element={<CronogramaPage />} />}
          {tieneSeccion('deposito') && veDepositoWeb(meta.me) && <Route path="/deposito" element={<DepositoPage embebido />} />}
          {tieneSeccion('recorridos') && !marketing && <Route path="/recorridos" element={<RecorridosPage />} />}
          {tieneSeccion('analiticas') && analiticasDe(meta.me).length > 0 && <Route path="/analiticas" element={<AnaliticasPage />} />}
          {/* El link de antes de que existiera Analíticas. */}
          <Route path="/rendimiento" element={<Navigate to="/analiticas" replace />} />
          {tieneSeccion('productos') && !sinProductos && <Route path="/productos" element={<ProductosPage />} />}
          {!produccion && <Route path="/documentos" element={<DocumentosPage />} />}
          {veSecuencias(meta.me) && <Route path="/secuencias" element={<SecuenciasPage />} />}
          {veSecuencias(meta.me) && <Route path="/secuencias/:id" element={<SecuenciaPage />} />}
          {veEmailMarketing(meta.me) && <Route path="/marketing" element={<EmailMarketingPage />} />}
          {veEmailMarketing(meta.me) && <Route path="/marketing/plantillas/:id" element={<EditorPlantillaPage />} />}
          {veEmailMarketing(meta.me) && <Route path="/marketing/campanas/:id" element={<CampanaPage />} />}
          {/* Las consultas por WhatsApp pasaron a Analíticas; el link viejo sigue andando. */}
          <Route path="/consultas" element={<Navigate to="/analiticas?t=consultas" replace />} />
          {tieneSeccion('choferes') && (logistica || meta.me.role === 'admin') && <Route path="/choferes" element={<ChoferesPage />} />}
          {tieneSeccion('no-conformidades') && !marketing && <Route path="/no-conformidades" element={<NoConformidadesPage />} />}
          {tieneSeccion('eos') && <Route path="/eos" element={<EosPage />} />}
          <Route path="/settings/*" element={<Settings />} />
          <Route path="/:objectPath" element={<ListaOInicio operaciones={produccion && tieneOperaciones} sinPedidos={sinPedidos} />} />
          <Route path="/:objectPath/:id" element={<RecordPage />} />
        </Routes></Suspense>
        {/* Al pie: la barra de las vistas (BarraVista en vistas.tsx) se dibuja acá cuando la pantalla tiene vistas. */}
        <div id="barra-vista" />
      </div>
      {/* Chispín, abajo a la derecha: el buzón de ideas para mejorar el Hub (Chispin.tsx). */}
      {tieneSeccion('ideas') && <Chispin />}
      {/* La llamada de la charla semanal: ventana grande o cajita en la esquina; cambiar de pantalla no la corta. */}
      {tieneSeccion('charla') && <LlamadaCharla />}
      {/* La grabación de la reunión de EOS: si quien graba se va a otra pantalla, sigue y se ve abajo. */}
      {tieneSeccion('eos') && <GrabandoAfuera />}
    </div>
  );
}

// Negocios y Pedidos, en una empresa que no los usa (src/empresa.ts), no existen: el link lleva al Inicio.
function ListaOInicio({ operaciones, sinPedidos }: { operaciones: boolean; sinPedidos: boolean }) {
  const { objectPath = '' } = useParams();
  if (!usaTipo(typeFromPath(objectPath))) return <Navigate to="/" replace />;
  return operaciones ? <SoloPedidos sinPedidos={sinPedidos} /> : <ObjectIndex />;
}

// Perfiles Producción y Logística: de las listas, solo Pedidos (las fichas de un cliente o proveedor se abren desde el pedido).
// Solo Logística, ni esa: al Cronograma, su pantalla de entrada.
function SoloPedidos({ sinPedidos }: { sinPedidos: boolean }) {
  const { objectPath } = useParams();
  // Empresas sí: solo proveedores e impresores (el servidor filtra; 17/12/2026).
  if (objectPath === 'companies') return <ObjectIndex />;
  if (sinPedidos) return <Navigate to="/cronograma" replace />;
  return objectPath === 'orders' ? <ObjectIndex /> : <Navigate to="/orders" replace />;
}

// «Crear»: contacto, empresa, negocio y pedido (Producción y Logística, solo pedido) y, para todos los que cargan, un
// encargo para el recorrido (pedido de Rodrigo del 19/11/2026; el mismo formulario de Recorridos).
function CreateMenu() {
  const { meta } = useMeta();
  const produccion = esOperaciones(meta.me);
  // Marketing: contactos, empresas y negocios (leads; los pedidos y los encargos de Recorridos no son de su perfil).
  const marketing = esMarketing(meta.me);
  const encargos = tieneSeccion('recorridos') && meta.me.role !== 'viewer' && !marketing;
  // Solo Logística: no crea pedidos (pedido de Rodrigo del 10/12/2026); le queda el encargo.
  // Y para nadie, desde el 18/12/2026: los pedidos vienen de Finnegans (pedidosAMano.ts); solo con la llave de Configuración.
  const sinPedido = soloLogistica(meta.me) || !meta.crea_pedidos;
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<ObjectType | null>(null);
  const [encargo, setEncargo] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      {/* Con borde, no azul: el azul queda para la acción principal de cada pantalla (docs/BOTONES.md, decisión del 16/12). */}
      <button className="btn" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open}><Icon name="plus" size={16} />Crear</button>
      {open && (
        <div className="popover" style={{ right: 0, top: 42 }}>
          {(Object.keys(OBJECTS) as ObjectType[]).filter((t) => usaTipo(t) && (!produccion || t === 'order') && (!marketing || t !== 'order') && !(sinPedido && t === 'order')).map((t) => (
            <div key={t} className="opt" {...opcionMenu(() => { setType(t); setOpen(false); })}><Icon name={t} size={16} />{OBJECTS[t].single}</div>
          ))}
          {encargos && <div className="opt" {...opcionMenu(() => { setEncargo(true); setOpen(false); })}><Icon name="route" size={16} />Encargo</div>}
          {/* Quien antes creaba pedidos ve por qué ya no está (pedidosAMano.ts). */}
          {!meta.crea_pedidos && !marketing && !soloLogistica(meta.me) && <div className="muted small" style={{ padding: '6px 10px', maxWidth: 240 }} title={SIN_CREAR_PEDIDOS}><Icon name="order" size={14} /> Los pedidos vienen de Finnegans</div>}
        </div>
      )}
      {type && <CreateRecord type={type} onClose={() => setType(null)} />}
      {/* Si está abierto Recorridos, se actualiza con el encargo nuevo. */}
      {encargo && <EncargoModal onClose={() => setEncargo(false)} onListo={() => { setEncargo(false); window.dispatchEvent(new Event('encargos:cambio')); }} />}
    </div>
  );
}

// Mirando como otro usuario: arriba de todo, siempre a la vista, quién es y cómo volver.
function VerComoCartel() {
  const { meta } = useMeta();
  const u = meta.me;
  return (
    <div className="ver-como-cartel" role="status">
      <Icon name="eye" size={16} />
      <span className="grow">Estás viendo el CRM como <b>{u.name}</b> <span className="ver-como-quien">({nombresPerfiles(u)}{u.role !== 'admin' ? ` · ${ROLE_LABEL[u.role] ?? u.role}` : ''})</span>.
        {' '}Es solo para mirar: no se puede cambiar nada.</span>
      <button className="btn sm" onClick={() => verComo(null)}>Volver a {meta.real_user?.name.split(' ')[0] ?? 'mi usuario'}</button>
    </div>
  );
}

// Elegir a quién mirar: los usuarios activos, buscando por nombre, mail, perfil o equipo.
function VerComoModal({ onClose }: { onClose: () => void }) {
  const { meta } = useMeta();
  const [q, setQ] = useState('');
  const yo = meta.real_user?.id ?? meta.me.id;
  const norm = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const equipo = (u: User) => meta.teams.find((t) => t.id === u.team_id)?.name ?? '';
  const lista = meta.users.filter((u) => u.active && !u.deleted_at && u.id !== yo)
    .filter((u) => !q || norm(`${u.name} ${u.email} ${nombresPerfiles(u)} ${equipo(u)}`).includes(norm(q)));
  return (
    <Modal title="Ver el CRM como…" onClose={onClose}>
      <p className="muted small" style={{ margin: 0 }}>Ves lo mismo que ve esa persona (sus pipelines, sus tareas, sus conversaciones y lo que puede hacer), sin salir de tu sesión.
        Es solo para mirar: mientras tanto no se puede cambiar nada. Arriba queda el botón para volver a tu usuario.</p>
      <input className="input" autoFocus placeholder="Buscar por nombre, mail, perfil o equipo…" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && lista.length === 1) verComo(lista[0].id); }} />
      <div className="ver-como-lista">
        {lista.map((u) => (
          <button key={u.id} type="button" className="ver-como-fila" onClick={() => verComo(u.id)}>
            <Avatar name={u.name} photo={u.photo_url} />
            <span className="grow" style={{ minWidth: 0 }}><b className="ellipsis" style={{ display: 'block' }}>{u.name}</b><span className="small muted ellipsis" style={{ display: 'block' }}>{u.email}</span></span>
            <span className="small muted">{[nombresPerfiles(u), equipo(u)].filter(Boolean).join(' · ')}</span>
          </button>
        ))}
        {!lista.length && <div className="muted small" style={{ padding: 12 }}>Nadie coincide con «{q}».</div>}
      </div>
    </Modal>
  );
}

function UserMenu({ name, email, photo, admin, superadmin, mirando }: { name: string; email: string; photo?: string | null; admin: boolean; superadmin: boolean; mirando: boolean }) {
  const navigate = useNavigate();
  const claude = useConectarClaude();
  const instalarApp = useInstalar();
  const ir = (accion: () => void) => ({
    onClick: () => { setOpen(false); accion(); },
    onKeyDown: (e: TeclaEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(false); accion(); } },
  });
  const [open, setOpen] = useState(false);
  const [elegirUsuario, setElegirUsuario] = useState(false);
  const [apodo, setApodo] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, [open]);
  return (
    <div className="me-wrap" ref={ref}>
      {/* Fuera del menú lateral: si no, hereda su letra blanca. */}
      {elegirUsuario && createPortal(<VerComoModal onClose={() => setElegirUsuario(false)} />, document.body)}
      {apodo && createPortal(<ApodoModal onClose={() => setApodo(false)} />, document.body)}
      {claude.ventana}
      {instalarApp.ventana}
      {open && (
        <div className="popover me-menu" role="menu" aria-label="Tu usuario">
          <CambiarHub />
          {/* Configuración: solo los administradores, como antes en el menú lateral (la ruta la cuida Settings.tsx). */}
          {admin && <div className="opt" role="menuitem" tabIndex={0} {...ir(() => navigate('/settings'))}><Icon name="settings" size={16} />Configuración</div>}
          {/* Apodo (Apodo.tsx): con qué lo saluda el Hub. */}
          <div className="opt" role="menuitem" tabIndex={0} {...ir(() => setApodo(true))} title="El apodo con el que te saluda el Hub"><Icon name="smile" size={16} />Cómo te saludamos</div>
          {/* Conectar Claude con el CRM (ConectarClaude.tsx), con el punto verde si ya está conectado. */}
          <div className="opt" role="menuitem" tabIndex={0} {...ir(claude.abrir)} title="Usar Claude con el CRM: buscar, cargar y actualizar conversando">
            <Icon name="spark" size={16} />{claude.conectado ? 'Claude conectado' : 'Conectar con Claude'}
            {claude.conectado && <span className="cc-ok" aria-label="Conectado" />}
          </div>
          {/* El Hub como app de la compu (instalar.tsx, docs/ESCRITORIO.md): solo si el navegador lo permite y todavía no está instalado. */}
          {instalarApp.modo && <div className="opt" role="menuitem" tabIndex={0} {...ir(instalarApp.instalar)} title="Abrir el Hub en su propia ventana, con ícono en la barra de tareas o el Dock">
            <Icon name="download" size={16} />Instalar en la compu
          </div>}
          <div className="sep" role="separator" />
          {superadmin && <>
            <div className="grp">Superadmin</div>
            <div className="opt" role="menuitem" tabIndex={0} onClick={() => { setOpen(false); setElegirUsuario(true); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { setOpen(false); setElegirUsuario(true); } }}><Icon name="eye" size={16} />{mirando ? 'Ver como otro usuario…' : 'Ver como…'}</div>
            {mirando && <div className="opt" role="menuitem" tabIndex={0} onClick={() => verComo(null)} onKeyDown={(e) => { if (e.key === 'Enter') verComo(null); }}>
              <Icon name="x" size={16} />Volver a mi usuario</div>}
          </>}
          {/* Cerrar sesión (login con Google, login.ts): borra la sesión y vuelve a la pantalla de ingreso. */}
          {superadmin && <div className="sep" role="separator" />}
          <a className="opt salir" role="menuitem" href="/auth/salir"><Icon name="logout" size={16} />Cerrar sesión</a>
        </div>
      )}
      <button type="button" className="me" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} title={admin ? "Tu usuario: configuración, Claude y cerrar sesión" : "Tu usuario: Claude y cerrar sesión"}>
        <Avatar name={name} photo={photo} /><div><b>{name}</b>{email}</div><Icon name="updown" size={16} />
      </button>
    </div>
  );
}
