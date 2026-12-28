export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  // Los PDFs de Documentos (documentos.ts, docs/DOCUMENTOS.md), en R2. Sin el binding, Documentos avisa que falta.
  DOCUMENTOS?: R2Bucket;
  // Freno de escrituras del conector (frenoConector.ts): límite de pedidos de Cloudflare, por usuario.
  FRENO_CONECTOR?: RateLimit;
  // Freno del formulario web público (frenoForm.ts): límite de pedidos de Cloudflare, por IP. Sin el binding no frena.
  FRENO_FORM?: RateLimit;
  // Freno de lo que entra de STP (stp.ts): límite de pedidos de Cloudflare, por IP. Sin el binding no frena.
  FRENO_STP?: RateLimit;
  // Cada «base ocupada» (429), contada en Analytics Engine (sobrecargaCuenta.ts, Salud del Hub parte 5). Sin el binding no se cuenta.
  SOBRECARGAS?: AnalyticsEngineDataset;
  TIEMPOS_API?: AnalyticsEngineDataset;
  // Rastro de quién abre cada ficha (lecturaFichas.ts), en Analytics Engine y no en D1. Sin el binding no se registra.
  LECTURAS_FICHAS?: AnalyticsEngineDataset;
  // Quién está usando el Hub ahora (presencia.ts): un Durable Object, no D1. Sin el binding, no se muestra nada.
  PRESENCIA?: DurableObjectNamespace;
  // Cloudflare Access: el equipo (ej. "formas" en formas.cloudflareaccess.com) y el AUD de la aplicación.
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  // Solo para desarrollo local: entra como este usuario sin Access.
  DEV_USER_EMAIL?: string;
  // Login propio con Google (login.ts, docs/LOGIN.md): el cliente OAuth «Aplicación web» de Google Cloud y la clave con
  // que se firma la sesión. Sin estos tres, la página de login avisa que falta configurarlo.
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  // Email marketing, envío real (envio.ts, docs/EMAIL-MARKETING.md parte 6): las claves de un usuario de AWS con permiso
  // para mandar por SES, y la clave con que se firman los links de baja de cada mail (si falta, se usa SESSION_SECRET).
  AWS_SES_ACCESS_KEY_ID?: string;
  AWS_SES_SECRET_ACCESS_KEY?: string;
  MK_SECRET?: string;
  SES_API_URL?: string;   // solo para pruebas: SES simulado
  // Dominios de mail que pueden iniciar sesión (separados por coma). Por defecto, los de Formas.
  LOGIN_DOMINIOS?: string;
  // Solo para pruebas: Google simulado.
  GOOGLE_OAUTH_AUTH_URL?: string;
  GOOGLE_OAUTH_TOKEN_URL?: string;
  // Email del primer administrador (se crea solo la primera vez que entra).
  ADMIN_EMAIL?: string;
  APP_URL?: string;
  OTROS_HUBS?: string;   // los Hubs de las otras empresas del grupo: «soutex=https://…» (otrosHubs.ts)
  ARCA_FCE_URL?: string; // para las pruebas: la lista de empresas grandes de ARCA      // dirección pública del CRM, para los links de los mails
  // Cuenta de servicio de Google Workspace con delegación de dominio (gmail.readonly) para registrar mails.
  GOOGLE_SA_JSON?: string;
  // Solo para pruebas: otras URLs de Google.
  GOOGLE_TOKEN_URL?: string;
  GMAIL_API_URL?: string;
  CALENDAR_API_URL?: string;   // tests: un Google Calendar falso
  DRIVE_API_URL?: string;          // Drive simulado en las pruebas
  GOOGLE_USERINFO_URL?: string;    // perfil de Google (foto de los usuarios) simulado en las pruebas
  BOCETOS_DRIVE_FOLDER?: string;   // carpeta (o unidad compartida) de los bocetos, si no está en Configuración
  // ClickUp (lista PEC): los pedidos y su estado. Solo lectura.
  CLICKUP_TOKEN?: string;
  // Finnegans: las facturas de los pedidos. Solo lectura.
  FINNEGANS_CLIENT_ID?: string;
  FINNEGANS_CLIENT_SECRET?: string;
  // Facturación desde el Hub (facturacionDisparo.ts): la «Fire URL» y el token de la tarea programada de Claude que hace de agente.
  FACT_AGENTE_URL?: string;
  FACT_AGENTE_TOKEN?: string;
  // La corrida urgente del agente (facturacionDisparo.ts): token de GitHub con permiso Actions sobre el repo privado del agente.
  FACT_GH_TOKEN?: string;
  FACT_GH_REPO?: string;     // por defecto rodrigomateus-debug/formas-facturacion-agente
  // Solo para pruebas: ClickUp y Finnegans simulados.
  CLICKUP_API_URL?: string;
  DNS_API_URL?: string;   // DNS sobre HTTPS para revisar los dominios de los mails (marketing.ts); por defecto, Cloudflare
  SUBREQUESTS?: string;   // consultas a otros servicios por corrida (default 45; ver budget.ts)
  FINNEGANS_API_URL?: string;
  // Google Maps (Places API): valida las direcciones de entrega de los pedidos (direcciones.ts). Sin la clave, las direcciones
  // se cargan a mano y quedan «sin validar».
  GOOGLE_MAPS_API_KEY?: string;
  GOOGLE_PLACES_API_URL?: string;   // solo para pruebas: Google Maps simulado
  // API de Claude (Anthropic): lee los remitos (remitos.ts). Sin la clave, los remitos se guardan igual y esperan.
  ANTHROPIC_API_KEY?: string;
  // API de Darwin (darwin.ts): con la clave, «Conectar Darwin» suscribe al CRM a los eventos de las conversaciones.
  DARWIN_API_KEY?: string;
  INBOUND_URL?: string;      // solo para pruebas: Inbound Tools simulado (inbound.ts)
  DARWIN_API_URL?: string;   // solo para pruebas: Darwin simulado
  ANTHROPIC_BASE_URL?: string;   // solo para pruebas: Claude simulado
  // Solo para pruebas: el buscador de direcciones del mapa (cronograma.ts), simulado. Por defecto, Nominatim de OpenStreetMap.
  GEOCODER_URL?: string;
  // El servicio de rutas para medir los recorridos (rendimiento.ts). Por defecto, el público de OSRM; en las pruebas, simulado.
  OSRM_URL?: string;
  // Solo para pruebas: la planilla de la libreta de direcciones (cronograma.ts), simulada.
  LUGARES_CSV_URL?: string;
  // Solo para pruebas: la Sheets API de Google (el historial de la planilla de Recorridos, recorridos.ts), simulada.
  SHEETS_API_URL?: string;
  // GIPHY (gifs.ts): los GIFs y stickers de los chats. Sin la clave, el botón de GIF avisa que falta cargarla.
  GIPHY_API_KEY?: string;
  GIPHY_API_URL?: string;   // solo para pruebas: GIPHY simulado
  // GitHub (sincrostp.ts): token con permiso Actions para disparar cada hora el workflow que carga las fotos y el costo del
  // logo de los productos, porque el cron de GitHub saltea corridas. Sin el token, no se dispara.
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_REPO?: string;      // por defecto rodrigomateus-debug/formas-crm
  GITHUB_API_URL?: string;   // solo para pruebas: GitHub simulado
  // Charla semanal con la IA (charlas.ts, docs/CHARLAS.md): la clave de ElevenLabs, con permiso de Agents (conexión firmada y
  // leer conversaciones). Sin la clave, «Mi charla» avisa que falta.
  ELEVENLABS_API_KEY?: string;
  ELEVENLABS_API_URL?: string;   // solo para pruebas: ElevenLabs simulado
}

// Perfiles (pedido de Rodrigo del 02/11/2026): el área de cada usuario. Admin ve y puede todo; Comercial es el perfil
// Ventas, que ve lo suyo (alcance.ts, 12/11/2026); Back office atiende a otras vendedoras (20/11/2026); Producción y Logística
// ven los pedidos; Marketing ve la base comercial para campañas, sin pedidos ni operaciones (01/12/2026); Depósito, la mesa
// de producción y depósito, ve solo lo del día en el depósito (15/12/2026, deposito.ts). Se pueden tener varios (`perfiles`, el primero el principal; alcance.ts). Qué puede hacer
// (editar, borrar, solo mirar) lo dice role; un admin tiene perfil admin y viceversa.
export const PROFILES = ['admin', 'comercial', 'backoffice', 'produccion', 'logistica', 'marketing', 'deposito'] as const;
export type Profile = (typeof PROFILES)[number];

export interface User {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'manager' | 'member' | 'viewer';
  profile: Profile;            // el principal, por compatibilidad (Back office se guarda como comercial; alcance.ts)
  perfiles?: string | null;    // JSON con todos sus perfiles, el primero el principal (alcance.ts, perfilesDe)
  team_id: number | null;
  extra_teams?: string;
  pipelines?: string | null;   // JSON con los pipelines que ve (Configuración → Usuarios); NULL: según sus equipos
  active: number;
  photo_url?: string | null;   // foto de su cuenta de Google (fotos.ts)
  apodo?: string | null;       // con el que lo saluda el Hub (apodo.ts); sin apodo, el primer nombre
  sonido_mensajes?: number;    // 1: el Hub suena cuando le llega un mensaje (web/src/AvisoMensajes.ts); prendido por defecto
  avisos_mail?: number;        // 1: recibe los avisos por mail (avisos.ts); apagado por defecto
  superadmin?: number;         // 1: puede «Ver como» otro usuario (auth.ts); el de ADMIN_EMAIL lo es siempre
  aprueba_facturas?: number;   // 1: aprueba la emisión de facturas pedidas desde el Hub (facturacion.ts); el de ADMIN_EMAIL siempre
  aprueba_propias_campanas?: number; // 1: aprueba sus propias campañas de Email marketing (campanas.ts, puedeAprobar); lo da un admin
  agente_facturacion?: number; // 1: es el usuario del agente de facturación (Claude, por el MCP; facturacion.ts)
  gerencia_team?: number | null; // Ventas: gerenta de ese equipo, ve y edita lo del equipo (alcance.ts)
  ve?: string;                 // Ventas, qué ve (alcance.ts): 'suyo', 'equipo' o 'todos'
  ve_usuarios?: string;        // Ventas: además, lo de estas personas (JSON con sus ids)
  direccion?: number;          // 1: Inicio de Dirección, con los resultados de todo el equipo (direccion.ts)
  cambia_empresa?: number;     // 1: ve el pase al Hub de la otra empresa en su menú (otrosHubs.ts)
  codigo_at?: string | null;   // Depósito: cuándo se le dio su código de ingreso de 8 números (login.ts; el código no se guarda, solo su firma)
  deleted_at?: string | null;  // eliminado en Configuración → Usuarios (no entra, no aparece; el historial conserva su nombre)
}

// Un mensaje de una conversación o el comentario de una tarea: solo qué es y dónde, nunca qué dice ni de quién.
export interface MensajeNuevo { tipo: 'mensaje' | 'tarea'; id: number; en: number }

export interface Ctx {
  user: User;
  // De dónde viene el cambio: 'crm' (pantalla), 'mcp' (Claude), 'api', 'darwin', 'linkedin', 'gmail', 'form', 'import', 'hubspot'.
  source: string;
  sourceDetail?: string;
  desdeConector?: boolean; // También si se entró al MCP con un token de integración de otro origen.
  tokenId?: number;   // el token con que entró (integraciones y choferes)
  claudeConectado?: boolean;   // el token es del «Conectar con Claude» de una persona (conectar.ts), no uno hecho a mano para una integración
  // Quién hizo el cambio afuera, cuando no es el usuario de la sincronización: en ClickUp, quien tiene asignado el PDV.
  // El historial lo guarda a su nombre (userId: su usuario del CRM, si lo tiene). Lo demás sigue siendo de `user`.
  // `via`: por dónde lo hizo, si no es el origen del pedido (el chofer, desde su app): el historial y la conversación lo
  // guardan con ese origen, para que se vea «Gabriel (app del chofer)» y no parezca un usuario del CRM.
  actor?: { name: string; userId: number | null; via?: 'chofer' };
  // «Ver como» (auth.ts): un superadmin mirando el CRM como `user`. Es solo para mirar: no se puede cambiar nada.
  realUser?: User;
  // Avisarle en el momento a quien tiene el Hub abierto que le llegó un mensaje (presencia.ts, avisarMensaje). Lo pone api.ts.
  mensajeNuevo?: (m: MensajeNuevo, para: () => Promise<number[]>) => void;
}

export type ObjectType = 'contact' | 'company' | 'deal' | 'order';
export const OBJECT_TYPES: ObjectType[] = ['contact', 'company', 'deal', 'order'];

export class HttpError extends Error {
  // `extra`: datos que acompañan el error en la respuesta (por ejemplo, para que la pantalla sepa qué hacer).
  constructor(public status: number, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

export function assertType(t: string): ObjectType {
  if (!OBJECT_TYPES.includes(t as ObjectType)) throw new HttpError(404, `Tipo de objeto desconocido: ${t}`);
  return t as ObjectType;
}

export const now = () => new Date().toISOString();
