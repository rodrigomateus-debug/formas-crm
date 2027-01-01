import { leerNumero } from '../../web/src/numeros';
import { etapaUsada, nombreEtapaPedido, opcionesEtapaPedido, unidadesDeUsuario } from './etapasPedido';
import { assertCrearPedido, guardarPedidosAMano, MENSAJE_SIN_PEDIDOS, pedidosAMano, puedeCrearPedidos, modoPedidos, permiteCrearPedidos } from './pedidosAMano';
import { procesarSalidaClickup } from './clickup';
import { asociarArchivo, borradorImpresor, mandarMailImpresor } from './mailImpresor';
import { estadoTraerPedidos, textoTraer, traerPedidosNuevos } from './produccionSincro';
import { buscarConsultas, conectarDarwin, estadoDarwin, pendientesDeRespuesta, resumirPendientes, suscripcionDarwin } from './darwin';
import { datosParaFacturar } from './facturar';
import { despertarAgente, estadoDisparo, pedirUrgente } from './facturacionDisparo';
import { aprobar, aprobarLote, bandeja as bandejaFacturacion, bandejaCuantos, cancelar, confirmarMail, crearTraba, editarTraba, facturacionConfig, facturacionDelPedido, guardarFacturacionConfig, listarBloqueos, listarTrabas, pedirCambios, pedirFactura, resolverBloqueo, responder } from './facturacion';
import { Hono, type Context } from 'hono';
import type { Ctx, Env, ObjectType, Profile, User } from './env';
import { assertType, HttpError, now, OBJECT_TYPES, PROFILES } from './env';
import { imagenDeJson } from './imagenJson';
import { motivoNoBorra, asegurarPuedeBorrar, esAdminBorra } from './borrarPropios';
import { requireRole, canWrite, esDeFormas, esSuperadmin, firmaCodigo, mailInterno, newToken, sha256, SOLO_MIRA_AFUERA } from './auth';
import { Meta, catalogoInicio, type Property } from './meta';
import {
  archiveRecords, buildWhere, conCoincidencia, createRecord, getRow, mergeRecords, ORDER_ANULADO, restoreRecord, rowToRecord, searchRecords, sqlFor, tagsFor, tagSql, updateRecord,
  resumenDeEmpresa, type CrmRecord, type Filter, type RecordRow, type SearchParams, UNIDADES, unidadesDeContactos, ORDER_READY } from './records';
import { associate, associationsOf, dissociate } from './associations';
import { createActivity, getActivity, listTasks, timeline, unlinkActivity, updateActivity, type ActivityInput } from './activities';
import { autoAssociateCompany } from './upsert';
import { importarFilas, type CuerpoImportacion } from './importar';
import { gmailConfig, syncAll, mailboxesToRead, DEFAULT_GMAIL } from './gmail';
import { agendarReunion, calendarConfig, DEFAULT_CALENDAR, syncCalendars, type NuevaReunion } from './calendar';
import { assertDealVisible, canSee, companiesFor, requireCompany, teamsOf, TIPOS_TAREA, visiblePipelineIds } from './pipelines';
import { clickupAttachment, clickupRemitos, clickupStatus, syncClickup } from './clickup';
import { corregir, marcarPropio, medirAMano, rendimiento } from './rendimiento';
import { completarDestinos } from './destinosia';
import { agrupar, desagrupar, editarGrupo, listarDestinos, ubicarDestinos } from './destinos';
import { borrarNota as borrarNotaLogistica, crearNota, horariosDePedido, notasDeDestino, notasDePedido, type Destino as DestinoNota } from './logistica';
import { textoPactada, type ModoHora } from '../../web/src/ruta';
import { fotoVehiculo, guardarFotoVehiculo, guardarVehiculo, quitarFotoVehiculo, vehiculos } from './vehiculos';
import { actualizarEntregaReal, pedidosDeTareas } from './entregaReal';
import type { ItemsAntes } from './itemsEntrega';
import { itemsAntesDe } from './itemsPedido';
import { asignarChofer, esDia, colgarMovimiento, revisarColgados, guardarEnviado, guardarBultos, direccionesSemana, guardarHora, guardarExpreso, guardarInterior, guardarTransportista, quitarTransportista, soltarPunto, actualizarLugares, buscarLugares, guardarLugaresConfig, lugaresConfig, puedeEditarCronograma, borrarNota, cronogramaConfig, dividirEntrega, fijarPunto, guardarCronogramaConfig, guardarDireccion, guardarFeriado, guardarNota, guardarRutas, marcarHecho, moverMovimiento, resolverSugerencia, rutaDelDia, vistaCronograma, filtrarPorComercial } from './cronograma';
import { cronogramaVentas, diasVentas, direccionesVentas } from './cronogramaVentas';
import { resolverCantidad, resolverQuitado } from './cambiosFinnegans';
import { avisarBocetoMal, avisarFaltaBoceto, marcarBoceto } from './bocetoProduccion';
import { vincularOc } from './ocManual';
import { agregarOpcion, combinarOpciones, guardarMailProduccion, buscarEmpresasParaOpcion, listaOpciones, agregarPiezas, borrarPieza, fotoDeProducto, fotoPieza, renombrarPieza, servirFotoPieza, confirmarPiezas, editarProduccion, editarProduccionGrupo, editarProduccionLote, guardarProduccionConfig, produccionConfig, produccionDeEmpresa, produccionDePedido, puedeEditarProduccion, recalcularPorServicios, replicaClickup, sumarPersonasProduccion, vistaProduccion } from './produccion';
import { adjuntosSql, armarAdjuntos, armarFotos, extrasDePedidos, fotosSql, orderProducts, type Adjuntos } from './productos';
import { cambiarTipo } from './servicios';
import { numeroPdv, vincularNegocio } from './vinculos';
import { pedidosParaNegocio } from './pdvNegocio';
import { pedidosDuplicados } from './pedidosfin';
import { cargarReferido, pipelineDe, referidosDeFicha } from './referidos';
import { PROP_ANTERIORES, detallePropietarios, drenarCola, encolarDondeOwner } from './propietarios';
import { asignarRazon, razonSocialDe, resolverEmpresa } from './razones';
import { cambiarClienteFinalNegocio, cambiarClienteFinalPedido, intermediarioDe, listaIntermediarios, pedidoDelHub, soloNumero, vistaEmpresa as vistaIntermediarios, vistaNegocio as vistaClienteFinalNegocio, vistaPedido as vistaClienteFinalPedido } from './intermediarios';
import { cambiarModo, empresaDeGrupo, empresaDeRazon, grupoIdDe, grupoPorId, listaGrupos, quitarRelacion, registrosDelGrupo, renombrar, vistaGrupo, type Modo } from './grupos';
import { PROPS_COMPRAS } from './clientes';
import { archivoDeJson, quitarAdjuntoEncargo, servirAdjuntoEncargo, subirAdjuntoEncargo } from './encargoAdjuntos';
import { adjunto, bandeja, internos, borrarMensaje, conversacion, editarMensaje, escribir, marcarLeido, marcarNoLeido, quitarAdjunto, reaccionar, seguir, seVe, subirAdjunto } from './conversacion';
import { marcarNotificaciones, notificaciones } from './notificaciones';
import { archivarTareasViejas, deshacerArchivoViejas, verTareasViejas } from './tareasViejas';
import { resumenTareasAutomaticas, revisarTareasAutomaticas } from './tareasAuto';
import { estadoFotosResena, guardarFotosResena } from './fotosResena';
import { buscarGifs } from './gifs';
import { borrarComentario, comentar, comentarios, editarComentario, guardarColaboradores, leerTarea, resumenTareas } from './tareas';
import { cupoIA, pedirIA, type PedidoIA } from './plantillasia';
import { borrarSeccion, cambiarSeccion, crearSeccion, listarSecciones } from './secciones';
import { listarInicios, verInicio } from './inicios';
import { guardarMarca, listarVersiones, restaurarVersion, verMarca, verVersion, type Marca } from './plantillas';
import { borrarPlantilla, catalogosParaMail, guardarPie, guardarPlantilla, listarPlantillas, subirImagen, verPie, verPlantilla, vistaPrevia, type Pie, type Plantilla } from './plantillas';
import { guardarEnvio, verEnvio } from './envio';
import { guardarSeguimiento, mapaCampana, metricasCampana, queSalioCampana, quienesCampana, verSeguimiento } from './seguimiento';
import { aprobar as aprobarCampana, borrarCampana, cambiarCampana, cancelar as cancelarCampana, comoPlantilla, correrCampanas, crearCampana, desprogramar as desprogramarCampana, devolver as devolverCampana, duplicarCampana, enviosDeCampana, guardarTope, leerTope, listarCampanas, mandarPrueba, pausar as pausarCampana, pedirRevision, programar as programarCampana, reanudar as reanudarCampana, verCampana, vistaPreviaCampana, type CuerpoCampana } from './campanas';
import { idsDeSegmento, permisoEnLote, segmentosSugeridos, agregarALista, conteosSegmentos, borrarSegmento, contarSegmento, guardarSegmento, listarSegmentos, listasDeContacto, quitarDeLista, verSegmento, type CuerpoSegmento, type PedidoConteo } from './segmentos';
import {
  borrarSecuencia, cambiarSecuencia, cancelarSecuencia, copiarSecuencia, correrSecuencias, crearSecuencia, desprogramarSecuencia, enviosDeSecuencia, guardarConfig as guardarConfigSecuencias, guardarFirma,
  listarSecuencias, pausarSecuencia, probarSecuencia, programarSecuencia, reanudarSecuencia, sacarContactos, sumarContactos, verConfig as verConfigSecuencias, verFirma, verSecuencia,
  vistaPreviaSecuencia, type CuerpoContactos, type CuerpoSecuencia,
} from './secuencias';
import { escribirSecuencia } from './secuenciasIa';
import { porComercial } from './secuenciasResultados';
import { escribirSeguimiento, listarSeguimientos, mandarSeguimiento, verSeguimiento as verSeguimientoSecuencia } from './secuenciasSeguir';
import { cambiarMarketing, cambiarPermisoPorDefecto, darDeBaja, permisoPorDefecto, verPermisoPorDefecto, importarSupresion, listaSupresion, marketingDe, revisarEmails, temasConfig, BASES, TEXTO_CONFIRMACION, type CambioMarketing } from './marketing';
import { actualizarLogo, elegidosDe, elegirLogo, empresaDe, logoPorId, logosYMarcas, quitarLogo, subirLogo } from './logos';
import { cambiarMarcas, imagenDeLogo, juntas, marcaPorId, marcasDe, pendientesDe, ponerImagen, proponerMarcas, propuestasDe, quitarMarca, renombrarMarca, servirImagen } from './marcas';
import { usarDeAntes, verUsadosAntes } from './usadosAntes';
import { anotarRespuesta, envioPorId, esperandoCliente, mandarAlCliente, paraElCliente } from './bocetosCliente';
import { bocetosDeMarca, cambiarMarcasDe, cuentasDe, marcasDeRegistros, ordenar, porOrdenar, registrosDeMarca, verMarcasDe } from './marcasRegistros';
import { idsUltimaVersion, actualizarBoceto, bocetoDesdeAdjunto, bocetoPorId, buscarBocetos, bocetosDe, bocetosDeNegocios, datosDeBoceto, quitarBoceto, subirBoceto, usarEnPedido } from './bocetos';
import { datosBoceteador } from './boceteador';
import { bajarArchivo, driveConfig, guardarDriveConfig, probarDrive } from './drive';
import { proximaSincro, sincronizarPedido } from './sincroPedido';
import { eliminadoDe, listaEliminados, resolverEliminado } from './eliminadosFin';
import { aplicarControl, controlPedidos } from './controlFin';
import { dispararPdfPendientes, estadoPdf, pedirPdf } from './facturaPdf';
import { documentosDestino, finnegansState, finnegansToken, pedidoIds, revisarRemitos, syncFacturas } from './finnegans';
import { actualizarFotos, fotosEstado } from './fotos';
import { agregarFotosNota, borrarFotoNota, borrarNotaProducto, crearNotaProducto, editarNotaProducto, fichaProducto, fotoNotaProducto, primeraFotoNota, productosConNotas, productosVendidos } from './notasproducto';
import { montosDesdePedidos, tienePedidos } from './montos';
import { borrarIdea, cambiarEstadoIdea, crearIdea, editarIdea, listarIdeas, votarIdea } from './ideas';
import { adjuntarNc, articulosDePedido, borrarNc, crearNc, editarNc, listarNc, opcionesNc, permisos as permisosNc, quitarAdjuntoNc, tomarNcRuta, verAdjuntoNc, verNc, notaNc } from './noConformidades';
import { guardarNcAvisosConfig, verNcAvisosConfig } from './ncAvisos';
import { importarAdjuntoNc, importarNc } from './ncImportar';
import { numerosNc } from './ncNumeros';
import { alertasNc, parecidasNc } from './ncRelacion';
import { recordatoriosAhora } from './ncPlazos';
import { aprobarTodas, cambiarTemas, charlaDeLaSemana, charlaParaInicio, guardarCharlasConfig, guardarModo, iniciarCharla, listarCharlas, mailDeTema, mandarMailDeTema, rearmarAgenda, revisarPropuesta, terminarCharla, verCharla, verCharlasConfig } from './charlas';
import { charlasDelEquipo, recordarCharla } from './charlasEquipo';
import { Budget } from './budget';
import { resumenDireccion, esDireccion } from './direccion';
import { inicioProduccion } from './inicioprod';
import { inicioVendedora } from './forecast';
import { kpisEos, unidadesEosDe, UNIDADES_EOS, type UnidadEos } from './eos';
import { kpisEosProduccion } from './eosProduccion';
import { avisarEntregasManana, revisarCambiosEntregas } from './avisosEntrega';
import { direccionesDe, guardarDirecciones, mapsConfigurado, sugerencias, type GuardarInput } from './direcciones';
import { adjuntosDePedidos, produccionDePedidos } from './pedidosprod';
import { festejosDePedidos } from './festejos';
import { cierresPendientes, siguienteCierre, terminarCierre } from './festejosCierres';
import { empresaDeQuien, resumenEmpresa } from './empresasListado';
import { assertHistorial, EMPRESA_RESUMEN, sinHistorial, veListadoEmpresas, assertActividadVisible, assertVisible, atiende, profileDeLista, esDeSuEquipo, esMarketing, marketingPuedeCambiar, esOperaciones, esSuyo, esVentas, gerenciaDe, idsVisibles, ladoComercial, ladoOperaciones, nombrePerfil, perfilesDe, propietariosPedidos, restringido, soloLogistica, sinVentas, VE, esDeposito } from './alcance';
import { origenDePedido } from './sobrecargaCuenta';
import { anotarLectura, type OrigenLectura } from './lecturaFichas';
import { datosRotulos, hojaRotulos } from './rotulos';
import { agregarAEmpresa, agregarDesdeRotulo, filaPide, guardarDeRotulo, olvidarCodigo, pideDeEmpresa, puedeQuitarPide, quitarPide } from './clientePide';
import { aprendeDeEmpresa, contestarDeEmpresa, contestarDeRotulo, filaRespuesta, quitarRespuesta, sabeDePedido } from './clienteAprende';
import { leerCodigos } from './clienteLee';
import { cambiarDato, empezar as empezarInvestigacion, exigirInformacion, guardar as guardarInformacion, informacionDe } from './investigacion';
import { cambiarDiaria, diariaDe, exigirDiaria, queTocaHoy } from './investigacionDiaria';
import { buscarParaRotular, direccionesRotulador, direccionRotulador, expresosRotulador, hojaRotulador, nuevoExpreso, pdvParaRotular } from './rotulador';
import { adjuntoDeposito, bocetoDeLaMesa, bultosDeposito, buscarPdv, chatDeposito, controlar, diaDeposito, fotoReal, escribirDeposito, leidoDeposito, MOTIVOS, paraVerificar, veDeposito, verAdjuntoDeposito, verificar } from './deposito';
import { numeroWhatsapp } from './documentos';
import { agenda, buscarDestinos, crearEncargo, diasDelDestino, editarEncargo, encargoPorId, guardarDestino, guardarRecorridosConfig, importarHistorial, listarEncargos,
  numerarRemito, recorridosConfig, remitoEgreso, remitoEgresoHtml, remitoHtml, sugerencias as sugerenciasRecorrido } from './recorridos';
import { cotizacionesApi } from './cotizaciones';
import { cotizadosApi, cotizadosDe } from './cotizados';
import { stpConfigApi } from './stp';
import { EN_CUANTOS_SQL, eosEnMenu, eosEquiposApi } from './eosEquipos';
import { eosReunionApi } from './eosReunion';
import { eosRepasoApi } from './eosRepaso';
import { eosMioApi } from './eosMio';
import { eosVinculosApi } from './eosVinculosApi';
import { eosFijoApi } from './eosFijo';
import { eosTrimestreApi } from './eosTrimestre';
import { guardarNp, npDelPedido, puedeCargarNp } from './npproveedor';
import { cargarOc, filaOc, numerarOc, ocsDelPedido, quitarOc, servirOc } from './ocCliente';
import { otrosHubs } from './otrosHubs';
import { grupoDe, guardarPrefMenu, guardarSoloIconos, leerPrefMenu, leerSoloIconos, prefMenuDe, menuDe, soloIconosDe, validarPrefGrupo } from './menu';
import { crearMuestra, editarMuestra, listarMuestras, moverMuestras, propuestaViaje, verMuestra } from './muestras';
import { archivoDeRemito, cambiarTipoRemito, remitoPorId, asignarRenglon, calcularEntrega, finalizarEntrega, recalcularEntrega, guardarRemito, itemsDe, leerPendientes, leerRemito, puedeFinalizar, remitoPublico, remitosDelPedido, remitosParaRevisar, remitosRevisados, revisarRemito } from './remitos';
import { avisarPedidosNuevos, recordarSinAvanzar } from './produccionAvisos';
import { asignarAlListo, estadoAsignar, guardarAsignarConfig } from './produccionAsignar';
import { marcarSinLogo } from './sinLogo';
import { adjuntoMail, mailCompleto } from './mailVista';
import { erroresApi } from './errores';
import { bandejaApi } from './bandeja';
import { chequeosApi } from './chequeos';
import { betaApi, enBeta } from './beta';
import { avisarMensaje, presenciaApi, presenciaPara } from './presencia';
import { saludBaseApi } from './saludBase';
import { inboundApi } from './inbound';
import { linkedinApi } from './linkedin';
import { linkedinChatsApi } from './linkedinResumen';
import { cambioUnico } from './cambiosUnicos';
import { limpiarApodo } from './apodo';
import { configMensajes, contactoDeTarea, guardarConfigMensajes } from './tareaCliente';
import { escribirA, sumarContactoPrincipal, vincularTarea, vinculosDeTarea } from './tareaVinculos';
import { guardarSoloHub, soloHubConNombres } from './soloHub';
import { corregirTipo, recalcularDeEmpresas, verTipo } from './tipoCliente';
import { beneficioDe, cambiarBeneficio, cambiarBeneficios, guardarPersonas, quitarPersona, verBeneficios } from './beneficios';

type FichaVisible = { user: User; row: RecordRow; meta: Meta };
type App = { Bindings: Env; Variables: { ctx: Ctx; fichaVisible?: FichaVisible } };
export const api = new Hono<App>();

// Mirando como otro usuario («Ver como», auth.ts) no se cambia nada: ni datos, ni lo leído, ni lo que sigue.
api.use('*', async (c, next) => {
  const ctx = c.get('ctx');
  // Avisar un error de la pantalla (errores.ts) no cambia datos: se anota a la persona de verdad.
  if (ctx.realUser && !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !(c.req.method === 'POST' && /^(?:\/api)?\/errores$/.test(c.req.path))) {
    throw new HttpError(403, `Estás viendo el CRM como ${ctx.user.name}: es solo para mirar. Volvé a tu usuario para hacer cambios.`, { ver_como: true });
  }
  await next();
});

// Guardar aunque la base esté ocupada (cambiosUnicos.ts): un cambio que la pantalla reintenta con la misma clave se hace
// una sola vez. Va después de «Ver como» (mirando no se cambia nada) y antes de los permisos, que se controlan igual.
api.use('*', cambioUnico);

// Quien escribe un mensaje (en cualquier ruta) le avisa en el momento a quien tiene el Hub abierto (presencia.ts).
api.use('*', async (c, next) => {
  c.get('ctx').mensajeNuevo = (m, para) => { try { avisarMensaje(c.env, c.executionCtx, m, para); } catch { /* sin dónde esperar: se ve en la próxima lectura */ } };
  await next();
});

// Perfil Depósito (deposito.ts, docs/DEPOSITO.md): la API le abre solo lo suyo (una lista cerrada, no una lista de lo que
// no puede): quién es, «Hoy en el depósito» y salir de «Ver como». Todo lo demás contesta 403, también por Claude (el conector
// pasa por acá con llamarApi y, además, solo le muestra sus herramientas; mcp.ts).
const DEPOSITO_PUEDE: Array<[string, RegExp]> = [
  ['GET', /^(?:\/api)?\/(?:me|meta|presencia\/pase)$/],
  ['GET', /^(?:\/api)?\/deposito\/(?:dia|buscar)$/],
  // Los rótulos de las cajas de una entrega (rotulos.ts): los datos y la hoja para imprimir.
  ['GET', /^(?:\/api)?\/deposito\/rotulos(?:\/hoja)?$/],
  // Lo que pide el cliente en el rótulo (clientePide.ts): su orden de compra, sus códigos y anotar que lo pide siempre.
  ['GET', /^(?:\/api)?\/deposito\/rotulos\/cliente\/\d+$/],
  ['POST', /^(?:\/api)?\/deposito\/rotulos\/(?:cliente|pide|pregunta|leer)$/],
  ['DELETE', /^(?:\/api)?\/deposito\/rotulos\/(?:pide|respuesta)\/\d+$/],
  // El Rotulador (web/rotulador): buscar un PDV, sus entregas ya cargadas y la hoja de varias.
  ['GET', /^(?:\/api)?\/deposito\/rotulador(?:\/pdv|\/hoja|\/direcciones|\/direccion|\/expresos)?$/],
  ['POST', /^(?:\/api)?\/deposito\/rotulador\/expresos$/],
  // Parte 2: marcar cada producto (OK o problema, cuántos llegaron) y los bultos de la tarjeta.
  ['POST', /^(?:\/api)?\/deposito\/(?:control|bultos|foto)$/],
  // El chat interno de los pedidos de la mesa (deposito.ts): leer, escribir, marcar leído, subir y ver fotos.
  ['GET', /^(?:\/api)?\/deposito\/chat\/\d+$/],
  ['POST', /^(?:\/api)?\/deposito\/chat\/\d+(?:\/leido|\/adjuntos)?$/],
  ['GET', /^(?:\/api)?\/deposito\/adjuntos\/\d+$/],
  // Ver los bocetos de los pedidos de la mesa (Rodrigo 17/12/2026), sin entrar a Drive.
  ['GET', /^(?:\/api)?\/deposito\/bocetos\/\d+$/],
  ['DELETE', /^(?:\/api)?\/mensaje-adjuntos\/\d+$/],
  // La foto cargada en el Hub para un producto, con la dirección que le da «Hoy en el depósito».
  ['GET', /^(?:\/api)?\/produccion\/[^/]+\/foto$/],
  // Avisar un error de su pantalla (Salud del Hub, errores.ts).
  ['POST', /^(?:\/api)?\/errores$/],
];
api.use('*', async (c, next) => {
  const ctx = c.get('ctx');
  if (esDeposito(ctx.user) && !DEPOSITO_PUEDE.some(([m, re]) => m === c.req.method && re.test(c.req.path))) {
    throw new HttpError(403, 'Esto no está en el perfil Depósito: el perfil ve solo «Hoy en el depósito».', { ajeno: true });
  }
  await next();
});

// Perfil Ventas (alcance.ts): sin Producción, Entregas, importar ni exportar; el Cronograma solo lo mira (cronogramaVentas.ts) (los remitos de sus pedidos sí los ve y los
// baja, para mandárselos al cliente; revisarlos, cargarlos y cerrar entregas es de Logística); y cualquier ruta de un registro
// (/records/<tipo>/<id>/…: la ficha, su historial, actividad, conversación, archivos, bocetos, productos, datos para
// facturar, cambios, clonar, combinar, restaurar) solo si el registro es de ella, no tiene propietario o está asociado a lo suyo.
const SIN_VENTAS: Array<[RegExp, string]> = [
  [/\/produccion(\/|$)/, 'Producción'], [/\/(remitos|entrega|choferes)(\/|$)/, 'Entregas'], [/\/(import|export)\//, 'Importar y exportar listas'],
  [/\/cronograma(\/|$)/, 'Cronograma'],
];
// El cronograma lo mira (cronogramaVentas.ts): la semana y las direcciones de sus entregas. Lo demás (la ruta del día, mover,
// marcar…) sigue cerrado.
const CRONOGRAMA_VENTAS = [/\/cronograma$/, /\/cronograma\/direcciones$/];
// Perfil Marketing (alcance.ts): sin operaciones ni pedidos (pantallas y API). De los negocios crea, edita, clona y borra los suyos o sin
// propietario (MARKETING_NEGOCIOS; cada ruta revisa de quién es); lo demás de un negocio, solo lectura. Importa contactos y empresas.
const MARKETING_NEGOCIOS = /\/records\/deal(?:\/(?:batch|\d+(?:\/(?:clone|restore))?))?$/;
const SIN_MARKETING: Array<[RegExp, string]> = [
  [/\/produccion(\/|$)/, 'Producción'], [/\/(remitos|entrega|choferes|chofer|logistica)(\/|$)/, 'Entregas'], [/\/cronograma(\/|$)/, 'Cronograma'],
  [/\/recorridos(\/|$)/, 'Recorridos'], [/\/rendimiento(\/|$)/, 'Rendimiento de los recorridos'], [/\/(pedidos|ordenes-compra|facturas|finnegans|arca)(\/|$)/, 'Pedidos'],
  [/\/dashboard\/pedidos$/, 'El Inicio de Producción'], [/\/(bocetos|usados-antes)(\/|$)/, 'Bocetos'], [/\/import\/(deal|order)$/, 'Importar negocios o pedidos'],
  // Exportar contactos queda para los administradores (requisito PER-03 de Email marketing, 03/12/2026).
  [/\/export\//, 'Exportar listas'],
];
// El filtro «lo ve quien lo puede ver» de las fichas se apoya en este middleware: identifica el id del registro por sus
// dígitos después de /records/<tipo>/ y corre el control de visibilidad. Se toma el id en cuanto aparecen los dígitos, sin
// atar el patrón al final exacto del segmento, para que el control se aplique igual ante cualquier variación de la ruta que
// conserve el mismo id. El id controlado son esos dígitos (el mismo que resuelve la ruta real).
const RUTA_REGISTRO = /\/records\/(?:contact|company|deal|order)\/(\d+)/;
// La foto cargada en el Hub para un producto (produccion.ts, servirFotoPieza): sale en sus pedidos.
const FOTO_PRODUCTO = /\/produccion\/[^/]+\/foto$/;
const REMITOS_VENTAS = [/\/records\/order\/\d+\/remitos$/, /\/remitos\/\d+\/archivo$/];
api.use('*', async (c, next) => {
  const ctx = c.get('ctx');
  if (esVentas(ctx.user)) {
    const verRemitos = c.req.method === 'GET' && [...REMITOS_VENTAS, ...CRONOGRAMA_VENTAS, FOTO_PRODUCTO].some((re) => re.test(c.req.path));
    const sin = verRemitos ? undefined : SIN_VENTAS.find(([re]) => re.test(c.req.path));
    if (sin) sinVentas(ctx, sin[1]);
  }
  if (esMarketing(ctx.user)) {
    const sin = SIN_MARKETING.find(([re]) => re.test(c.req.path));
    if (sin) throw new HttpError(403, `${sin[1]} no está en el perfil Marketing.`);
    if (c.req.method !== 'GET' && /\/records\/(deal|order)(\/|$)/.test(c.req.path) && !MARKETING_NEGOCIOS.test(c.req.path)) throw new HttpError(403, 'Eso de los negocios y los pedidos no está en el perfil Marketing.');
  }
  // Solo Logística: sin la pantalla Pedidos (alcance.ts, soloLogistica): sus vistas, exportar, importar, seleccionar todos y
  // editar en lote. La lista y la búsqueda (GET /records/order) se limitan en searchRecords.
  if (soloLogistica(ctx.user) && /^(?:\/api)?\/(?:records\/order\/(?:ids|batch)|export\/order|import\/order|views\/order)(?:\/|$)/.test(c.req.path)) {
    throw new HttpError(403, 'La pantalla Pedidos no está en el perfil Logística.');
  }
  // Solo Logística: no crea ni clona pedidos, y sin la pantalla Productos (sus dos listas). La ficha de un producto
  // (/productos/sku/…) y sus fotos siguen: las abre desde el pedido y Producción.
  if (soloLogistica(ctx.user) && c.req.method === 'POST' && /\/records\/order(?:\/\d+\/clone)?$/.test(c.req.path)) {
    throw new HttpError(403, 'Crear pedidos no está en el perfil Logística.');
  }
  if (soloLogistica(ctx.user) && c.req.method === 'GET' && /\/productos\/(?:notas|vendidos)$/.test(c.req.path)) {
    throw new HttpError(403, 'La pantalla Productos no está en el perfil Logística.');
  }
  // Perfiles Producción y Logística: no crean negocios (no los ven).
  if (esOperaciones(ctx.user) && c.req.method === 'POST' && /\/records\/deal$/.test(c.req.path)) throw new HttpError(403, `Los negocios no están en el perfil ${nombrePerfil(ctx.user)}.`);
  // Producción y Logística: en Empresas miran los proveedores e impresores; no importan empresas (17/12/2026).
  if (esOperaciones(ctx.user) && c.req.method === 'POST' && /^(?:\/api)?\/import\/company(?:\/|$)/.test(c.req.path)) throw new HttpError(403, `Importar empresas no está en el perfil ${nombrePerfil(ctx.user)}.`);
  if (restringido(ctx.user)) {
    const m = RUTA_REGISTRO.exec(c.req.path);
    if (m) await registroVisible(c, Number(m[1]));
  }
  await next();
});

// Salud del Hub (errores.ts): la pantalla avisa sus errores y un administrador los mira y marca resueltos.
api.route('/', erroresApi);
api.route('/', betaApi);   // lo que está en prueba (beta.ts)
api.route('/', presenciaApi);   // quién está usando el Hub ahora (presencia.ts)
api.route('/', chequeosApi);   // chequeos de datos (chequeos.ts)
api.route('/', saludBaseApi);   // solidez de la base (saludBase.ts)
api.route('/', inboundApi);   // LinkedIn: Inbound Tools y el permiso de cada persona (inbound.ts)
api.route('/', linkedinChatsApi);   // las conversaciones de LinkedIn en la ficha y las sugeridas (linkedinResumen.ts)
api.route('/', linkedinApi);   // la actividad de LinkedIn por comercial (linkedin.ts); después de inboundApi, que controla el perfil
api.route('/', cotizadosApi);      // productos cotizados del negocio (cotizados.ts)
api.route('/', cotizacionesApi);   // cotizaciones de formas.shop (cotizaciones.ts)
api.route('/', stpConfigApi);   // la conexión con STP: claves y mails (stp.ts)
api.route('/', eosEquiposApi);   // EOS: equipos, tablero, rocas, asuntos y to-dos (eosEquipos.ts)
api.route('/', eosReunionApi);   // EOS: la reunión y su nota (eosReunion.ts)
api.route('/', eosRepasoApi);   // EOS: la grabación de la reunión y el repaso de Claude (eosRepaso.ts)
api.route('/', eosVinculosApi);   // EOS: lo que se vincula y qué hay detrás de un número (eosVinculosApi.ts)
api.route('/', eosFijoApi);   // EOS: Responsables, la Visión y The Formas Way (eosFijo.ts)
api.route('/', eosTrimestreApi);   // EOS: el informe y el cierre de cada trimestre (eosTrimestre.ts)
api.route('/', eosMioApi);   // EOS: lo de cada uno, sus recordatorios y agendar un uno a uno (eosMio.ts)
api.route('/', bandejaApi);   // Prioridades: la bandeja de cada uno (bandeja.ts)

async function hiddenPipelines(db: D1Database, ctx: Ctx, meta = new Meta(db)) {
  const visible = await visiblePipelineIds(meta, ctx.user);
  return visible ? (await meta.pipelines()).map((p) => p.id).filter((id) => !visible.includes(id)) : [];
}

const num = (v: string | undefined) => (v == null || v === '' ? undefined : Number(v));

function parseSearch(q: Record<string, string>): SearchParams {
  const json = <T>(s?: string): T | undefined => {
    if (!s) return undefined;
    try { return JSON.parse(s) as T; } catch { throw new HttpError(400, 'Los filtros no son JSON válido.'); }
  };
  return {
    q: q.q,
    filters: json<Filter[]>(q.filters),
    groups: json<Filter[][]>(q.groups),
    associatedWith: num(q.associated_with),
    sort: q.sort,
    dir: q.dir === 'asc' ? 'asc' : 'desc',
    limit: num(q.limit),
    offset: num(q.offset),
    includeArchived: q.archived === '1',
    porProducto: q.por_producto === '1',
  };
}

// ---------- Sesión y configuración ----------

// Sin la firma del código de ingreso (perfil Depósito): no sale nunca del servidor.
api.get('/me', (c) => c.json({ ...c.get('ctx').user, codigo_hash: undefined }));
// Su propio apodo (apodo.ts), desde el menú del usuario o el conector: cada uno el suyo, cualquier perfil (también «Solo mira»:
// no toca datos del CRM). Mirando «Ver como» no se puede (api.ts rechaza todo cambio). Vacío o null: vuelve al primer nombre.
api.put('/me/apodo', async (c) => {
  const me = c.get('ctx').user;
  const b = await c.req.json<{ apodo?: unknown }>().catch(() => ({} as { apodo?: unknown }));
  const apodo = limpiarApodo(b.apodo);
  await c.env.DB.prepare('UPDATE users SET apodo = ? WHERE id = ?').bind(apodo, me.id).run();
  return c.json({ ok: true, apodo });
});

// Si el Hub le suena cuando le llega un mensaje (AvisoMensajes.ts), desde la campanita o el conector: cada uno el suyo, cualquier
// perfil que tenga la campanita. Vale en todas sus pantallas.
api.get('/me/sonido', (c) => c.json({ activo: c.get('ctx').user.sonido_mensajes !== 0 }));
api.put('/me/sonido', async (c) => {
  const b = await c.req.json<{ activo?: unknown }>().catch(() => ({} as { activo?: unknown }));
  if (typeof b.activo !== 'boolean') throw new HttpError(400, '`activo` va en true (suena) o false (no suena).');
  await c.env.DB.prepare('UPDATE users SET sonido_mensajes = ? WHERE id = ?').bind(b.activo ? 1 : 0, c.get('ctx').user.id).run();
  return c.json({ ok: true, activo: b.activo });
});

// Quién es superadmin y, si está mirando como otro, quién es en realidad (para el cartel de arriba y el menú).
const quienSoy = (env: Env, ctx: Ctx) => ({
  superadmin: esSuperadmin(env, ctx.realUser ?? ctx.user),
  ...(ctx.realUser ? { real_user: { id: ctx.realUser.id, name: ctx.realUser.name, email: ctx.realUser.email, photo_url: ctx.realUser.photo_url ?? null } } : {}),
});

// Las propiedades para la pantalla. A una comercial o un back office (no administradores: ellos editan las opciones en
// Configuración) la etapa del pedido le llega con las etapas de sus unidades y su nombre (etapasPedido.ts): en Corporate,
// sin «$ Pendiente de Anticipo» y con «Pendiente de boceto u OC», también en los filtros y los desplegables.
function propiedadesDe(props: Property[], me: User) {
  if (!ladoComercial(me)) return props;
  const unidades = unidadesDeUsuario(me, UNIDADES);
  if (!unidades.length) return props;
  return props.map((p) => (p.object_type === 'order' && p.name === 'hs_pipeline_stage' ? { ...p, options: opcionesEtapaPedido(p.options, unidades) } : p));
}

api.get('/meta', async (c) => {
  const db = c.env.DB;
  const me = c.get('ctx').user;
  // Perfil Depósito: solo quién es (su pantalla no usa propiedades, pipelines, etiquetas ni la lista de usuarios).
  if (esDeposito(me)) {
    const beta = await db.prepare("SELECT value FROM settings WHERE key = 'beta'").first<string>('value');
    return c.json({ ...quienSoy(c.env, c.get('ctx')), presencia: await presenciaPara(c.env, c.get('ctx')), me: { ...me, codigo_hash: undefined, deal_pipelines: [] }, properties: [], pipelines: [], users: [{ id: me.id, name: me.name, photo_url: me.photo_url ?? null, active: 1 }],
      teams: [], tags: [], key_props: {}, orden_vistas: {}, vistas_defecto: {}, menu: {}, beta: enBeta(beta), crea_pedidos: false });
  }
  const [users, mine, ajustes, ordenVistas, defectos] = await db.batch([
    // Los eliminados también vienen (para el nombre en el historial y en sus actividades viejas); la pantalla no los ofrece.
    db.prepare('SELECT id, email, name, apodo, role, profile, perfiles, team_id, extra_teams, pipelines, active, photo_url, deleted_at, superadmin, direccion, agente_facturacion FROM users ORDER BY active DESC, name'),
    // Pipelines donde el usuario tiene negocios, de más a menos: si no tiene equipo, Negocios arranca en el primero.
    db.prepare(`SELECT pipeline_id FROM records WHERE object_type = 'deal' AND owner_id = ? AND archived = 0
      GROUP BY pipeline_id ORDER BY COUNT(*) DESC, pipeline_id DESC`).bind(me.id),
    db.prepare(`SELECT (SELECT version FROM catalogo_inicio WHERE id = 1) AS version,
      (SELECT value FROM settings WHERE key = 'key_props') AS claves,
      (SELECT value FROM settings WHERE key = 'pedidos_a_mano') AS pedidos,
      (SELECT value FROM settings WHERE key = 'beta') AS beta,
      ${EN_CUANTOS_SQL} AS eos,
      (SELECT json_extract(value, '$.v') FROM settings WHERE key = 'eos_logo') AS eos_logo,
      (SELECT config FROM menu_usuario WHERE user_id = ?1) AS menu`).bind(me.id, (c.get('ctx').realUser ?? me).id),
    db.prepare('SELECT object_type, ids FROM view_order WHERE user_id = ?').bind(me.id),
    db.prepare('SELECT object_type, tab, config FROM view_defaults WHERE user_id = ?').bind(me.id),
  ]);
  const prefs = ajustes.results[0] as { version: string | null; claves: string | null; pedidos: string | null; beta: string | null; menu: string | null; eos: number; eos_logo: number | null };
  const { catalogo, reutilizado } = await catalogoInicio(db, prefs.version);
  c.header('Server-Timing', reutilizado ? 'catalogo;desc="hit"' : 'catalogo;desc="miss"');
  const pipelines = catalogo.pipelines.filter((p) => canSee(me, p));
  return c.json({
    ...quienSoy(c.env, c.get('ctx')),
    me: { ...me, deal_pipelines: (mine.results as Array<{ pipeline_id: string }>).map((r) => r.pipeline_id).filter((id) => pipelines.some((p) => p.id === id)) },
    properties: propiedadesDe(catalogo.properties, me),
    pipelines,
    users: users.results,
    teams: catalogo.teams,
    tags: catalogo.tags,
    // «Acerca de» de contactos, empresas y pedidos, elegido en la ficha (los negocios lo tienen por pipeline).
    key_props: JSON.parse(prefs.claves ?? '{}'),
    // Orden de las pestañas de cada lista (Todos, Míos y las vistas): la primera es la que se abre al entrar.
    orden_vistas: Object.fromEntries((ordenVistas.results as Array<{ object_type: string; ids: string }>).map((r) => [r.object_type, JSON.parse(r.ids)])),
    // Cómo guardó cada uno sus pestañas «Todos» y «Míos» de cada lista ({ order: { all: {...}, mine: {...} } }).
    vistas_defecto: defectosPorTipo(defectos.results as FilaDefecto[]),
    // El menú lateral a gusto de cada uno (menu.ts): orden y secciones ocultas por grupo. Sin nada, como viene.
    menu: prefMenuDe(prefs.menu),
    // EOS (eosEquipos.ts): si participa de algún equipo lo ve en el menú; quien dirige la empresa arma los equipos.
    eos: eosEnMenu(c.env, c.get('ctx'), prefs.eos, prefs.eos_logo),
    // Lo que lleva la etiqueta «Beta» (betaLista.ts).
    beta: enBeta(prefs.beta),
    // El pase para mostrarse conectado y ver quién está (presencia.ts), sin volver a leer la base.
    presencia: await presenciaPara(c.env, c.get('ctx')),
    // Los pedidos vienen de Finnegans (pedidosAMano.ts): sin la llave nadie ve «Crear pedido».
    crea_pedidos: permiteCrearPedidos(modoPedidos(prefs.pedidos), c.get('ctx')),
    menu_solo_iconos: soloIconosDe(prefs.menu),
    // Empresas: ve todas y de quién es cada una, y las que no son de su perfil, en resumen (alcance.ts).
    listado_empresas: veListadoEmpresas(me),
    // Los Hubs de las otras empresas del grupo, para pasar de uno a otro.
    otros_hubs: otrosHubs(c.env, me),
  });
});

// ---------- Menú lateral a gusto de cada uno (menu.ts) ----------

// El menú como lo ve quien pide: los grupos y las secciones que su perfil permite, en su orden y con las que ocultó.
api.get('/menu', async (c) => {
  const me = c.get('ctx').user;
  return c.json({ grupos: menuDe(me, await leerPrefMenu(c.env.DB, me.id)), solo_iconos: await leerSoloIconos(c.env.DB, me.id) });
});
// Achica la barra a solo los íconos, o vuelve a mostrar los nombres: {solo_iconos: true}. No toca el orden ni lo oculto.
api.put('/menu', async (c) => {
  const b = await c.req.json<{ solo_iconos?: unknown } | null>().catch(() => null);
  await guardarSoloIconos(c.env.DB, c.get('ctx').user.id, b?.solo_iconos);
  return c.json({ ok: true, solo_iconos: b?.solo_iconos });
});
// Guarda el orden y lo oculto de un grupo: {orden: ['orders', 'deals', …], ocultos: ['companies']}. Solo secciones de ese
// grupo que el perfil deja ver; esconder no cambia permisos. Es de cada uno (también para «Solo mira»: no toca datos).
api.put('/menu/:grupo', async (c) => {
  const me = c.get('ctx').user;
  const g = grupoDe(c.req.param('grupo'));
  const pref = validarPrefGrupo(g, me, await c.req.json<{ orden?: unknown; ocultos?: unknown }>().catch(() => ({})));
  const todo = await leerPrefMenu(c.env.DB, me.id);
  todo[g.clave] = pref;
  await guardarPrefMenu(c.env.DB, me.id, todo);
  return c.json({ ok: true, menu: todo });
});
// «Volver a como viene»: de un grupo, o de todo el menú sin grupo.
api.delete('/menu/:grupo?', async (c) => {
  const me = c.get('ctx').user;
  const clave = c.req.param('grupo');
  const todo = clave ? await leerPrefMenu(c.env.DB, me.id) : {};
  if (clave) delete todo[grupoDe(clave).clave];
  await guardarPrefMenu(c.env.DB, me.id, todo);
  return c.json({ ok: true, menu: todo });
});

// ---------- Logo de las empresas y foto de los contactos ----------

// Trae una imagen de afuera una sola vez y la guarda en la caché de Cloudflare (una semana; un día si no hay).
// Si no hay imagen responde 404 y la pantalla muestra las iniciales.
async function cachedImage(c: { executionCtx: { waitUntil(p: Promise<unknown>): void } }, key: string, url: string) {
  const cache = (caches as unknown as { default: Cache }).default;
  const req = new Request(`https://imagenes.formas-crm/${key}`);
  let res = await cache.match(req);
  if (!res) {
    const r = await fetch(url).catch(() => null);
    const ok = !!r && r.status === 200 && (r.headers.get('content-type') ?? '').startsWith('image/');
    res = new Response(ok ? await r!.arrayBuffer() : null, {
      status: ok ? 200 : 404,
      headers: { 'content-type': ok ? r!.headers.get('content-type')! : 'text/plain', 'cache-control': `public, max-age=${ok ? 604800 : 86400}` },
    });
    c.executionCtx.waitUntil(cache.put(req, res.clone()));
  }
  return new Response(res.body, { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? 'image/png', 'cache-control': `private, max-age=${res.status === 200 ? 604800 : 86400}` } });
}

// Logo de la empresa: el favicon de su dominio (como HubSpot), de Google.
api.get('/favicon/:domain', async (c) => {
  const domain = c.req.param('domain').toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || domain.length > 253) return c.body(null, 404);
  return cachedImage(c, `favicon/${domain}`, `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`);
});

// Foto del contacto: la de Gravatar asociada a su mail (la misma fuente que usa HubSpot). Sale solo el hash del mail.
api.get('/avatar/:email', async (c) => {
  const email = c.req.param('email').trim().toLowerCase();
  if (!/^[^@\s]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email) || email.length > 254) return c.body(null, 404);
  const hash = await sha256(email);
  return cachedImage(c, `avatar/${hash}`, `https://gravatar.com/avatar/${hash}?d=404&s=96`);
});

// ---------- Registros ----------

api.get('/records/:type', async (c) => {
  const type = assertType(c.req.param('type'));
  const meta = new Meta(c.env.DB);
  const found = await searchRecords(c.env.DB, c.get('ctx'), type, { ...parseSearch(c.req.query()), listado: c.req.query('listado') === '1' }, meta);
  // Etiquetas de color de cada registro (si el objeto tiene). Las empresas en resumen, sin etiquetas: salen de sus otros datos.
  const tagMap = await tagsFor(c.env.DB, c.get('ctx'), type, found.results.filter((r) => !r.ajeno).map((r) => r.id), meta);
  let res = { ...found, results: found.results.map((r) => (tagMap.size ? { ...r, tags: tagMap.get(r.id) ?? [] } : r)) };
  // Unidad de negocio de los contactos: la de su empresa principal (la de las empresas se calcula con sus propios datos).
  if (type === 'contact' && res.results.length) {
    const unidades = await unidadesDeContactos(c.env.DB, res.results);
    res = { ...res, results: res.results.map((r) => ({ ...r, unidad: unidades.get(r.id) })) };
  }
  // Columna "Empresa asociada" de las listas: la principal de cada registro, en una sola consulta.
  if (c.req.query('with') === 'company' && res.results.length) {
    const { results } = await c.env.DB.prepare(
      `SELECT a.from_id, r.id, r.name FROM associations a JOIN records r ON r.id = a.to_id AND r.archived = 0
       WHERE a.from_id IN (SELECT value FROM json_each(?)) AND a.to_type = 'company' ORDER BY a.is_primary DESC, a.created_at`,
    ).bind(JSON.stringify(res.results.map((r) => r.id))).all<{ from_id: number; id: number; name: string }>();
    const byRec = new Map<number, { id: number; name: string }>();
    for (const r of results) if (!byRec.has(r.from_id)) byRec.set(r.from_id, { id: r.id, name: r.name });
    return c.json({ ...res, results: res.results.map((r) => ({ ...r, company: byRec.get(r.id) ?? null })) });
  }
  return c.json(res);
});

api.post('/records/:type/search', async (c) => {
  const type = assertType(c.req.param('type'));
  return c.json(await searchRecords(c.env.DB, c.get('ctx'), type, await c.req.json<SearchParams>()));
});

// El monto de un negocio escrito como texto (el conector de Claude o un script: «430.510», «1.731.021,50») se lee como en
// la Argentina, igual que el campo de la pantalla (web/src/numeros.ts): antes Number("430.510") lo dejaba en 430,51 (aviso
// del 21/12/2026). Los números (430510) pasan igual. Lo que no se entiende rebota en lugar de guardarse mal.
function montoDeTexto(type: ObjectType, props: Record<string, unknown> | undefined) {
  if (type !== 'deal' || !props || typeof props.amount !== 'string') return;
  const n = leerNumero(props.amount);
  if (n != null && Number.isNaN(n)) throw new HttpError(400, `No se entiende el monto «${props.amount}»: mandalo como número (430510) o con punto de miles y coma decimal (430.510,50).`);
  props.amount = n;
}

api.post('/records/:type', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const type = assertType(c.req.param('type'));
  const body = await c.req.json<{ props: Record<string, unknown>; associations?: number[] }>();
  montoDeTexto(type, body.props);
  const assoc = [...new Set((body.associations ?? []).map(Number))];
  // Se revisa todo antes de crear: si una asociación no se puede hacer, no queda creado un registro suelto.
  const bad = assoc.find((id) => !Number.isInteger(id));
  if (bad !== undefined) throw new HttpError(400, `No existe el registro ${body.associations?.[assoc.indexOf(bad)] ?? bad} para asociar.`);
  const { results: otros } = assoc.length
    ? await c.env.DB.prepare('SELECT id, object_type, name FROM records WHERE id IN (SELECT value FROM json_each(?)) AND archived = 0')
      .bind(JSON.stringify(assoc)).all<{ id: number; object_type: ObjectType; name: string }>()
    : { results: [] as Array<{ id: number; object_type: ObjectType; name: string }> };
  const falta = assoc.find((id) => !otros.some((o) => o.id === id));
  if (falta !== undefined) throw new HttpError(400, `No existe el registro ${falta} para asociar.`);
  for (const o of otros) {
    const rec = await registroVisible(c, o.id);
    // Marketing: sumarle algo a un negocio es cambiarlo (igual que en /associations).
    if (rec.object_type === 'deal') await marketingPuedeCambiar(c.env.DB, ctx.user, rec);
  }
  if (type !== 'company' && otros.some((o) => o.object_type === type)) throw new HttpError(400, `No se asocian dos registros de tipo ${type}.`);
  // Un pedido va en un solo negocio (associations.ts).
  if (type === 'order' && otros.filter((o) => o.object_type === 'deal').length > 1) {
    throw new HttpError(400, 'Un pedido va en un solo negocio: elegí uno.');
  }
  if (type === 'deal') {
    for (const o of otros.filter((x) => x.object_type === 'order')) {
      const en = await c.env.DB.prepare(`SELECT d.name FROM associations a JOIN records d ON d.id = a.to_id AND d.archived = 0
        WHERE a.from_id = ? AND a.to_type = 'deal' LIMIT 1`).bind(o.id).first<{ name: string }>();
      if (en) throw new HttpError(409, `El pedido «${o.name}» ya está en el negocio «${en.name}». Un pedido va en un solo negocio: quitalo de ese para sumarlo a este.`);
    }
  }
  if (type === 'deal') {
    // Como HubSpot: el negocio se asocia también a la empresa principal de sus contactos.
    const companies = await companiesFor(c.env.DB, assoc);
    const meta = new Meta(c.env.DB);
    const pipeline = (await meta.pipelines()).find((p) => p.id === (body.props?.pipeline ?? 'default') || p.label === body.props?.pipeline);
    requireCompany(ctx, pipeline, companies.length);
    for (const co of companies) if (!assoc.includes(co)) assoc.push(co);
  }
  // Perfil comercial: a su nombre o, si es back office, al de quienes atiende (gerenta: al de su equipo). Sin elegir, queda suyo.
  if (ladoComercial(ctx.user)) for (const owner of propietariosPedidos(body.props)) if (!(await esDeSuEquipo(c.env.DB, ctx.user, owner))) throw new HttpError(403, mensajeAsignar(ctx.user));
  await marketingPuedeCambiar(c.env.DB, ctx.user, { object_type: type, name: '', owner_id: null }, body.props);
  const row = await createRecord(c.env.DB, ctx, type, body.props ?? {});
  for (const id of assoc) await associate(c.env.DB, ctx, row.id, id);
  if (type === 'contact') {
    const hasCompany = await c.env.DB.prepare("SELECT 1 FROM associations WHERE from_id = ? AND to_type = 'company'").bind(row.id).first();
    if (!hasCompany) await autoAssociateCompany(c.env.DB, ctx, row);
  }
  // Un negocio creado con pedidos (o un pedido creado en un negocio) toma el monto de sus pedidos (montos.ts).
  const pedidos = type === 'deal' ? otros.some((o) => o.object_type === 'order') : type === 'order' && otros.some((o) => o.object_type === 'deal');
  if (pedidos) await montosDesdePedidos(c.env.DB, [row.id], ctx);
  // Un negocio creado ya con su N° de PDV: se asocia con su pedido (vinculos.ts). Si el número es de otro negocio, queda sin asociar.
  if (type === 'deal' && body.props?.pdv_finnegans) await vincularNegocio(c.env.DB, ctx, row.id).catch(() => undefined);
  return c.json(rowToRecord(await getRow(c.env.DB, row.id)), 201);
});

// Empresas: el resumen de una que no es del perfil de quien mira y de quién es, y «¿de quién es esta empresa?» (empresasListado.ts).
api.get('/empresas/de-quien', async (c) => c.json(await empresaDeQuien(c.env.DB, c.get('ctx'), c.req.query('q') ?? '', num(c.req.query('limit')))));
api.get('/empresas/:id/resumen', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) throw new HttpError(404, 'No existe la empresa.');
  return c.json(await resumenEmpresa(c.env.DB, c.get('ctx'), id));
});

// Los ids de todo lo que coincide con un filtro, para «Seleccionar los N» (hasta 10.000). De las empresas, solo las que ve
// enteras: las que están en resumen no se seleccionan.
api.get('/records/:type/ids', async (c) => {
  const type = assertType(c.req.param('type'));
  const meta = new Meta(c.env.DB);
  const p = parseSearch(c.req.query());
  const { whereSql, binds } = await buildWhere(meta, c.get('ctx'), type, p);
  const { results } = await c.env.DB.prepare(`SELECT r.id FROM records r WHERE ${whereSql} ORDER BY r.id LIMIT 10001`).bind(...binds).all<{ id: number }>();
  if (results.length > 10000) throw new HttpError(400, 'Son más de 10.000 registros: filtrá un poco más para hacerlo de una vez.');
  return c.json({ ids: results.map((r) => r.id) });
});

api.get('/records/:type/:id', async (c) => {
  const type = assertType(c.req.param('type'));
  const row = await registroVisible(c, Number(c.req.param('id')), type);
  const meta = c.get('fichaVisible')?.meta;
  // Rastro de quién abre la ficha (lecturaFichas.ts): llega acá solo si la visibilidad ya dio OK. Va a Analytics Engine,
  // no a la base, y sin datos personales.
  anotarLectura(c.env, type, row.id, c.get('ctx').user.id, nombrePerfil(c.get('ctx').user),
    origenDePedido(c.req.path, c.req.header('authorization')) as OrigenLectura);
  if (row.archived) {
    const merged = await c.env.DB.prepare('SELECT merged_into FROM records WHERE id = ?').bind(row.id).first<{ merged_into: number | null }>();
    if (merged?.merged_into) return c.json({ redirect: merged.merged_into, record: rowToRecord(row) });
  }
  const tags = (await tagsFor(c.env.DB, c.get('ctx'), type, [row.id], meta)).get(row.id) ?? [];
  // Pedidos: quién lo tiene en producción y cuántos artículos están listos, para la cabecera de la ficha y de la vista
  // previa (lo mismo que la tarjeta del tablero de pedidos). También para Ventas, para saber a quién preguntar (pedido
  // de Rodrigo del 17/11/2026).
  const prod = type === 'order' ? await produccionDePedido(c.env.DB, row.id) : null;
  const produccion = prod && (prod.total || prod.asignados.length) ? { asignados: prod.asignados, listos: prod.listos, total: prod.total } : null;
  // Lo eliminaron en Finnegans, o es el que cargaron en lugar de uno eliminado (eliminadosFin.ts).
  const eliminado = type === 'order' ? await eliminadoDe(c.env.DB, c.get('ctx'), row.id) : null;
  // Perfil Ventas: lo ve pero no lo puede cambiar (es de otra persona: lo ve por Qué ve o porque está asociado a lo suyo).
  // La ficha lo avisa arriba, en lugar de rebotar recién al guardar.
  const user = c.get('ctx').user;
  // Marketing: lo de otra persona.
  const soloVer = ((esVentas(user) && !(await esSuyo(c.env.DB, user, row)))
    || (esMarketing(user) && row.owner_id != null && Number(row.owner_id) !== user.id))
    ? { de: (await c.env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(row.owner_id).first<{ name: string }>())?.name ?? null } : null;
  return c.json({ record: { ...rowToRecord(row), tags }, associations: await associationsOf(c.env.DB, row.id, await hiddenPipelines(c.env.DB, c.get('ctx'), meta), c.get('ctx').user),
    ...(produccion ? { produccion } : {}), ...(eliminado ? { eliminado } : {}), ...(soloVer ? { solo_ver: soloVer } : {}),
    ...(sinHistorial(user, row) ? { sin_historial: true } : {}) });
});

// Anular pedidos desde la pantalla (pedido de Rodrigo del 20/11/2026): antes de hacerlo se pide confirmación, con lo que
// se anula también en ClickUp (records.ts lo deja en la cola; clickup.ts, anularEnClickup). La pantalla muestra el
// mensaje y, si la persona acepta, repite el pedido con «x-confirmar: anular» (http en web/src/lib.tsx).
async function confirmarAnulacion(c: { env: Env; req: { header: (k: string) => string | undefined }; get: (k: 'ctx') => Ctx }, ids: number[], props: Record<string, unknown> | undefined) {
  // Solo administración anula a mano (records.ts, checkOrderStage): a los demás les llega el «no» de siempre, sin preguntar antes.
  const ctx = c.get('ctx');
  if (ctx.source !== 'crm' || ctx.user.role !== 'admin' || props?.hs_pipeline_stage !== ORDER_ANULADO || c.req.header('x-confirmar') === 'anular' || !ids.length) return;
  const db = c.env.DB;
  const pedidos = (await db.prepare(`SELECT id, name, json_extract(props, '$.pedido_finnegans') AS fin, json_extract(props, '$.url_clickup') AS cu FROM records
    WHERE +object_type = 'order' AND id IN (SELECT value FROM json_each(?)) AND COALESCE(json_extract(props, '$.hs_pipeline_stage'), '') != ?`)
    .bind(JSON.stringify(ids), ORDER_ANULADO).all<{ id: number; name: string; fin: string | null; cu: string | null }>()).results;
  if (!pedidos.length) return;
  const arts = (await db.prepare(`SELECT estado, COUNT(*) AS n FROM produccion WHERE es_pdv = 0 AND record_id IN (SELECT value FROM json_each(?)) GROUP BY estado`)
    .bind(JSON.stringify(pedidos.map((p) => p.id))).all<{ estado: string; n: number }>()).results;
  const suma = (estados: string[], dentro: boolean) => arts.filter((a) => estados.includes(a.estado) === dentro).reduce((t, a) => t + a.n, 0);
  const entregados = suma(['entregados', 'parcial entregado'], true);
  const anula = suma(['entregados', 'parcial entregado', 'anulado', 'anulada', 'cancelado'], false);
  const uno = pedidos.length === 1;
  const partes = [
    uno ? `¿Anular el pedido «${pedidos[0].name}»?` : `¿Anular ${pedidos.length} pedidos?`,
    // Sin réplica a ClickUp, lo anula el Hub en Producción (produccionhub.ts).
    (await replicaClickup(db) ? pedidos.some((p) => p.cu) : arts.length > 0)
      ? `En ${await replicaClickup(db) ? 'ClickUp' : 'Producción'} también se ${uno ? 'anula el PDV' : 'anulan sus PDV'}${anula ? ` y ${anula === 1 ? 'su artículo' : `${anula} artículos`}` : ''}.` : '',
    entregados === 1 ? 'El artículo ya entregado queda como está.' : entregados > 1 ? `Los ${entregados} artículos ya entregados quedan como están.` : '',
    pedidos.some((p) => p.fin) ? 'En Finnegans hay que anularlo a mano.' : '',
    pedidos.some((p) => p.cu) ? 'Si te equivocás, volverlo a otra etapa deja ClickUp como estaba.' : '',
  ];
  throw new HttpError(409, partes.filter(Boolean).join(' '), { confirmar: 'anular' });
}

api.patch('/records/:type/:id', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const type = assertType(c.req.param('type'));
  const body = await c.req.json<{ props: Record<string, unknown> }>();
  montoDeTexto(type, body.props);
  if (type === 'deal') await assertDealVisible(new Meta(c.env.DB), ctx.user, (await getRow(c.env.DB, Number(c.req.param('id')), type)).pipeline_id);
  await soloLoSuyoVentas(c, await registroVisible(c, Number(c.req.param('id'))), body.props);
  if (type === 'order') await confirmarAnulacion(c, [Number(c.req.param('id'))], body.props);
  // Quien cambia a mano el monto de un negocio con pedidos lo deja «Monto a mano»: los pedidos ya no lo pisan (montos.ts).
  if (type === 'deal' && body.props && 'amount' in body.props && !('monto_a_mano' in body.props) && await tienePedidos(c.env.DB, Number(c.req.param('id')))) {
    body.props.monto_a_mano = true;
  }
  // El N° de PDV de un negocio (vinculos.ts): se guarda solo el número; si ese PDV ya es de otro negocio, rebota antes de
  // cambiar nada.
  const conPdv = type === 'deal' && body.props && 'pdv_finnegans' in body.props;
  if (conPdv) {
    const n = numeroPdv(body.props.pdv_finnegans);
    body.props.pdv_finnegans = n ? String(n) : null;
    await vincularNegocio(c.env.DB, ctx, Number(c.req.param('id')), { valor: n, soloRevisar: true });
  }
  let row = await updateRecord(c.env.DB, ctx, type, Number(c.req.param('id')), body.props ?? {});
  // Con el número, el pedido queda asociado al negocio (si ya está en el CRM; si no, cuando llegue) y el monto pasa a ser el suyo.
  if (conPdv && (await vincularNegocio(c.env.DB, ctx, row.id)).estado === 'asociado') row = await getRow(c.env.DB, row.id, type);
  // El total o el estado (anulado) de un pedido cambian el monto de su negocio (montos.ts); desmarcar «Monto a mano»
  // vuelve el negocio al total de sus pedidos.
  if (type === 'order' && ('hs_total_price' in (body.props ?? {}) || 'hs_pipeline_stage' in (body.props ?? {}))) await montosDesdePedidos(c.env.DB, [row.id], ctx);
  if (type === 'deal' && 'monto_a_mano' in (body.props ?? {}) && (await montosDesdePedidos(c.env.DB, [row.id], ctx)).actualizados) row = await getRow(c.env.DB, row.id, type);
  // Si el pedido pasó a «Listo para producción», el cambio en ClickUp sale enseguida (sin demorar la respuesta).
  if (type === 'order' && 'hs_pipeline_stage' in (body.props ?? {})) c.executionCtx.waitUntil(procesarSalidaClickup(c.env).catch(() => undefined));
  // Y a Producción le llega el aviso del pedido nuevo (produccionAvisos.ts), si ya tiene su PDV (si no, en la corrida de cada 10 minutos).
  if (type === 'order' && body.props?.hs_pipeline_stage === ORDER_READY) c.executionCtx.waitUntil(avisarPedidosNuevos(c.env, { recordId: row.id }).catch((e) => console.error('aviso de pedido nuevo', (e as Error).message)));
  // Y su PDV queda asignado a la responsable de Producción de su unidad (produccionAsignar.ts), una sola vez.
  if (type === 'order' && body.props?.hs_pipeline_stage === ORDER_READY) c.executionCtx.waitUntil(asignarAlListo(c.env, { recordId: row.id }).catch((e) => console.error('asignar al pasar a listo', (e as Error).message)));
  return c.json(rowToRecord(row));
});

// Borrar (archivar): admin y manager, cualquier registro; el resto, los negocios y pedidos que creó y que todavía no tienen
// factura, PDV en Producción ni datos de Finnegans (borrarPropios.ts). El GET dice si se puede y por qué no, para la ficha.
api.get('/records/:type/:id/puede-borrar', async (c) => {
  const ctx = c.get('ctx');
  assertType(c.req.param('type'));
  const id = Number(c.req.param('id'));
  await registroVisible(c, id);
  const motivo = await motivoNoBorra(c.env.DB, ctx, id);
  return c.json({ puede: !motivo, motivo });
});

api.delete('/records/:type/:id', async (c) => {
  const ctx = c.get('ctx');
  assertType(c.req.param('type'));
  const id = Number(c.req.param('id'));
  await registroVisible(c, id);
  await asegurarPuedeBorrar(c.env.DB, ctx, id);
  await archiveRecords(c.env.DB, ctx, [id]);
  return c.json({ ok: true });
});

// Restaurar: admin y manager, o quien lo creó (para deshacer un borrado propio).
api.post('/records/:type/:id/restore', async (c) => {
  const ctx = c.get('ctx');
  const id = Number(c.req.param('id'));
  if (!esAdminBorra(ctx)) {
    canWrite(ctx);
    const r = await getRow(c.env.DB, id);
    if (r.created_by !== ctx.user.id || !['deal', 'order'].includes(r.object_type)) throw new HttpError(403, 'Lo restaura quien lo creó o un administrador.');
    await marketingPuedeCambiar(c.env.DB, ctx.user, r);
  }
  await restoreRecord(c.env.DB, ctx, id);
  return c.json({ ok: true });
});

// Acciones masivas: editar, asignar, crear tareas o borrar. De a 200 por pedido (la pantalla manda de a tandas);
// cada registro se procesa por separado y se informa cuáles no se pudieron y por qué, sin dejar la tanda por la mitad.
api.post('/records/:type/batch', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const type = assertType(c.req.param('type'));
  const body = await c.req.json<{ ids: number[]; props?: Record<string, unknown>; archive?: boolean; task?: { subject: string; due_at?: string; task_type?: string; priority?: string; body?: string; owner?: 'record' | 'me' } }>();
  const ids = [...new Set((body.ids ?? []).map(Number).filter(Number.isInteger))];
  montoDeTexto(type, body.props);
  if (ids.length > 200) throw new HttpError(400, 'Mandá hasta 200 registros por vez.');
  if (body.archive) {
    // Admin y manager borran todo; el resto, lo suyo (borrarPropios.ts): lo que no puede se informa con el motivo.
    const ok: number[] = [];
    const failed: Array<{ id: number; name?: string; error: string }> = [];
    for (const id of ids) {
      const row = await registroVisible(c, id);
      const motivo = await motivoNoBorra(c.env.DB, ctx, id);
      if (motivo) failed.push({ id, name: row.name, error: motivo }); else ok.push(id);
    }
    return c.json({ archived: await archiveRecords(c.env.DB, ctx, ok), failed });
  }
  if (type === 'order' && !body.task) await confirmarAnulacion(c, ids, body.props);
  const failed: Array<{ id: number; name?: string; error: string; missing?: string[] }> = [];
  let updated = 0;
  let tasks = 0;
  for (const id of ids) {
    try {
      if (body.task) {
        const row = await getRow(c.env.DB, id, type);
        await registroVisible(c, id);
        await createActivity(c.env.DB, ctx, {
          type: 'task', subject: body.task.subject.replace('{nombre}', row.name), body: body.task.body ?? '', due_at: body.task.due_at, task_type: body.task.task_type ?? 'todo',
          priority: (body.task.priority as ActivityInput['priority']) ?? 'none', owner_id: body.task.owner === 'me' ? ctx.user.id : row.owner_id ?? ctx.user.id, links: [id],
        });
        tasks++;
      } else {
        const rec = await registroVisible(c, id);
        if (rec.object_type !== type) throw new HttpError(404, `No existe el registro ${id} (${type}).`);
        await soloLoSuyoVentas(c, rec, body.props);
        await updateRecord(c.env.DB, ctx, type, id, body.props ?? {});
        updated++;
      }
    } catch (e) {
      const err = e as Error & { missing?: string[] };
      const name = (await c.env.DB.prepare('SELECT name FROM records WHERE id = ?').bind(id).first<{ name: string }>())?.name;
      failed.push({ id, name, error: err.message, ...(err.missing ? { missing: err.missing } : {}) });
    }
  }
  if (type === 'order' && body.props && 'hs_pipeline_stage' in body.props) c.executionCtx.waitUntil(procesarSalidaClickup(c.env).catch(() => undefined));
  return c.json({ updated, tasks, failed });
});

// Clonar un negocio (como «Clonar» de HubSpot), por ejemplo para repetir un pedido: mismos datos y asociaciones,
// en la primera etapa abierta del pipeline, sin fecha ni motivos de cierre.
api.post('/records/:type/:id/clone', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const type = assertType(c.req.param('type'));
  const fila = await getRow(c.env.DB, Number(c.req.param('id')), type);
  const src = rowToRecord(fila);
  const meta = new Meta(c.env.DB);
  if (type === 'deal') await assertDealVisible(meta, ctx.user, String(src.props.pipeline));
  // Marketing: la copia de un negocio queda del mismo propietario, así que clona los suyos o sin propietario.
  if (type === 'deal') await marketingPuedeCambiar(c.env.DB, ctx.user, fila);
  const defs = await meta.properties(type);
  const skip = new Set(['closedate', 'closed_lost_reason', 'closed_won_reason', 'motivo_de_cierre_perdido', 'hs_object_id', 'email', 'domain']);
  const props: Record<string, unknown> = {};
  for (const d of defs) if (!d.read_only && !skip.has(d.name) && src.props[d.name] != null && src.props[d.name] !== '') props[d.name] = src.props[d.name];
  const nameProp = type === 'deal' ? 'dealname' : type === 'order' ? 'hs_order_name' : 'name';
  if (type !== 'contact') props[nameProp] = `${src.name} (copia)`;
  if (type === 'deal') {
    const pipe = (await meta.pipelines()).find((p) => p.id === src.props.pipeline);
    const open = pipe?.stages.find((s) => !s.is_closed);
    if (open) props.dealstage = open.id;
  }
  // Sin las obligatorias de Configuración: una copia de un registro viejo (sin «Canal de contacto», por ejemplo) se tiene que poder hacer.
  const row = await createRecord(c.env.DB, ctx, type, props, { strict: false });
  const { results } = await c.env.DB.prepare("SELECT to_id, is_primary FROM associations WHERE from_id = ? AND to_type IN ('contact', 'company')").bind(src.id).all<{ to_id: number; is_primary: number }>();
  for (const a of results) await associate(c.env.DB, ctx, row.id, a.to_id, { primary: !!a.is_primary });
  return c.json(rowToRecord(await getRow(c.env.DB, row.id)), 201);
});

api.post('/records/:type/:id/merge', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const type = assertType(c.req.param('type'));
  const { other_id } = await c.req.json<{ other_id: number }>();
  await registroVisible(c, Number(other_id));
  const row = await mergeRecords(c.env.DB, ctx, type, Number(c.req.param('id')), Number(other_id));
  return c.json(rowToRecord(row));
});

api.get('/records/:type/:id/history', async (c) => {
  const id = Number(c.req.param('id'));
  await assertHistorial(c.env.DB, c.get('ctx').user, await registroVisible(c, id));
  const prop = c.req.query('prop');
  const { results } = await c.env.DB.prepare(
    `SELECT c.*, COALESCE(c.actor, u.name) AS user_name FROM changes c LEFT JOIN users u ON u.id = c.user_id WHERE c.record_id = ? ${prop ? 'AND c.prop = ?' : ''}
     ORDER BY c.changed_at DESC LIMIT 300`,
  ).bind(...(prop ? [id, prop] : [id])).all();
  return c.json(results);
});

// «Propietarios anteriores» de un contacto o empresa (propietarios.ts): quién lo tuvo, cuánto tiempo y hasta cuándo, más los
// que lo tuvieron menos de un mes. Lo ve quien ve el registro (el middleware de arriba, RUTA_REGISTRO).
api.get('/records/:type/:id/propietarios-anteriores', async (c) => {
  const type = assertType(c.req.param('type'));
  if (type !== 'contact' && type !== 'company') throw new HttpError(400, 'Los propietarios anteriores son de contactos y empresas.');
  const row = await registroVisible(c, Number(c.req.param('id')), type);
  return c.json(await detallePropietarios(c.env.DB, row.id));
});

api.get('/records/:type/:id/timeline', async (c) => {
  const q = c.req.query();
  const id = Number(c.req.param('id'));
  const ficha = fichaLeida(c, id);
  return c.json(await timeline(c.env.DB, ficha?.row ?? id, {
    hiddenPipelines: await hiddenPipelines(c.env.DB, c.get('ctx'), ficha?.meta),
    types: q.types ? q.types.split(',') : undefined,
    rollup: q.rollup !== '0',
    limit: num(q.limit),
    before: q.before,
    q: q.q,
    owner: num(q.owner),
    user: c.get('ctx').user,
  }));
});

// ---------- Conversación del pedido o negocio (conversacion.ts): chat con @menciones y la actividad entremezclada ----------

api.get('/records/:type/:id/conversacion', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  await assertHistorial(c.env.DB, c.get('ctx').user, rec);
  const conv = await conversacion(c.env.DB, c.get('ctx'), rec.id, { desde: c.req.query('desde'), limite: num(c.req.query('limite')) });
  // Si puede marcar un archivo como la orden de compra del cliente: solo al abrirla, no en cada lectura de lo nuevo.
  if (rec.object_type !== 'order' || c.req.query('desde')) return c.json(conv);
  return c.json({ ...conv, oc_cliente: { ...conv.oc_cliente, puede: await dejaCargarOc(c, rec) } });
});
api.post('/records/:type/:id/conversacion', async (c) => {
  canWrite(c.get('ctx'));
  const rec = await registroVisible(c, Number(c.req.param('id')));
  await assertHistorial(c.env.DB, c.get('ctx').user, rec);
  const b = await c.req.json<{ body?: string; responde_a?: number | null; adjuntos?: number[]; interno?: boolean }>();
  return c.json(await escribir(c.env.DB, c.get('ctx'), rec.id, { body: b.body, responde_a: b.responde_a, adjuntos: b.adjuntos, interno: b.interno }), 201);
});
// Imágenes y archivos del próximo mensaje: se suben al elegirlos (formulario con «archivo» y, en las imágenes, «ancho» y
// «alto») y van con el mensaje. «imagenes» es el nombre de antes (la pantalla vieja que quede abierta lo sigue usando).
for (const ruta of ['/records/:type/:id/conversacion/adjuntos', '/records/:type/:id/conversacion/imagenes']) {
  api.post(ruta, async (c) => {
    canWrite(c.get('ctx'));
    const rec = await registroVisible(c, Number(c.req.param('id')));
    const form = await c.req.formData();
    const archivo = form.get('archivo');
    if (!(archivo instanceof File)) throw new HttpError(400, 'Falta el archivo.');
    return c.json(await subirAdjunto(c.env.DB, c.get('ctx'), rec.id, archivo, { ancho: form.get('ancho'), alto: form.get('alto') }), 201);
  });
}
// Los logos y bocetos anteriores de la empresa (usadosAntes.ts): la lista, y usar uno ({ clave, texto?, interno? }), que entra a
// la conversación como adjunto.
api.get('/records/:type/:id/usados-antes', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  return c.json(await verUsadosAntes(c.env.DB, c.get('ctx'), rec));
});
api.post('/records/:type/:id/usados-antes', async (c) => {
  canWrite(c.get('ctx'));
  const rec = await registroVisible(c, Number(c.req.param('id')));
  return c.json(await usarDeAntes(c.env, c.get('ctx'), rec, await c.req.json<{ clave?: string; texto?: string; interno?: boolean }>()), 201);
});
api.delete('/mensaje-adjuntos/:id', async (c) => c.json(await quitarAdjunto(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
// Las imágenes y los PDF se ven en el CRM; el resto (y con ?descargar=1, todo) se baja como archivo, sin que el navegador
// lo interprete.
api.get('/mensaje-adjuntos/:id', async (c) => {
  const a = await adjunto(c.env, c.get('ctx'), Number(c.req.param('id')));
  await registroVisible(c, a.record_id);
  const ver = seVe(a.mime) && !c.req.query('descargar');
  return new Response(a.bytes, { headers: { 'content-type': ver ? a.mime : 'application/octet-stream',
    'content-disposition': `${ver ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nombre)}`,
    'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
});
api.post('/records/:type/:id/conversacion/leido', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const b = await c.req.json<{ hasta?: number; interno?: boolean }>();
  return c.json(await marcarLeido(c.env.DB, c.get('ctx'), rec.id, Number(b.hasta), b.interno === true));
});
api.put('/records/:type/:id/conversacion/seguir', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  return c.json(await seguir(c.env.DB, c.get('ctx'), rec.id, !!(await c.req.json<{ siguiendo?: boolean }>()).siguiendo));
});
api.patch('/mensajes/:id', async (c) => {
  canWrite(c.get('ctx'));
  return c.json(await editarMensaje(c.env.DB, c.get('ctx'), Number(c.req.param('id')), (await c.req.json<{ body?: string }>()).body));
});
// Poner o sacar una reacción con emoji (tocar el mismo otra vez la saca).
api.post('/mensajes/:id/reacciones', async (c) => {
  canWrite(c.get('ctx'));
  const m = await c.env.DB.prepare('SELECT record_id FROM mensajes WHERE id = ?').bind(Number(c.req.param('id'))).first<{ record_id: number }>();
  if (!m) throw new HttpError(404, 'No existe el mensaje.');
  await registroVisible(c, m.record_id);
  return c.json(await reaccionar(c.env.DB, c.get('ctx'), Number(c.req.param('id')), (await c.req.json<{ emoji?: string }>()).emoji));
});
api.delete('/mensajes/:id', async (c) => c.json(await borrarMensaje(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
// «Marcar como no leída» desde la bandeja.
api.post('/records/:type/:id/conversacion/no-leido', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  return c.json(await marcarNoLeido(c.env.DB, c.get('ctx'), rec.id));
});
// La campanita (notificaciones.ts): lo último que le pasó a cada uno; marcarlas leídas o no leídas.
api.get('/notificaciones', async (c) => c.json(await notificaciones(c.env.DB, c.get('ctx'), { limite: num(c.req.query('limite')), noLeidas: c.req.query('no_leidas') === '1', productos: c.req.query('productos') === '1' })));
api.post('/notificaciones/leidas', async (c) => c.json(await marcarNotificaciones(c.env.DB, c.get('ctx'), (await c.req.json<{ ids?: unknown }>().catch(() => ({} as { ids?: unknown }))).ids, true)));
api.post('/notificaciones/no-leidas', async (c) => c.json(await marcarNotificaciones(c.env.DB, c.get('ctx'), (await c.req.json<{ ids?: unknown }>()).ids ?? [], false)));
// Las conversaciones que sigue el usuario (la bandeja) o, con no_leidas=1, solo las que tienen algo sin leer (el globito).
// GIFs y stickers de GIPHY para los chats (gifs.ts): la búsqueda pasa por acá para que la clave no salga del Worker.
api.get('/gifs', async (c) => c.json(await buscarGifs(c.env, { tipo: c.req.query('tipo'), q: c.req.query('q'), pos: c.req.query('pos') })));
// Los pedidos con chat interno y cuántos sin leer (el candado de las tarjetas de Producción y Cronograma). Solo el equipo.
api.get('/conversaciones/internos', async (c) => c.json(await internos(c.env.DB, c.get('ctx'),
  c.req.query('ids') ? String(c.req.query('ids')).split(',').map(Number) : null)));
api.get('/conversaciones', async (c) => c.json(await bandeja(c.env.DB, c.get('ctx'), { noLeidas: c.req.query('no_leidas') === '1', limite: num(c.req.query('limite')) })));

// Búsqueda global (la lupa de arriba).
api.get('/search', async (c) => {
  const q = c.req.query('q') ?? '';
  if (q.trim().length < 2) return c.json({ contact: [], company: [], deal: [], order: [] });
  const ctx = c.get('ctx');
  const out: Record<string, unknown> = {};
  const found = await Promise.all(OBJECT_TYPES.map((t) => searchRecords(c.env.DB, ctx, t, { q, limit: 6, noCount: true })));
  OBJECT_TYPES.forEach((t, i) => { out[t] = found[i].results; });
  // Perfil Ventas: los contactos y empresas que ya existen pero son de otra vendedora aparecen igual, sin abrirse y sin
  // sus datos (solo el nombre y de quién es), para que no los carguen de nuevo.
  // Las empresas, con su resumen y quién la tiene (el listado completo, alcance.ts), también para Producción y Logística.
  if (veListadoEmpresas(ctx.user)) {
    const ya = new Set((out.company as CrmRecord[]).map((r) => r.id));
    const todas = await searchRecords(c.env.DB, ctx, 'company', { q, limit: 20, noCount: true, listado: true, sort: 'name', dir: 'asc' });
    out.company = [...(out.company as CrmRecord[]), ...todas.results.filter((r) => r.ajeno && !ya.has(r.id)).slice(0, 6)];
  }
  if (ladoComercial(ctx.user)) {
    const admin: Ctx = { ...ctx, user: { ...ctx.user, profile: 'admin' as const, perfiles: null } };
    for (const t of (veListadoEmpresas(ctx.user) ? ['contact'] : ['contact', 'company']) as Array<'contact' | 'company'>) {
      const todos = await searchRecords(c.env.DB, admin, t, { q, limit: 6, noCount: true });
      const propios = new Set((out[t] as CrmRecord[]).map((r) => r.id));
      const ajenos = todos.results.filter((r) => !propios.has(r.id)).slice(0, 3)
        .map((r) => ({ id: r.id, object_type: t, name: r.name, props: { owner_id: r.props.owner_id ?? null }, ajeno: true }));
      out[t] = [...(out[t] as CrmRecord[]), ...ajenos];
    }
  }
  return c.json(out);
});

// ---------- Asociaciones ----------

api.post('/associations', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const b = await c.req.json<{ from_id: number; to_id: number; label?: string; primary?: boolean }>();
  await soloSusNegociosMarketing(c, [await registroVisible(c, Number(b.from_id)), await registroVisible(c, Number(b.to_id))]);
  await associate(c.env.DB, ctx, Number(b.from_id), Number(b.to_id), { label: b.label, primary: b.primary });
  // Un pedido que se suma a un negocio le pone su total al monto (montos.ts).
  await montosDesdePedidos(c.env.DB, [Number(b.from_id), Number(b.to_id)], ctx);
  // Un pedido con su negocio, o un negocio con su empresa: la empresa del negocio queda en sus pedidos y la razón social
  // de cada pedido pasa a ser una de las de esa empresa (razones.ts).
  const { results: pedidos } = await c.env.DB.prepare(`SELECT id FROM records WHERE object_type = 'order' AND archived = 0 AND (id IN (?1, ?2)
    OR id IN (SELECT a.to_id FROM associations a JOIN records d ON d.id = a.from_id AND d.object_type = 'deal' WHERE a.from_id IN (?1, ?2) AND a.to_type = 'order')) LIMIT 20`)
    .bind(Number(b.from_id), Number(b.to_id)).all<{ id: number }>();
  for (const o of pedidos) await resolverEmpresa(c.env.DB, ctx, o.id).catch(() => undefined);
  return c.json({ ok: true });
});

// Marketing (alcance.ts): asocia contactos y empresas entre sí, y los negocios suyos o sin propietario; pedidos, no.
async function soloSusNegociosMarketing(c: { env: Env; get: (k: 'ctx') => Ctx }, recs: RecordRow[]) {
  for (const r of recs) if (r.object_type === 'deal' || r.object_type === 'order') await marketingPuedeCambiar(c.env.DB, c.get('ctx').user, r);
}

api.delete('/associations', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const b = await c.req.json<{ from_id: number; to_id: number }>();
  await soloSusNegociosMarketing(c, [await registroVisible(c, Number(b.from_id)), await registroVisible(c, Number(b.to_id))]);
  await dissociate(c.env.DB, ctx, Number(b.from_id), Number(b.to_id));
  await montosDesdePedidos(c.env.DB, [Number(b.from_id), Number(b.to_id)], ctx);
  return c.json({ ok: true });
});

// ---------- Grupos de empresas (grupos.ts, docs/GRUPOS.md) ----------
// «Mismo grupo · se mide junto» o «Relacionada · se mide aparte», y el nombre principal del grupo.

async function empresaVisible(c: Context<App>, id: number) {
  const rec = await registroVisible(c, id);
  if (rec.object_type !== 'company') throw new HttpError(400, 'Los grupos son de empresas.');
  return rec;
}
// Cambiar cómo se relacionan dos empresas cambia el estado de las dos: lo puede hacer quien puede cambiar las dos.
async function puedeRelacionar(c: Context<App>, a: number, b: number) {
  canWrite(c.get('ctx'));
  const [ra, rb] = [await empresaVisible(c, a), await empresaVisible(c, b)];
  await soloLoSuyoVentas(c, ra);
  await soloLoSuyoVentas(c, rb);
}

// Al cambiar un grupo, sus pedidos pueden cambiar de tipo de cliente (tipoCliente.ts). Va después de contestar.
const tiposDelGrupo = (c: Context<App>, empresas: number[]) => c.executionCtx.waitUntil(recalcularDeEmpresas(c.env.DB, c.get('ctx'), empresas).catch((e) => console.error('tipo de cliente del grupo', (e as Error).message)));

api.get('/grupos/empresa/:id', async (c) => {
  const id = Number(c.req.param('id'));
  await empresaVisible(c, id);
  return c.json(await vistaGrupo(c.env.DB, id, await hiddenPipelines(c.env.DB, c.get('ctx')), c.get('ctx').user));
});

// Historial de compras (docs/CLIENTES.md): los números de la empresa y año por año, y los de su grupo si se mide junto. Lo ve
// quien ve la ficha entera; el resumen de una empresa ajena no lo trae.
api.get('/records/company/:id/compras', async (c) => {
  const rec = await empresaVisible(c, Number(c.req.param('id')));
  const props = rowToRecord(rec).props as Record<string, unknown>;
  const { grupo, anios } = await vistaGrupo(c.env.DB, rec.id, await hiddenPipelines(c.env.DB, c.get('ctx')), c.get('ctx').user);
  return c.json({ empresa: { id: rec.id, name: rec.name }, compras: Object.fromEntries(PROPS_COMPRAS.map((k) => [k, props[k] ?? null])), anios,
    grupo: grupo ? { id: grupo.id, nombre: grupo.nombre, compras: grupo.compras } : null });
});

api.get('/grupos/empresa/:id/registros', async (c) => {
  const id = Number(c.req.param('id'));
  await empresaVisible(c, id);
  const tipo = c.req.query('tipo');
  if (tipo !== 'deal' && tipo !== 'order') throw new HttpError(400, 'El tipo es deal u order.');
  return c.json(await registrosDelGrupo(c.env.DB, id, tipo, await hiddenPipelines(c.env.DB, c.get('ctx')), c.get('ctx').user));
});

// {con: id de la otra empresa, modo: 'junto' | 'aparte'}: las asocia (si no lo estaban) y las junta en un grupo o las separa.
api.put('/grupos/empresa/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const b = await c.req.json<{ con?: number; modo?: Modo }>();
  await puedeRelacionar(c, id, Number(b.con));
  await cambiarModo(c.env.DB, c.get('ctx'), id, Number(b.con), b.modo as Modo);
  tiposDelGrupo(c, [id, Number(b.con)]);
  return c.json(await vistaGrupo(c.env.DB, id, await hiddenPipelines(c.env.DB, c.get('ctx')), c.get('ctx').user));
});

// {con}: deja de estar relacionada (y sale del grupo si estaban en el mismo).
api.delete('/grupos/empresa/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const b = await c.req.json<{ con?: number }>();
  await puedeRelacionar(c, id, Number(b.con));
  await quitarRelacion(c.env.DB, c.get('ctx'), id, Number(b.con));
  tiposDelGrupo(c, [id, Number(b.con)]);
  return c.json(await vistaGrupo(c.env.DB, id, await hiddenPipelines(c.env.DB, c.get('ctx')), c.get('ctx').user));
});

// {nombre}: el nombre principal del grupo. Lo cambia quien puede cambiar alguna de sus empresas.
api.patch('/grupos/:id', async (c) => {
  canWrite(c.get('ctx'));
  const g = await grupoPorId(c.env.DB, Number(c.req.param('id')));
  if (!g) throw new HttpError(404, 'No existe ese grupo.');
  let ok = false, error: unknown = null;
  for (const e of g.empresas) {
    try { await soloLoSuyoVentas(c, await empresaVisible(c, e.id)); ok = true; break; } catch (err) { error = err; }
  }
  if (!ok) throw error ?? new HttpError(403, 'No podés cambiar este grupo.');
  const b = await c.req.json<{ nombre?: string }>();
  return c.json(await renombrar(c.env.DB, c.get('ctx'), g.id, String(b.nombre ?? '')));
});

// La lista entera para el tablero (formas-tablero baja esto cada noche): cada razón social con su empresa y su grupo.
api.get('/grupos/lista', async (c) => c.json(await listaGrupos(c.env.DB, c.get('ctx').user)));

// El botón «cambiar grupo» del tablero, que habla en razones sociales de Finnegans y nombres de grupo:
// {razon, op: 'asignar', grupo} junta la empresa de esa razón social con el grupo (o la empresa) de ese nombre;
// {razon, op: 'sacar'} la saca de su grupo (queda relacionada, «se mide aparte»). Mismos permisos que en la ficha.
api.post('/grupos/razon', async (c) => {
  canWrite(c.get('ctx'));
  const { DB } = c.env, ctx = c.get('ctx');
  const b = await c.req.json<{ razon?: string; op?: string; grupo?: string }>();
  if (b.op !== 'asignar' && b.op !== 'sacar') throw new HttpError(400, 'La operación es «asignar» o «sacar».');
  const razon = String(b.razon ?? '').trim().slice(0, 160);
  const empresa = await empresaDeRazon(DB, ctx.user, razon);
  const antes = await grupoIdDe(DB, empresa);
  const nombreAntes = antes ? (await grupoPorId(DB, antes))?.nombre ?? null : null;
  if (b.op === 'asignar') {
    const destino = await empresaDeGrupo(DB, ctx.user, String(b.grupo ?? '').trim().slice(0, 120));
    if (destino.companyId !== empresa && !(destino.grupoId && destino.grupoId === antes)) {
      await puedeRelacionar(c, destino.companyId, empresa);
      await cambiarModo(DB, ctx, destino.companyId, empresa, 'junto');
      tiposDelGrupo(c, [destino.companyId, empresa]);
    }
  } else if (antes) {
    const otra = (await grupoPorId(DB, antes))!.empresas.find((e) => e.id !== empresa);
    if (otra) {
      await puedeRelacionar(c, otra.id, empresa);
      await cambiarModo(DB, ctx, otra.id, empresa, 'aparte');
      tiposDelGrupo(c, [otra.id, empresa]);
    }
  }
  const ahora = await grupoIdDe(DB, empresa);
  const g = ahora ? await grupoPorId(DB, ahora) : null;
  const e = await DB.prepare('SELECT id, name FROM records WHERE id = ?').bind(empresa).first<{ id: number; name: string }>();
  return c.json({ ok: true, razon, empresa: e, grupo: g ? { id: g.id, nombre: g.nombre, empresas: g.empresas } : null, antes: nombreAntes, sin_cambios: ahora === antes });
});

// ---------- Intermediarios de compra (intermediarios.ts, docs/INTERMEDIARIOS.md) ----------
// Una agencia que compra a nombre de marcas: su empresa lleva «Intermediario de compra» y cada negocio y pedido, su cliente final.

// En la ficha de una empresa: si es intermediario, las marcas que compran por ella; si es una marca, por qué intermediarios compra.
api.get('/intermediarios/empresa/:id', async (c) => {
  const id = Number(c.req.param('id'));
  await empresaVisible(c, id);
  return c.json(await vistaIntermediarios(c.env.DB, id));
});

api.get('/intermediarios/negocio/:id', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  if (rec.object_type !== 'deal') throw new HttpError(400, 'El cliente final se elige en un negocio.');
  return c.json(await vistaClienteFinalNegocio(c.env.DB, rec.id));
});

// {cliente_final_id} (o null para quitarlo). Lo cambia quien puede cambiar el negocio.
api.put('/intermediarios/negocio/:id', async (c) => {
  canWrite(c.get('ctx'));
  const rec = await registroVisible(c, Number(c.req.param('id')));
  if (rec.object_type !== 'deal') throw new HttpError(400, 'El cliente final se elige en un negocio.');
  await soloLoSuyoVentas(c, rec);
  const b = await c.req.json<{ cliente_final_id?: number | null }>();
  return c.json(await cambiarClienteFinalNegocio(c.env.DB, c.get('ctx'), rec.id, b.cliente_final_id));
});

api.get('/intermediarios/pedido/:pdv', async (c) => {
  const pdv = soloNumero(c.req.param('pdv'));
  const p = await pedidoDelHub(c.env.DB, pdv);
  if (p) await registroVisible(c, p.id);
  return c.json(await vistaClienteFinalPedido(c.env.DB, pdv));
});

// {cliente_final_id (o null), intermediario_id?, importe?, fecha?, nota?}. Si el pedido está en el Hub, lo cambia quien puede
// cambiar el pedido; si no (historia de Finnegans), quien puede cambiar la empresa del intermediario, que hay que indicar.
api.put('/intermediarios/pedido/:pdv', async (c) => {
  canWrite(c.get('ctx'));
  const { DB } = c.env;
  const pdv = soloNumero(c.req.param('pdv'));
  if (!pdv) throw new HttpError(400, 'Falta el N° de PDV.');
  const b = await c.req.json<{ cliente_final_id?: number | null; intermediario_id?: number | null; importe?: number; fecha?: string; nota?: string }>();
  const p = await pedidoDelHub(DB, pdv);
  let intermediario: number | null = null;
  if (b.intermediario_id) {
    const rec = await empresaVisible(c, Number(b.intermediario_id));
    if (!['true', '1'].includes(String(JSON.parse(rec.props).intermediario ?? ''))) throw new HttpError(400, `«${rec.name}» no está marcada como intermediario de compra.`);
    if (!p) await soloLoSuyoVentas(c, rec);
    intermediario = rec.id;
  }
  if (p) {
    await soloLoSuyoVentas(c, await registroVisible(c, p.id));
    intermediario ??= (await intermediarioDe(DB, p.id))?.id ?? null;
  } else if (!intermediario) {
    const ya = await DB.prepare('SELECT intermediario_id FROM pedidos_cliente_final WHERE pdv = ?').bind(pdv).first<{ intermediario_id: number | null }>();
    if (!ya?.intermediario_id) throw new HttpError(400, `El PDV ${pdv} no está en el Hub: decí de qué intermediario es (intermediario_id).`);
    await soloLoSuyoVentas(c, await empresaVisible(c, ya.intermediario_id));
  }
  return c.json(await cambiarClienteFinalPedido(DB, c.get('ctx'), pdv, b, intermediario));
});

// La lista entera para el tablero (formas-tablero la baja cada noche): cada intermediario y cada pedido con su cliente final.
api.get('/intermediarios/lista', async (c) => c.json(await listaIntermediarios(c.env.DB, c.get('ctx').user)));

// ---------- Actividades y tareas ----------

// Perfil Ventas (alcance.ts): solo en registros que ve, y solo actividades suyas o de esos registros.
async function linksVisibles(c: Context<App>, links: unknown) {
  if (Array.isArray(links)) for (const id of links) await registroVisible(c, Number(id));
}

api.post('/activities', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const input = await c.req.json<ActivityInput & { sumar_contacto?: boolean }>();
  await linksVisibles(c, input.links);
  const a = await createActivity(c.env.DB, ctx, input);
  // Tarea nueva vinculada a un pedido, negocio o empresa: con `sumar_contacto`, también su contacto (tareaVinculos.ts).
  if (input.type === 'task' && input.sumar_contacto && a) {
    if (await sumarContactoPrincipal(c.env.DB, ctx.user, a.id)) return c.json(await getActivity(c.env.DB, a.id), 201);
  }
  return c.json(a, 201);
});

api.get('/activities/:id', async (c) => {
  await assertActividadVisible(c.env.DB, c.get('ctx').user, Number(c.req.param('id')));
  return c.json(await getActivity(c.env.DB, Number(c.req.param('id'))));
});

// El mail entero como en un cliente de correo (mailVista.ts): nombres, HTML limpio, lo citado plegado y los adjuntos.
// Lo ve quien ve la actividad (mismos permisos que la línea de tiempo).
api.get('/activities/:id/mail', async (c) => c.json(await mailCompleto(c.env, c.get('ctx').user, Number(c.req.param('id')))));
api.get('/activities/:id/adjuntos/:parte', async (c) => adjuntoMail(c.env, c.get('ctx').user, Number(c.req.param('id')), c.req.param('parte')));

api.patch('/activities/:id', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  await assertActividadVisible(c.env.DB, ctx.user, Number(c.req.param('id')));
  const input = await c.req.json<Partial<ActivityInput>>();
  await linksVisibles(c, input.links);
  return c.json(await updateActivity(c.env.DB, ctx, Number(c.req.param('id')), input));
});

api.delete('/activities/:id', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  await assertActividadVisible(c.env.DB, ctx.user, Number(c.req.param('id')));
  return c.json(await updateActivity(c.env.DB, ctx, Number(c.req.param('id')), { archived: true }));
});

api.delete('/activities/:id/links/:record', async (c) => {
  canWrite(c.get('ctx'));
  await assertActividadVisible(c.env.DB, c.get('ctx').user, Number(c.req.param('id')));
  await registroVisible(c, Number(c.req.param('record')));
  await unlinkActivity(c.env.DB, Number(c.req.param('id')), Number(c.req.param('record')));
  return c.json({ ok: true });
});

// Tareas viejas de HubSpot (tareasViejas.ts): ver cuántas hay y archivarlas por tandas (se puede deshacer). Administradores.
api.post('/tareas-viejas', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  type Body = { dias?: number; owner_id?: number; texto?: string; archivar?: boolean; limite?: number };
  const b = await c.req.json<Body>().catch((): Body => ({}));
  if (b.archivar) { canWrite(ctx); return c.json(await archivarTareasViejas(c.env.DB, ctx, b)); }
  return c.json(await verTareasViejas(c.env.DB, b));
});
api.post('/tareas-viejas/deshacer', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  canWrite(ctx);
  return c.json(await deshacerArchivoViejas(c.env.DB, String((await c.req.json<{ lote?: string }>()).lote ?? '')));
});

// Tareas automáticas (tareasAuto.ts): cuántas dejó cada automatización y, a mano, cerrar las que ya están resueltas. Administradores.
api.get('/tareas-automaticas', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await resumenTareasAutomaticas(c.env.DB));
});
api.post('/tareas-automaticas/revisar', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await revisarTareasAutomaticas(c.env));
});
// «Pedir fotos y reseña» al entregar (fotosResena.ts): quién la recibe, a los cuántos días y de qué unidades. Administradores.
api.get('/tareas-automaticas/fotos-resena', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await estadoFotosResena(c.env.DB));
});
api.put('/tareas-automaticas/fotos-resena', async (c) => c.json(await guardarFotosResena(c.env.DB, c.get('ctx').user, await c.req.json())));

api.get('/tasks', async (c) => {
  const q = c.req.query();
  return c.json(await listTasks(c.env.DB, c.get('ctx'), {
    owner: q.owner === 'all' ? 'all' : num(q.owner),
    participa: q.participa === '1',
    objeto: (q.objeto || undefined) as never,
    status: (q.status as 'open' | 'done' | 'all' | 'board') ?? 'open',
    due: (q.due as 'overdue' | 'today' | 'week' | 'upcoming' | 'none' | 'all') ?? 'all',
    q: q.q,
    record: num(q.record),
    unidades: q.unidades ? q.unidades.split(',') : undefined,
    limit: num(q.limit),
    offset: num(q.offset),
    orden: q.orden || undefined,
    dir: q.dir === 'desc' ? 'desc' : 'asc',
  }));
});

// Tareas en equipo (tareas.ts): la tarea con sus colaboradores, y su conversación.
async function tareaVisible(c: { env: Env; get: (k: 'ctx') => Ctx }, id: number) {
  const t = await getActivity(c.env.DB, id);
  if (t.type !== 'task') throw new HttpError(404, `No existe la tarea ${id}.`);
  await assertActividadVisible(c.env.DB, c.get('ctx').user, id);
  return t;
}

api.get('/tasks/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const t = await tareaVisible(c, id);
  const extra = (await resumenTareas(c.env.DB, c.get('ctx').user.id, [id])).get(id)!;
  return c.json({ ...t, ...extra });
});

api.put('/tasks/:id/colaboradores', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const id = Number(c.req.param('id'));
  await tareaVisible(c, id);
  const b = await c.req.json<{ colaboradores?: unknown }>();
  return c.json({ colaboradores: await guardarColaboradores(c.env.DB, ctx, id, b.colaboradores) });
});

api.get('/tasks/:id/comentarios', async (c) => {
  const id = Number(c.req.param('id'));
  await tareaVisible(c, id);
  return c.json(await comentarios(c.env.DB, id, { desde: c.req.query('desde') }));
});

api.post('/tasks/:id/comentarios', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const id = Number(c.req.param('id'));
  await tareaVisible(c, id);
  return c.json(await comentar(c.env.DB, ctx, id, await c.req.json()), 201);
});

api.post('/tasks/:id/leido', async (c) => {
  const id = Number(c.req.param('id'));
  await tareaVisible(c, id);
  const b = await c.req.json<{ hasta?: number }>().catch(() => ({} as { hasta?: number }));
  return c.json(await leerTarea(c.env.DB, c.get('ctx'), id, b.hasta));
});

// Escribirle al cliente desde la tarea (tareaCliente.ts): Darwin, WhatsApp y mail con el mensaje sugerido, en las tareas
// de reseñas y fotos. Lo ve quien ve la tarea, y solo con los contactos que su perfil deja ver.
api.get('/tasks/:id/contactar-cliente', async (c) => {
  const t = await tareaVisible(c, Number(c.req.param('id')));
  return c.json(await contactoDeTarea(c.env.DB, c.get('ctx').user, t));
});
// Vínculos de la tarea como en las fichas (tareaVinculos.ts): por tipo con sus datos, sugeridos, sumar, sacar y a quién
// escribirle. Lo ve y cambia quien ve la tarea; solo se vincula lo que su perfil deja ver.
api.get('/tasks/:id/vinculos', async (c) => {
  const id = Number(c.req.param('id'));
  await tareaVisible(c, id);
  return c.json(await vinculosDeTarea(c.env.DB, c.get('ctx').user, id));
});
api.post('/tasks/:id/vinculos', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const id = Number(c.req.param('id'));
  await tareaVisible(c, id);
  const b = await c.req.json<{ record_id?: unknown; sumar_contacto?: boolean }>();
  const rid = Number(b.record_id);
  if (!Number.isInteger(rid) || rid <= 0) throw new HttpError(400, 'Falta record_id: el contacto, empresa, negocio o pedido para vincular.');
  await registroVisible(c, rid);
  return c.json(await vincularTarea(c.env.DB, ctx, id, rid, b.sumar_contacto !== false));
});
api.delete('/tasks/:id/vinculos/:record', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const id = Number(c.req.param('id'));
  await tareaVisible(c, id);
  await registroVisible(c, Number(c.req.param('record')));
  await unlinkActivity(c.env.DB, id, Number(c.req.param('record')));
  return c.json(await vinculosDeTarea(c.env.DB, ctx.user, id));
});
api.put('/tasks/:id/escribir-a', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const id = Number(c.req.param('id'));
  await tareaVisible(c, id);
  const b = await c.req.json<{ contact_id?: unknown }>();
  return c.json(await escribirA(c.env.DB, ctx, id, b.contact_id == null || b.contact_id === '' ? null : Number(b.contact_id)));
});
api.get('/mensajes-cliente', async (c) => c.json(await configMensajes(c.env.DB)));
api.put('/mensajes-cliente', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  return c.json(await guardarConfigMensajes(c.env.DB, ctx.user, await c.req.json()));
});

api.patch('/tarea-comentarios/:id', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  return c.json(await editarComentario(c.env.DB, ctx, Number(c.req.param('id')), await c.req.json()));
});

api.delete('/tarea-comentarios/:id', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  return c.json(await borrarComentario(c.env.DB, ctx, Number(c.req.param('id'))));
});

// ---------- Tablero de negocios ----------

// Datos extra de las tarjetas del tablero, en tres consultas para todas: el contacto y la empresa asociados
// (los principales primero) y la próxima actividad (tarea abierta o reunión por venir), como en HubSpot.
// El contacto lleva su celular (o su teléfono) para el botón de WhatsApp de la tarjeta; la empresa, su dominio para el logo.
type CardInfo = { contact?: { id: number; name: string; phone?: string | null }; company?: { id: number; name: string; domain?: string | null }; next?: { type: string; subject: string; at: string } };
async function cardInfo(db: D1Database, ids: number[]) {
  const info = new Map<number, CardInfo>(ids.map((id) => [id, {}]));
  if (!ids.length) return info;
  const list = JSON.stringify(ids);
  // CROSS JOIN en la próxima actividad: sin él arranca por todas las tareas del Hub (148 mil filas por tablero, guardia 29/12).
  const [contacts, companies, next] = await db.batch([
    db.prepare(`SELECT a.from_id, r.id, r.name, COALESCE(NULLIF(json_extract(r.props, '$.mobilephone'), ''), r.phone) AS phone
      FROM associations a JOIN records r ON r.id = a.to_id AND r.archived = 0
      WHERE a.from_id IN (SELECT value FROM json_each(?)) AND a.to_type = 'contact' ORDER BY a.is_primary DESC, a.created_at`).bind(list),
    db.prepare(`SELECT a.from_id, r.id, r.name, NULLIF(json_extract(r.props, '$.domain'), '') AS domain FROM associations a JOIN records r ON r.id = a.to_id AND r.archived = 0
      WHERE a.from_id IN (SELECT value FROM json_each(?)) AND a.to_type = 'company' ORDER BY a.is_primary DESC, a.created_at`).bind(list),
    db.prepare(`SELECT l.record_id, a.type, a.subject, COALESCE(a.due_at, a.occurred_at) AS at FROM activity_links l CROSS JOIN activities a ON a.id = l.activity_id
      WHERE l.record_id IN (SELECT value FROM json_each(?)) AND a.archived = 0
        AND ((a.type = 'task' AND COALESCE(a.status, '') != 'COMPLETED') OR (a.type = 'meeting' AND a.occurred_at > ?))
      ORDER BY at, a.id`).bind(list, now()),
  ]);
  for (const r of contacts.results as Array<{ from_id: number; id: number; name: string; phone: string | null }>) { const i = info.get(r.from_id); if (i && !i.contact) i.contact = { id: r.id, name: r.name, phone: r.phone }; }
  for (const r of companies.results as Array<{ from_id: number; id: number; name: string; domain: string | null }>) { const i = info.get(r.from_id); if (i && !i.company) i.company = { id: r.id, name: r.name, domain: r.domain }; }
  for (const r of next.results as Array<{ record_id: number; type: string; subject: string; at: string }>) { const i = info.get(r.record_id); if (i && !i.next) i.next = { type: r.type, subject: r.subject, at: r.at }; }
  return info;
}

// Orden de las tarjetas de un tablero: cualquier propiedad (como «Ordenar por» de HubSpot); por defecto, la última modificación.
async function boardOrder(meta: Meta, type: ObjectType, q: Record<string, string>) {
  const expr = q.sort ? (await sqlFor(meta, type, q.sort)).expr : 'r.updated_at';
  return `(${expr} IS NULL), ${expr} ${q.dir === 'asc' ? 'ASC' : 'DESC'}, r.id DESC`;
}

// Negocios activos (en una etapa que no es de cierre) de cada pipeline, para el selector de pipeline de Negocios (pedido de
// Rodrigo del 20/11/2026). Cuenta lo mismo que ve cada uno en la lista: sus pipelines y, en el perfil Ventas, lo suyo.
api.get('/deals/activos', async (c) => {
  const db = c.env.DB;
  const { whereSql, binds } = await buildWhere(new Meta(db), c.get('ctx'), 'deal', {});
  const { results } = await db.prepare(`SELECT r.pipeline_id, COUNT(*) AS n FROM records r JOIN stages s ON s.id = r.stage_id
    WHERE ${whereSql} AND s.is_closed = 0 GROUP BY r.pipeline_id`).bind(...binds).all<{ pipeline_id: string; n: number }>();
  return c.json(Object.fromEntries(results.map((r) => [r.pipeline_id, r.n])));
});

api.get('/board', async (c) => {
  const q = c.req.query();
  const db = c.env.DB;
  const ctx = c.get('ctx');
  const meta = new Meta(db);
  const pipelines = await meta.pipelines();
  const allowed = pipelines.filter((p) => canSee(ctx.user, p));
  if (!allowed.length) throw new HttpError(403, 'No tenés acceso a ningún pipeline.');
  const pipeline = pipelines.find((p) => p.id === q.pipeline) ?? allowed[0];
  await assertDealVisible(meta, ctx.user, pipeline.id);
  const extra = parseSearch(q);
  const filters: Filter[] = [{ prop: 'pipeline', op: 'eq', value: pipeline.id }, ...(extra.filters ?? [])];
  if (q.owner) filters.push({ prop: 'owner_id', op: q.owner === 'none' ? 'unknown' : 'eq', value: q.owner });
  if (q.created_days) filters.push({ prop: 'createdate', op: 'within_last', value: Number(q.created_days) });
  // Los filtros de la vista (grupos O) se suman a los del tablero en cada grupo.
  const groups = extra.groups?.length ? extra.groups.map((g) => [...g, ...filters]) : undefined;
  const { whereSql, binds } = await buildWhere(meta, ctx, 'deal', { q: extra.q, filters, groups });
  const perStage = Math.min(Number(q.per_stage) || 50, 200);
  const order = await boardOrder(meta, 'deal', q);
  // Las etapas cerradas muestran todos los negocios cerrados (pedido de Rodrigo del 16/12/2026: por defecto, todas las fechas;
  // antes, 90 días y una vendedora veía la mitad de sus ganados y perdidos). Con `closed_days`, solo los cerrados en esos días.
  // Cada columna trae las primeras `per_stage` tarjetas y el resto con «Cargar más», así que la historia no pesa en pantalla.
  const dias = q.closed_all ? 0 : Number(q.closed_days) || 0;
  const since = dias > 0 ? new Date(Date.now() - dias * 86_400_000).toISOString() : '0000';
  const visible = `${whereSql} AND (s.is_closed = 0 OR r.stage_entered_at >= ?)`;
  // «Seleccionar los N» usa el mismo JOIN y el mismo corte de cerrados que las tarjetas y los totales.
  if (q.ids === '1') {
    const { results } = await db.prepare(`SELECT r.id FROM records r JOIN stages s ON s.id = r.stage_id
      WHERE ${visible} ORDER BY r.id LIMIT 10001`).bind(...binds, since).all<{ id: number }>();
    if (results.length > 10000) throw new HttpError(400, 'Son más de 10.000 registros: filtrá un poco más para hacerlo de una vez.');
    return c.json({ ids: results.map((r) => r.id) });
  }
  const withInfo = async (rows: RecordRow[]) => {
    const ids = rows.map((r) => r.id);
    const [info, tags, cotizados] = await Promise.all([cardInfo(db, ids), tagsFor(db, ctx, 'deal', ids, meta), cotizadosDe(db, ids)]);
    return rows.map((r) => ({ ...rowToRecord(r), card: info.get(r.id), tags: tags.get(r.id) ?? [], cotizados: cotizados.get(r.id)?.productos }));
  };
  // «Cargar más» de una columna: las siguientes tarjetas de esa etapa.
  if (q.stage) {
    const { results } = await db.prepare(`SELECT r.* FROM records r JOIN stages s ON s.id = r.stage_id WHERE ${visible} AND r.stage_id = ?
      ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...binds, since, q.stage, perStage, Math.max(0, Number(q.offset) || 0)).all();
    return c.json({ deals: await withInfo(results as unknown as RecordRow[]) });
  }
  // Dos consultas en un solo viaje a la base: las tarjetas (las primeras N por etapa) y los totales por etapa,
  // con el monto ponderado por la probabilidad de cada etapa.
  const [cards, totals] = await db.batch([
    db.prepare(`SELECT * FROM (SELECT r.*, ROW_NUMBER() OVER (PARTITION BY r.stage_id ORDER BY ${order}) AS rn
      FROM records r JOIN stages s ON s.id = r.stage_id WHERE ${visible}) WHERE rn <= ${perStage}`).bind(...binds, since),
    db.prepare(`SELECT r.stage_id, COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS amount, COALESCE(SUM(r.amount * s.probability), 0) AS weighted
      FROM records r JOIN stages s ON s.id = r.stage_id WHERE ${visible} GROUP BY r.stage_id`).bind(...binds, since),
  ]);
  const rows = await withInfo(cards.results as unknown as RecordRow[]);
  const tot = new Map((totals.results as Array<{ stage_id: string; n: number; amount: number; weighted: number }>).map((t) => [t.stage_id, t]));
  const columns = pipeline.stages.map((st) => ({
    stage: st,
    total: tot.get(st.id)?.n ?? 0,
    amount: tot.get(st.id)?.amount ?? 0,
    weighted: tot.get(st.id)?.weighted ?? 0,
    deals: rows.filter((r) => r.props.dealstage === st.id),
  }));
  return c.json({ pipeline, columns });
});

// Tarjetas de pedidos: hasta 3 fotos de sus productos y cuántos productos tiene (miniaturas del tablero), y lo adjunto
// (factura, remito y bocetos) para los iconitos de abajo.
function sumarExtras(r: CrmRecord, fotos: Map<number, { fotos: string[]; productos: number }> | null, adjuntos: Map<number, Adjuntos> | null) {
  const f = fotos?.get(r.id);
  const a = adjuntos?.get(r.id);
  return { ...r, ...(f?.fotos.length ? { fotos: f.fotos, productos: f.productos } : {}), ...(a ? { adjuntos: a } : {}) };
}
async function conFotos(db: D1Database, type: ObjectType, records: CrmRecord[]) {
  if (type !== 'order' || !records.length) return records;
  const { fotos, adjuntos } = await extrasDePedidos(db, records.map((r) => r.id));
  return records.map((r) => sumarExtras(r, fotos, adjuntos));
}

// Etapas de pedido que ya no están activas: entregado y anulado.
const ORDER_CLOSED = ['1237498998', '3c85a297-e9ce-400b-b42e-9f16853d69d6'];

// Tablero por propiedad (empresas y contactos, como el tablero por etapa del ciclo de vida de HubSpot):
// una columna por opción de la propiedad (desplegable, sí/no o propietario) y las primeras N tarjetas de cada una.
api.get('/board-prop/:type', async (c) => {
  const type = assertType(c.req.param('type'));
  const q = c.req.query();
  const db = c.env.DB;
  const ctx = c.get('ctx');
  const meta = new Meta(db);
  const propName = q.prop || 'lifecyclestage';
  const prop = await meta.property(type, propName);
  if (!prop || !['enum', 'bool', 'owner'].includes(prop.type)) throw new HttpError(400, `No se puede armar un tablero por «${propName}»: tiene que ser un desplegable, sí/no o propietario.`);
  const extra = parseSearch(q);
  const filters: Filter[] = [...(extra.filters ?? [])];
  if (q.owner) filters.push({ prop: 'owner_id', op: q.owner === 'none' ? 'unknown' : 'eq', value: q.owner });
  const groups = extra.groups?.length ? extra.groups.map((g) => [...g, ...filters]) : undefined;
  // Empresas: el tablero muestra el listado completo, como la lista, si se agrupa por algo que está en el resumen.
  const listado = q.listado === '1' && (EMPRESA_RESUMEN as readonly string[]).includes(propName);
  const { whereSql, binds, coincide, entera } = await buildWhere(meta, ctx, type, { q: extra.q, filters, groups, porProducto: extra.porProducto, listado });
  const { expr } = await sqlFor(meta, type, propName);
  const cols = `r.*${entera ? `, ${entera} AS entera` : ''}`;
  const tarjeta = (r: RecordRow & { entera?: number }) => (entera && !r.entera ? resumenDeEmpresa(r) : rowToRecord(r));
  const perColumn = Math.min(Number(q.per_column) || 40, 200);
  const orden = await boardOrder(meta, type, q);
  // Con el listado completo, primero las que ve enteras (así el orden no dice nada de las que están en resumen).
  const order = entera ? `${entera} DESC, CASE WHEN ${entera} THEN 0 ELSE r.name END, ${orden}` : orden;
  // «Cargar más» de una columna: las siguientes tarjetas con ese valor ('' es «Sin dato»).
  if (q.value !== undefined) {
    const { results } = await db.prepare(`SELECT ${cols} FROM records r WHERE ${whereSql} AND COALESCE(CAST(${expr} AS TEXT), '') = ?
      ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...binds, q.value, perColumn, Math.max(0, Number(q.offset) || 0)).all();
    return c.json({ records: await conFotos(db, type, (results as unknown as RecordRow[]).map((r) => conCoincidencia(tarjeta(r), coincide))) });
  }
  // Pedidos: cuántos siguen activos (ni entregados ni anulados) y cuánto suman sin IVA, agrupe por lo que agrupe el tablero.
  const porEtapa = type === 'order' && propName === 'hs_pipeline_stage';
  const activosSql = type === 'order'
    ? db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS amount FROM records r WHERE ${whereSql} AND COALESCE(json_extract(r.props, '$.hs_pipeline_stage'), '') NOT IN (?, ?)`).bind(...binds, ...ORDER_CLOSED)
    : db.prepare('SELECT NULL AS n, NULL AS amount');
  // Todo en un solo viaje a la base: las tarjetas, los totales por columna, los activos, las miniaturas de los pedidos y,
  // si se agrupa por propietario, los usuarios.
  const cardsSql = `SELECT * FROM (SELECT ${cols}, CAST(${expr} AS TEXT) AS board_value, ROW_NUMBER() OVER (PARTITION BY ${expr} ORDER BY ${order}) AS rn
      FROM records r WHERE ${whereSql}) WHERE rn <= ${perColumn}`;
  const [cards, totals, activos, ...resto] = await db.batch([
    db.prepare(cardsSql).bind(...binds),
    db.prepare(`SELECT CAST(${expr} AS TEXT) AS v, COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS amount, SUM(CASE WHEN r.amount IS NULL THEN 1 ELSE 0 END) AS sin_monto
      FROM records r WHERE ${whereSql} GROUP BY v`).bind(...binds),
    activosSql,
    ...(type === 'order' ? [...fotosSql(db, `SELECT id FROM (${cardsSql})`, binds), adjuntosSql(db, `SELECT id FROM (${cardsSql})`, binds)] : []),
    ...(prop.type === 'owner' ? [db.prepare('SELECT id, name FROM users WHERE active = 1 ORDER BY name')] : []),
    // Pedidos por etapa: de qué unidades son los que se ven, para las etapas de cada unidad (etapasPedido.ts).
    ...(porEtapa ? [db.prepare(`SELECT DISTINCT UPPER(TRIM(COALESCE(json_extract(r.props, '$.unidad_de_negocio'), ''))) AS u FROM records r WHERE ${whereSql}`).bind(...binds)] : []),
  ]);
  const unidadesVistas = porEtapa ? (resto.pop()!.results as Array<{ u: string }>).map((x) => x.u).filter(Boolean) : [];
  const fotos = type === 'order' ? armarFotos(resto[0].results, resto[1].results) : null;
  const adjuntos = type === 'order' ? armarAdjuntos(resto[2].results) : null;
  const usuarios = prop.type === 'owner' ? resto[resto.length - 1].results as Array<{ id: number; name: string }> : [];
  const options = prop.type === 'owner'
    ? usuarios.map((u) => ({ value: String(u.id), label: u.name }))
    : prop.type === 'bool' && !prop.options.length ? [{ value: 'true', label: 'Sí' }, { value: 'false', label: 'No' }] : prop.options;
  const tot = new Map((totals.results as Array<{ v: string | null; n: number; amount: number; sin_monto: number }>).map((t) => [t.v ?? '', t]));
  const counts = new Map([...tot].map(([k, t]) => [k, t.n]));
  // Valores que no están entre las opciones (viejos o de otro sistema) también tienen su columna.
  const known = new Set(options.map((o) => o.value));
  const others = [...counts.keys()].filter((v) => v && !known.has(v)).map((v) => ({ value: v, label: v }));
  const rows = cards.results as unknown as Array<RecordRow & { board_value: string | null }>;
  const recs = rows.map(tarjeta).map((r) => (type === 'order' ? conCoincidencia(sumarExtras(r, fotos, adjuntos), coincide) : r));
  const valueOf = new Map(rows.map((r) => [r.id, r.board_value ?? '']));
  // Pedidos por etapa (pedido de Rodrigo del 17/12/2026): si todos los que se ven son de Corporate, no va la columna del
  // anticipo (salvo que tenga pedidos) y la del boceto se llama «Pendiente de boceto u OC»; si se mezclan, «… / OC».
  const opciones = porEtapa
    ? options.filter((o) => etapaUsada(o.value, unidadesVistas) || (counts.get(o.value) ?? 0) > 0).map((o) => ({ ...o, label: nombreEtapaPedido(o.value, o.label, unidadesVistas) }))
    : options;
  const columns = [...opciones, ...others, { value: '', label: 'Sin dato' }]
    // Monto de la columna (pedidos: el total sin IVA) y cuántas tarjetas no lo tienen, para el pie de la columna.
    .map((o) => ({ value: o.value, label: o.label, total: counts.get(o.value) ?? 0, amount: tot.get(o.value)?.amount ?? 0, sin_monto: tot.get(o.value)?.sin_monto ?? 0,
      records: recs.filter((r) => valueOf.get(r.id) === o.value) }))
    .filter((col) => col.value !== '' || col.total > 0 || prop.type !== 'owner');
  return c.json({ prop: { name: prop.name, label: prop.label, type: prop.type }, columns,
    activos: (activos.results[0] as { n: number | null } | undefined)?.n ?? null, activos_monto: (activos.results[0] as { amount: number | null } | undefined)?.amount ?? null });
});

// ---------- Inicio / reportes ----------

api.get('/dashboard', async (c) => {
  const db = c.env.DB;
  const ctx = c.get('ctx');
  // Perfil Ventas: Inicio con sus números, no los del equipo (alcance.ts); el back office, también los de quienes atiende.
  const owner = ownerInicio(ctx.user, c.req.query('owner'));
  const ownerId = owner === 'all' ? null : owner ? Number(owner === 'me' ? ctx.user.id : owner) : null;
  const month = new Date(); month.setUTCDate(1); month.setUTCHours(3, 0, 0, 0);
  const m = month.toISOString();
  const hidden = await hiddenPipelines(db, ctx);
  // Unidades de negocio: los negocios de los pipelines de esos equipos.
  const teams = (c.req.query('unidades') ?? '').split(',').filter((k) => UNIDADES[k]).map((k) => UNIDADES[k].team);
  const ow = `${ownerId ? 'AND r.owner_id = ?' : ''} AND (r.pipeline_id IS NULL OR r.pipeline_id NOT IN (SELECT value FROM json_each(?)))${teams.length
    ? ` AND r.pipeline_id IN (SELECT id FROM pipelines WHERE team_id IN (${teams.map(() => '?').join(', ')}))` : ''}`;
  const ob = [...(ownerId ? [ownerId] : []), JSON.stringify(hidden), ...teams];
  const [open, won, created, lost, tasks] = await db.batch([
    db.prepare(`SELECT r.pipeline_id, r.stage_id, COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS amount FROM records r JOIN stages s ON s.id = r.stage_id
      WHERE r.object_type = 'deal' AND r.archived = 0 AND s.is_closed = 0 ${ow} GROUP BY r.pipeline_id, r.stage_id`).bind(...ob),
    db.prepare(`SELECT r.owner_id, r.pipeline_id, COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS amount FROM records r JOIN stages s ON s.id = r.stage_id
      WHERE r.object_type = 'deal' AND r.archived = 0 AND s.is_won = 1 AND r.close_date >= ? ${ow} GROUP BY r.owner_id, r.pipeline_id`).bind(m.slice(0, 10), ...ob),
    db.prepare(`SELECT r.pipeline_id, COUNT(*) AS n FROM records r WHERE r.object_type = 'deal' AND r.archived = 0 AND r.created_at >= ? ${ow} GROUP BY r.pipeline_id`).bind(m, ...ob),
    db.prepare(`SELECT json_extract(r.props, '$.motivo_de_cierre_perdido') AS motivo, COUNT(*) AS n FROM records r JOIN stages s ON s.id = r.stage_id
      WHERE r.object_type = 'deal' AND r.archived = 0 AND s.is_closed = 1 AND s.is_won = 0 AND r.close_date >= ? ${ow} GROUP BY motivo ORDER BY n DESC`).bind(m.slice(0, 10), ...ob),
    db.prepare(`SELECT SUM(CASE WHEN due_at < ? THEN 1 ELSE 0 END) AS overdue, SUM(CASE WHEN due_at >= ? AND due_at < ? THEN 1 ELSE 0 END) AS today, COUNT(*) AS open
      FROM activities WHERE type = 'task' AND archived = 0 AND status != 'COMPLETED' AND owner_id = ?`)
      .bind(...todayBounds(), ownerId ?? ctx.user.id),
  ]);
  return c.json({ month: m, open: open.results, won: won.results, created: created.results, lost: lost.results, tasks: tasks.results[0] });
});

// De quién son los números de Inicio: los perfiles que no ven todo, los suyos; el back office puede elegir los de una persona
// que atiende (pedido de Rodrigo del 20/11/2026).
function ownerInicio(user: User, q: string | undefined) {
  if (!restringido(user)) return q;
  // Marketing ve todos los negocios: los números de Inicio, de todos o de quien elija (los pedidos de /dashboard/vendedora no).
  if (esMarketing(user)) return q;
  return q && atiende(user).includes(Number(q)) ? q : 'me';
}

// Inicio de Ventas (forecast.ts): estimación de la semana y del mes, negocios y pedidos abiertos y producciones en curso. Como
// /dashboard: el perfil Ventas, siempre lo suyo.
api.get('/dashboard/vendedora', async (c) => {
  const ctx = c.get('ctx');
  const owner = esMarketing(ctx.user) ? 'me' : ownerInicio(ctx.user, c.req.query('owner')) ?? 'me';
  return c.json(await inicioVendedora(c.env.DB, owner === 'all' ? null : Number(owner === 'me' ? ctx.user.id : owner)));
});

// «EOS - KPIs» del Inicio comercial (eos.ts): estimación de los próximos 7 días, pedidos y ventas de los últimos 7 días, por
// unidad (Formas Shop y NoEstres). Como /dashboard/vendedora: Ventas, lo suyo (el back office, también lo de quienes atiende);
// administradores y Dirección, de quien elijan o de todo el equipo. Marketing y Producción no (no ven pedidos ni ventas).
// Sin `unidades`, las de la persona (equipo principal y extras); de todo el equipo, las dos.
api.get('/dashboard/eos', async (c) => {
  const ctx = c.get('ctx');
  if (esMarketing(ctx.user) || esOperaciones(ctx.user)) throw new HttpError(403, 'Los KPIs EOS son del Inicio comercial: no están en tu perfil.');
  // Gerencia (alcance.ts gerenciaDe; pedido de Rodrigo del 17/12/2026: «a los roles de gerencia, esto mismo debería darte la
  // info de todo tu equipo»): «equipo» son los números de toda la unidad que gerencia (los negocios de sus pipelines y los
  // pedidos de la unidad, lo mismo que ve y edita como suyo), y es lo que ve si no elige; también puede elegir a alguien de su
  // equipo. Dirección sigue eligiendo entre todo el equipo («all») o una persona.
  const gt = gerenciaDe(ctx.user);
  const q = c.req.query('owner') ?? (gt != null && !esDireccion(ctx.user) ? 'equipo' : undefined);
  const pedidas = (c.req.query('unidades') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (q === 'equipo') {
    if (gt == null) throw new HttpError(403, '«Todo mi equipo» es para quien tiene un equipo a cargo (Configuración → Usuarios → Gerencia de).');
    const deSuUnidad = UNIDADES_EOS.filter((k) => UNIDADES[k].team === gt);
    const unidades = pedidas.length ? deSuUnidad.filter((k) => pedidas.includes(k)) : deSuUnidad;
    const bloques = [];
    for (const u of unidades) bloques.push(await kpisEos(c.env.DB, null, u));
    return c.json({ owner: 'equipo', unidades: bloques });
  }
  const deSuEquipo = gt != null && !!q && /^\d+$/.test(q) && await esDeSuEquipo(c.env.DB, ctx.user, Number(q));
  const owner = esDireccion(ctx.user) ? q ?? 'me' : deSuEquipo ? q! : ownerInicio(ctx.user, q) ?? 'me';
  const ownerId = owner === 'all' ? null : Number(owner === 'me' ? ctx.user.id : owner);
  if (ownerId != null && !Number.isFinite(ownerId)) throw new HttpError(400, 'owner: id de usuario, «me», «equipo» o «all».');
  const persona = ownerId == null ? null : ownerId === ctx.user.id ? ctx.user
    : await c.env.DB.prepare('SELECT team_id, extra_teams FROM users WHERE id = ?').bind(ownerId).first<{ team_id: number | null; extra_teams: string | null }>();
  const suyas: UnidadEos[] = ownerId == null ? [...UNIDADES_EOS] : unidadesEosDe(persona);
  const unidades = pedidas.length ? suyas.filter((k) => pedidas.includes(k)) : suyas;
  const bloques = [];
  for (const u of unidades) bloques.push(await kpisEos(c.env.DB, ownerId, u));
  return c.json({ owner: ownerId ?? 'all', unidades: bloques });
});

// «EOS - KPIs» del Inicio de Producción (eosProduccion.ts): quien ve ese Inicio (Producción, Logística, admin y Dirección).
// `persona`: de quién son «los asignados a mí» (solo administradores y Dirección eligen; el resto, los suyos).
api.get('/dashboard/eos-produccion', async (c) => c.json(await kpisEosProduccion(c.env.DB, c.get('ctx'), { persona: c.req.query('persona') })));

// Inicio de Dirección (direccion.ts): solo para los usuarios con la marca «Dirección».
api.get('/dashboard/direccion', async (c) => c.json(await resumenDireccion(c.env.DB, c.get('ctx'), c.req.query())));
// Inicio de Producción (inicioprod.ts): pedidos, cumplimiento de lo pactado y tiempos de entrega. No se llama /produccion
// para no caer en la regla de Ventas de esa ruta: Dirección con perfil Ventas también lo ve.
api.get('/dashboard/pedidos', async (c) => c.json(await inicioProduccion(c.env.DB, c.get('ctx'), c.req.query())));

function todayBounds(): [string, string, string] {
  const start = new Date(); start.setUTCHours(3, 0, 0, 0);
  if (start.getTime() > Date.now()) start.setUTCDate(start.getUTCDate() - 1);
  const end = new Date(start.getTime() + 86_400_000);
  return [start.toISOString(), start.toISOString(), end.toISOString()];
}

// ---------- Vistas guardadas ----------

// Vistas guardadas: propias, compartidas con todos o con un equipo (como «Administrar lo que se comparte» de HubSpot).
// Las vistas guardadas son de cada lista (contactos, empresas, negocios, pedidos) y de Producción.
const tipoDeVista = (t: string) => (t === 'produccion' ? t : assertType(t));

api.get('/views/:type', async (c) => {
  const type = tipoDeVista(c.req.param('type'));
  const user = c.get('ctx').user;
  const [vistas, orden] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT * FROM views WHERE object_type = ?
      AND (shared = 1 OR user_id = ? OR team_id IN (SELECT value FROM json_each(?))) ORDER BY display_order, id`).bind(type, user.id, JSON.stringify([...teamsOf(user)])),
    c.env.DB.prepare('SELECT ids FROM view_order WHERE user_id = ? AND object_type = ?').bind(user.id, type),
  ]);
  // En el orden que eligió cada uno (arrastrando las pestañas); las vistas nuevas van al final.
  const ids = JSON.parse((orden.results[0] as { ids: string } | undefined)?.ids ?? '[]') as number[];
  const pos = (id: number) => { const i = ids.indexOf(id); return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  const rows = (vistas.results as Array<{ id: number; config: string }>).map((v, i) => ({ v, i }))
    .sort((a, b) => pos(a.v.id) - pos(b.v.id) || a.i - b.i).map(({ v }) => v);
  return c.json(rows.map((v) => ({ ...v, config: JSON.parse(v.config) })));
});

// El orden de las pestañas de vistas de quien lo pide: {ids: ['mine', 3, 'all', 1, 2]}. «all» (Todos) y «mine» (Míos)
// también se mueven; la primera pestaña es la que se abre al entrar a la lista.
api.put('/views/:type/orden', async (c) => {
  const type = tipoDeVista(c.req.param('type'));
  const b = await c.req.json<{ ids?: unknown }>();
  if (!Array.isArray(b.ids) || !b.ids.every((x) => Number.isInteger(x) || x === 'all' || x === 'mine')) throw new HttpError(400, 'Falta ids: la lista de vistas en orden.');
  await c.env.DB.prepare(`INSERT INTO view_order (user_id, object_type, ids, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, object_type) DO UPDATE SET ids = excluded.ids, updated_at = excluded.updated_at`)
    .bind(c.get('ctx').user.id, type, JSON.stringify(b.ids.slice(0, 200)), new Date().toISOString()).run();
  return c.json({ ok: true });
});

// «Todos» y «Míos» como los guardó cada uno (pedido de Rodrigo del 10/12/2026): «Guardar» parado en esas pestañas guarda
// lo que se ve (filtros, búsqueda, columnas, orden…) solo para quien guarda; no crea una vista nueva. Sin nada guardado se
// abren como vienen. Borrarlo las vuelve a como vienen.
type FilaDefecto = { object_type: string; tab: string; config: string };
function defectosPorTipo(filas: FilaDefecto[]) {
  const r: Record<string, Record<string, unknown>> = {};
  for (const f of filas) { try { (r[f.object_type] ??= {})[f.tab] = JSON.parse(f.config); } catch { /* config rota: como viene */ } }
  return r;
}
const pestanaFija = (t: string) => {
  if (t !== 'all' && t !== 'mine') throw new HttpError(400, 'La pestaña es «all» (Todos) o «mine» (Míos).');
  return t;
};
api.get('/views/:type/defecto', async (c) => {
  const type = tipoDeVista(c.req.param('type'));
  const { results } = await c.env.DB.prepare('SELECT object_type, tab, config FROM view_defaults WHERE user_id = ? AND object_type = ?')
    .bind(c.get('ctx').user.id, type).all<FilaDefecto>();
  const d = defectosPorTipo(results)[type] ?? {};
  return c.json({ all: d.all ?? null, mine: d.mine ?? null });
});
api.put('/views/:type/defecto/:tab', async (c) => {
  const type = tipoDeVista(c.req.param('type'));
  const tab = pestanaFija(c.req.param('tab'));
  const b = await c.req.json<{ config?: unknown }>();
  if (!b.config || typeof b.config !== 'object' || Array.isArray(b.config)) throw new HttpError(400, 'Falta config: lo que se guarda de la pestaña.');
  const config = JSON.stringify(b.config);
  if (config.length > 20_000) throw new HttpError(400, 'La configuración es demasiado grande.');
  await c.env.DB.prepare(`INSERT INTO view_defaults (user_id, object_type, tab, config, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, object_type, tab) DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at`)
    .bind(c.get('ctx').user.id, type, tab, config, new Date().toISOString()).run();
  return c.json({ ok: true, tab, config: b.config });
});
api.delete('/views/:type/defecto/:tab', async (c) => {
  const type = tipoDeVista(c.req.param('type'));
  const tab = pestanaFija(c.req.param('tab'));
  await c.env.DB.prepare('DELETE FROM view_defaults WHERE user_id = ? AND object_type = ? AND tab = ?').bind(c.get('ctx').user.id, type, tab).run();
  return c.json({ ok: true });
});

api.post('/views/:type', async (c) => {
  const type = tipoDeVista(c.req.param('type'));
  const b = await c.req.json<{ name: string; shared?: boolean; team_id?: number | null; config: unknown }>();
  if (!b.name?.trim()) throw new HttpError(400, 'Falta el nombre de la vista.');
  const row = await c.env.DB.prepare('INSERT INTO views (object_type, name, user_id, shared, team_id, config) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
    .bind(type, b.name.trim(), c.get('ctx').user.id, b.shared ? 1 : 0, b.shared ? null : b.team_id ?? null, JSON.stringify(b.config ?? {})).first();
  return c.json(row, 201);
});

api.patch('/views/:type/:id', async (c) => {
  const b = await c.req.json<{ name?: string; shared?: boolean; team_id?: number | null; config?: unknown }>();
  const ctx = c.get('ctx');
  const cur = await c.env.DB.prepare('SELECT * FROM views WHERE id = ?').bind(Number(c.req.param('id'))).first<{ user_id: number; name: string; shared: number; team_id: number | null; config: string }>();
  if (!cur) throw new HttpError(404, 'No existe la vista.');
  if (cur.user_id !== ctx.user.id && ctx.user.role !== 'admin') throw new HttpError(403, 'Solo quien creó la vista la puede cambiar.');
  const shared = b.shared === undefined ? cur.shared : b.shared ? 1 : 0;
  const team = shared ? null : b.team_id === undefined ? cur.team_id : b.team_id;
  await c.env.DB.prepare('UPDATE views SET name = ?, shared = ?, team_id = ?, config = ? WHERE id = ?')
    .bind(b.name?.trim() || cur.name, shared, team, b.config ? JSON.stringify(b.config) : cur.config, Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

api.delete('/views/:type/:id', async (c) => {
  const ctx = c.get('ctx');
  await c.env.DB.prepare('DELETE FROM views WHERE id = ? AND (user_id = ? OR ? = 1)').bind(Number(c.req.param('id')), ctx.user.id, ctx.user.role === 'admin' ? 1 : 0).run();
  return c.json({ ok: true });
});

// ---------- Importar y exportar ----------

api.post('/import/:type', async (c) => {
  const ctx: Ctx = { ...c.get('ctx'), source: 'import' };
  canWrite(ctx);
  const type = assertType(c.req.param('type'));
  // Importar pedidos es crearlos (importar.ts no actualiza pedidos): los pedidos vienen de Finnegans (pedidosAMano.ts).
  if (type === 'order') await assertCrearPedido(c.env.DB, ctx);
  return c.json(await importarFilas(c.env.DB, ctx, type, await c.req.json<CuerpoImportacion>()));
});

// Exportar a CSV con los filtros de la lista. Sale como se lee en pantalla: nombre del propietario, de la etapa y del
// pipeline, la etiqueta de cada opción y la empresa asociada (no los números internos).
api.get('/export/:type', async (c) => {
  const type = assertType(c.req.param('type'));
  const params = parseSearch(c.req.query());
  const cols = (c.req.query('columns') ?? '').split(',').filter(Boolean);
  const db = c.env.DB;
  const meta = new Meta(db);
  const props = await meta.properties(type);
  const pipelines = await meta.pipelines();
  const users = new Map((await db.prepare('SELECT id, name FROM users').all<{ id: number; name: string }>()).results.map((u) => [String(u.id), u.name]));
  const stages = new Map(pipelines.flatMap((p) => p.stages.map((st) => [st.id, st.label] as const)));
  const pipeNames = new Map(pipelines.map((p) => [p.id, p.label]));
  const columns = cols.length ? cols : props.filter((p) => !p.read_only).map((p) => p.name);
  const label = (n: string) => (n === '__company' ? 'Empresa' : props.find((p) => p.name === n)?.label ?? n);
  const show = (n: string, v: unknown) => {
    if (v == null || v === '') return '';
    if (type === 'deal' && n === 'dealstage') return stages.get(String(v)) ?? v;
    if (type === 'deal' && n === 'pipeline') return pipeNames.get(String(v)) ?? v;
    const d = props.find((p) => p.name === n);
    if (d?.type === 'owner') return users.get(String(v)) ?? v;
    // «Propietarios anteriores»: ids de usuarios separados por «;» → sus nombres (propietarios.ts).
    if (n === PROP_ANTERIORES) return String(v).split(';').map((x) => users.get(x) ?? x).join('; ');
    if (d?.type === 'bool') return v === true || v === 'true' ? 'Sí' : 'No';
    if (d?.type === 'enum') return d.options.find((o) => o.value === String(v))?.label ?? v;
    if (d?.type === 'multienum') return String(v).split(';').map((x) => d.options.find((o) => o.value === x)?.label ?? x).join('; ');
    return v;
  };
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [['ID', ...columns.map(label)].map(esc).join(',')];
  for (let offset = 0; offset < 20000; offset += 500) {
    const page = await searchRecords(db, c.get('ctx'), type, { ...params, limit: 500, offset });
    // Empresa principal de cada registro de la página, en una sola consulta.
    const companies = new Map<number, string>();
    if (columns.includes('__company') && page.results.length) {
      const { results } = await db.prepare(`SELECT a.from_id, r.name FROM associations a JOIN records r ON r.id = a.to_id AND r.archived = 0
        WHERE a.from_id IN (SELECT value FROM json_each(?)) AND a.to_type = 'company' ORDER BY a.is_primary DESC`).bind(JSON.stringify(page.results.map((r) => r.id))).all<{ from_id: number; name: string }>();
      for (const r of results) if (!companies.has(r.from_id)) companies.set(r.from_id, r.name);
    }
    for (const r of page.results) lines.push([r.id, ...columns.map((k) => (k === '__company' ? companies.get(r.id) ?? '' : show(k, r.props[k])))].map(esc).join(','));
    if (page.results.length < 500) break;
  }
  return new Response('\ufeff' + lines.join('\n'), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${type}s-${now().slice(0, 10)}.csv"` },
  });
});

// ---------- Archivos (factura de Finnegans, remito de ClickUp) ----------

// Datos para facturar de un negocio: lo que falta y lo que conviene saber antes de que llegue a administración.
api.get('/records/deal/:id/facturar', async (c) => c.json(await datosParaFacturar(c.env.DB, Number(c.req.param('id')))));

// Facturar un pedido desde el Hub con un agente (facturacion.ts, docs/FACTURACION.md): el recuadro «Facturación» del pedido.
api.get('/records/order/:id/facturacion', async (c) => c.json(await facturacionDelPedido(c.env, c.get('ctx'), Number(c.req.param('id')))));
// Cada paso que deja trabajo para el agente lo despierta (facturacionDisparo.ts), sin demorar la respuesta.
const despertar = (c: { env: Env; executionCtx: { waitUntil(p: Promise<unknown>): void } }) => c.executionCtx.waitUntil(despertarAgente(c.env, 'evento').catch((e) => console.error((e as Error).message)));
api.post('/records/order/:id/facturacion', async (c) => { const r = await pedirFactura(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json().catch(() => ({}))); despertar(c); return c.json(r, 201); });
api.post('/facturaciones/:id/responder', async (c) => { const r = await responder(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json()); despertar(c); return c.json(r); });
api.post('/facturaciones/:id/cambios', async (c) => { const r = await pedirCambios(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json()); despertar(c); return c.json(r); });
api.post('/facturaciones/:id/aprobar', async (c) => { const r = await aprobar(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json()); despertar(c); return c.json(r); });
api.post('/facturaciones/:id/urgente', async (c) => c.json(await pedirUrgente(c.env, c.get('ctx'), Number(c.req.param('id')))));
api.post('/facturaciones/:id/mail-enviado', async (c) => c.json(await confirmarMail(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json().catch(() => ({})))));
api.post('/facturaciones/:id/cancelar', async (c) => c.json(await cancelar(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json().catch(() => ({})))));
api.get('/facturacion/config', async (c) => c.json({ ...(await facturacionConfig(c.env.DB)), disparo: await estadoDisparo(c.env) }));
// «Probar el agente» de Configuración: lo despierta ahora aunque no haya nada (superadmins).
api.post('/facturacion/despertar', async (c) => {
  const ctx = c.get('ctx');
  if (!esSuperadmin(c.env, ctx.realUser ?? ctx.user)) throw new HttpError(403, 'Solo un superadmin prueba el agente de facturación.');
  return c.json(await despertarAgente(c.env, 'prueba'));
});
api.put('/facturacion/config', async (c) => c.json(await guardarFacturacionConfig(c.env, c.get('ctx'), await c.req.json())));
// Trabas conocidas del agente de facturación (10/12/2026): las ven el agente, los administradores y quienes aprueban; las
// cargan y cambian quienes aprueban facturas. ?todas=1 incluye las desactivadas.
// Bloqueos que dejan facturas «en espera» (15/12/2026): los ven el agente, los administradores y quienes aprueban; al
// marcarlo resuelto, las solicitudes que lo esperaban siguen solas (despierta al agente). ?todos=1 incluye los resueltos.
// Bandeja «Facturación» (15/12/2026): todas las facturas en curso con quién tiene la pelota, el número del menú y aprobar en lote.
api.get('/facturacion/bandeja', async (c) => c.json(await bandejaFacturacion(c.env, c.get('ctx'), { desde: c.req.query('desde'), hasta: c.req.query('hasta') })));
api.get('/facturacion/bandeja/cuantos', async (c) => c.json(await bandejaCuantos(c.env, c.get('ctx'))));
api.post('/facturacion/aprobar-lote', async (c) => { const r = await aprobarLote(c.env, c.get('ctx'), await c.req.json()); despertar(c); return c.json(r); });
api.get('/facturacion/bloqueos', async (c) => c.json(await listarBloqueos(c.env, c.get('ctx'), c.req.query('todos') === '1')));
api.post('/facturacion/bloqueos/:id/resolver', async (c) => { const r = await resolverBloqueo(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json().catch(() => ({}))); despertar(c); return c.json(r); });
api.get('/facturacion/trabas', async (c) => c.json(await listarTrabas(c.env, c.get('ctx'), c.req.query('todas') === '1')));
api.post('/facturacion/trabas', async (c) => c.json(await crearTraba(c.env, c.get('ctx'), await c.req.json()), 201));
api.patch('/facturacion/trabas/:id', async (c) => c.json(await editarTraba(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));

api.get('/records/:type/:id/files', async (c) => {
  const id = Number(c.req.param('id'));
  if (c.req.param('type') === 'order') {
    const rec = await registroVisible(c, id);
    await clickupRemitos(c.env, id, JSON.parse(rec.props)).catch((e) => console.error((e as Error).message));
  }
  const { results } = await c.env.DB.prepare(`SELECT id, kind, name, mime, size, source, meta, created_at, data IS NOT NULL AS has_data
    FROM files WHERE record_id = ? ORDER BY kind, created_at`).bind(id).all<{ kind: string; meta: string; has_data: number; source: string; created_at: string }>();
  return c.json(results.map((f) => ({ ...f, meta: JSON.parse(f.meta || '{}'), ready: !!f.has_data || f.source === 'clickup',
    ...(f.kind === 'factura' && f.source === 'finnegans' ? { pdf: estadoPdf(f) } : {}) })));
});

// Productos del pedido (de Finnegans): cantidad, precio y la ficha de cada producto con su foto.
api.get('/records/order/:id/products', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  if (rec.object_type !== 'order') throw new HttpError(404, 'No es un pedido.');
  return c.json(await orderProducts(c.env, rec.id, JSON.parse(rec.props), { refresh: c.req.query('refresh') === '1' }));
});

// Cambiar la foto de un producto solo en este pedido (fotoSubida) y volver a la original (DELETE). `task`: el artículo de Producción
// (`clickup_task` del producto). Los mismos permisos que cargarle el logo o el boceto.
api.on(['POST', 'DELETE'], '/records/order/:id/productos/:task/foto', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const rec = await registroVisible(c, Number(c.req.param('id')), 'order');
  return c.json(await fotoDeProducto(c.env, ctx, rec.id, c.req.param('task'), c.req.method === 'POST' ? await fotoSubida(c) : null));
});

// La lista de Pedidos con sus productos abajo (pedidosprod.ts, pedido de Rodrigo del 17/11/2026): de cada pedido de la
// página, sus productos con foto, estado simplificado, quién los tiene en Producción y la fecha real. También para el
// perfil Ventas (de sus pedidos): no va por /produccion. Solo los pedidos que quien pide puede ver.
api.get('/pedidos/articulos', async (c) => {
  const ids = [...new Set(String(c.req.query('ids') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
  const visibles = await idsVisibles(c.env.DB, c.get('ctx').user, ids);
  const suyos = ids.filter((id) => visibles.has(id));
  // También factura, remito, bocetos y conversación de cada uno, para la columna «Cobro y papeles» de la lista.
  const [pedidos, adjuntos] = await Promise.all([produccionDePedidos(c.env.DB, suyos), c.req.query('adjuntos') === '1' ? adjuntosDePedidos(c.env.DB, suyos) : {}]);
  return c.json({ pedidos, adjuntos });
});

// Los pedidos de la vendedora que pasaron a «Listo para entregar» o «Entregado» desde `desde` (festejos.ts): Chispín los festeja.
// Control 1 a 1 de los pedidos contra Finnegans (controlFin.ts): ver un período, y enlazar o traer los que se elijan. Administradores.
api.get('/pedidos/control', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await controlPedidos(c.env, { desde: c.req.query('desde'), hasta: c.req.query('hasta') }));
});
api.post('/pedidos/control', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  canWrite(ctx);
  return c.json(await aplicarControl(c.env, ctx, await c.req.json()));
});
api.get('/pedidos/festejos', async (c) => c.json({ pedidos: await festejosDePedidos(c.env.DB, c.get('ctx').user.id, c.req.query('desde')) }));

api.get('/festejos/cierres', async (c) => c.json({ pendientes: await cierresPendientes(c.env.DB, c.get('ctx')) }));
api.post('/festejos/cierres/siguiente', async (c) => c.json({ cierre: await siguienteCierre(c.env.DB, c.get('ctx')) }));
api.post('/festejos/cierres/terminar', async (c) => {
  await terminarCierre(c.env.DB, c.get('ctx'), await c.req.json());
  return c.json({ ok: true });
});

// La razón social con que se factura un pedido (razones.ts): la del pedido o la del pedido de un negocio, y las de una empresa.
api.get('/records/:type/:id/razon-social', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  return c.json(await razonSocialDe(c.env.DB, rec.object_type, rec.id));
});
// Resolver la razón social de un pedido sin empresa: {accion: 'crear' | 'asignar' | 'crear_con_nombre', company_id?, name?}.
api.post('/records/order/:id/razon-social', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const rec = await registroVisible(c, Number(c.req.param('id')));
  if (rec.object_type !== 'order') throw new HttpError(404, 'No es un pedido.');
  return c.json(await asignarRazon(c.env.DB, ctx, rec.id, await c.req.json()));
});

// «Sincronizar ahora» (sincroPedido.ts): el pago, el saldo, lo por facturar, las facturas y el remito de un pedido, leídos de Finnegans
// en el momento. Cualquiera que vea el pedido y no sea de solo lectura; un pedido, una vez cada 5 minutos (y hasta 30 por hora).
api.post('/records/order/:id/sincronizar', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const rec = await registroVisible(c, Number(c.req.param('id')));
  if (rec.object_type !== 'order') throw new HttpError(404, 'No es un pedido.');
  return c.json(await sincronizarPedido(c.env, ctx, rec.id));
});
// Los pedidos eliminados en Finnegans que esperan una decisión, y resolver uno: { accion: 'pasar' | 'anular' } (eliminadosFin.ts).
// Producción y administradores.
api.get('/pedidos-eliminados', async (c) => c.json(await listaEliminados(c.env.DB, c.get('ctx'))));
api.post('/records/order/:id/eliminado', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const rec = await registroVisible(c, Number(c.req.param('id')));
  if (rec.object_type !== 'order') throw new HttpError(404, 'No es un pedido.');
  const b = await c.req.json<{ accion?: unknown }>();
  return c.json(await resolverEliminado(c.env, ctx, rec.id, b.accion));
});
// La última sincronización del pedido y cuándo se puede de nuevo (para el botón).
api.get('/records/order/:id/sincronizar', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const r = await c.env.DB.prepare('SELECT at, resultado FROM pedido_sincro WHERE record_id = ?').bind(rec.id).first<{ at: string; resultado: string | null }>();
  return c.json({ ultima: r ? { at: r.at, ...JSON.parse(r.resultado || '{}') } : null, proximo: await proximaSincro(c.env.DB, rec.id) });
});

// Un administrador cambia el tipo de un renglón del pedido: producto o servicio (servicios.ts). El estado del pedido se
// vuelve a calcular en el momento.
api.put('/records/order/:id/products/tipo', async (c) => {
  const rec = await getRow(c.env.DB, Number(c.req.param('id')));
  if (rec.object_type !== 'order') throw new HttpError(404, 'No es un pedido.');
  const b = await c.req.json<{ code?: string; tipo?: string }>();
  const out = await cambiarTipo(c.env.DB, c.get('ctx').user, rec.id, String(b.code ?? ''), String(b.tipo ?? ''));
  await recalcularPorServicios(c.env, { ...c.get('ctx'), sourceDetail: 'Cambio de producto a servicio (o al revés)' }, rec.id, String(JSON.parse(rec.props).url_clickup ?? '').match(/\/t\/([A-Za-z0-9]+)/)?.[1]);
  return c.json(out);
});

// El tipo de cliente (tipoCliente.ts, docs/TIPO-DE-CLIENTE.md). Lo ve quien ve el pedido; lo corrige quien lo puede cambiar, menos Producción,
// Logística y Depósito.
const dejaTipo = async (c: Parameters<typeof puedeOc>[0], rec: Parameters<typeof puedeOc>[1]) => !esOperaciones(c.get('ctx').user) && dejaCargarOc(c, rec);
api.get('/records/order/:id/tipo-cliente', async (c) => {
  const rec = await pedidoDeOc(c, Number(c.req.param('id')));
  return c.json(await verTipo(c.env.DB, c.get('ctx').user, rec.id, await dejaTipo(c, rec)));
});
api.put('/records/order/:id/tipo-cliente', async (c) => {
  const rec = await pedidoDeOc(c, Number(c.req.param('id')));
  await puedeOc(c, rec);
  if (!(await dejaTipo(c, rec))) throw new HttpError(403, 'El tipo de cliente lo corrige quien tiene el pedido, su back office o un administrador.');
  await corregirTipo(c.env.DB, c.get('ctx'), rec.id, await c.req.json(), async (id) => {
    // Alcanza con verla en el listado: el caso típico es la empresa de otra comercial.
    if (!veListadoEmpresas(c.get('ctx').user)) return empresaVisible(c, id);
    return getRow(c.env.DB, id, 'company').then((e) => { if (e.archived) throw new HttpError(404, 'Esa empresa está borrada.'); });
  });
  return c.json(await verTipo(c.env.DB, c.get('ctx').user, rec.id, true));
});

// La orden de compra del cliente (ocCliente.ts). La ve quien ve el pedido; la carga y la cambia quien puede cambiar ese pedido:
// Ventas, los suyos; Producción y Logística, todos; Marketing y «Solo mira», no.
const puedeOc = async (c: Parameters<typeof soloLoSuyoVentas>[0], rec: Parameters<typeof soloLoSuyoVentas>[1]) => {
  canWrite(c.get('ctx'));
  await soloLoSuyoVentas(c, rec);
};
const dejaCargarOc = (c: Parameters<typeof puedeOc>[0], rec: Parameters<typeof puedeOc>[1]) =>
  puedeOc(c, rec).then(() => true, (e: Error) => { if (e instanceof HttpError) return false; throw e; });
const pedidoDeOc = async (c: Parameters<typeof registroVisible>[0], id: number) => {
  const rec = await registroVisible(c, id);
  if (rec.object_type !== 'order') throw new HttpError(404, 'No es un pedido.');
  return rec;
};
api.get('/records/order/:id/oc-cliente', async (c) => {
  const rec = await pedidoDeOc(c, Number(c.req.param('id')));
  return c.json({ ocs: await ocsDelPedido(c.env.DB, rec.id), puede_cargar: await dejaCargarOc(c, rec) });
});
// Un formulario con `archivo` (la pantalla) o JSON con `adjunto_id` (uno de la conversación) o base64 o url (el conector).
api.post('/records/order/:id/oc-cliente', async (c) => {
  const rec = await pedidoDeOc(c, Number(c.req.param('id')));
  await puedeOc(c, rec);
  let b: Parameters<typeof cargarOc>[3];
  if ((c.req.header('content-type') ?? '').includes('multipart/form-data')) {
    const fd = await c.req.formData();
    const archivo = fd.get('archivo');
    if (!(archivo instanceof File)) throw new HttpError(400, 'Falta el archivo de la orden de compra.');
    b = { archivo, reemplaza: Number(fd.get('reemplaza')) || null };
  } else {
    const j = await c.req.json<{ adjunto_id?: number; numero?: string | null; reemplaza?: number; base64?: string; url?: string; nombre?: string; tipo?: string }>().catch(() => ({} as Record<string, undefined>));
    b = { numero: j.numero, reemplaza: Number(j.reemplaza) || null, ...(j.adjunto_id ? { adjuntoId: Number(j.adjunto_id) } : { archivo: await archivoDeJson(j) }) };
  }
  return c.json({ ocs: await cargarOc(c.env, c.get('ctx'), rec.id, b), puede_cargar: true }, 201);
});
api.patch('/oc-cliente/:id', async (c) => {
  const f = await filaOc(c.env.DB, Number(c.req.param('id')));
  await puedeOc(c, await pedidoDeOc(c, f.record_id));
  return c.json({ ocs: await numerarOc(c.env.DB, f, (await c.req.json<{ numero?: string | null }>()).numero), puede_cargar: true });
});
api.delete('/oc-cliente/:id', async (c) => {
  const f = await filaOc(c.env.DB, Number(c.req.param('id')));
  await puedeOc(c, await pedidoDeOc(c, f.record_id));
  return c.json({ ocs: await quitarOc(c.env.DB, c.get('ctx'), f), puede_cargar: true });
});
api.get('/oc-cliente/:id/archivo', async (c) => {
  const f = await filaOc(c.env.DB, Number(c.req.param('id')));
  await pedidoDeOc(c, f.record_id);
  return servirOc(c.env, f, c.req.query('descargar') === '1');
});
// «No» en «¿Es la orden de compra del cliente?»: no se vuelve a preguntar por ese archivo.
api.put('/records/order/:id/conversacion/adjuntos/:adjunto/no-es-oc', async (c) => {
  const rec = await pedidoDeOc(c, Number(c.req.param('id')));
  await puedeOc(c, rec);
  await c.env.DB.prepare('UPDATE mensaje_adjuntos SET no_es_oc = 1 WHERE id = ? AND record_id = ?').bind(Number(c.req.param('adjunto')), rec.id).run();
  return c.json({ ok: true });
});

// NP del proveedor (npproveedor.ts): el general del pedido y el de cada producto. Lo ve quien ve el pedido; lo carga quien
// puede escribir en él, menos Marketing y Depósito.
api.get('/records/order/:id/np', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  if (rec.object_type !== 'order') throw new HttpError(404, 'No es un pedido.');
  return c.json({ ...(await npDelPedido(c.env.DB, rec.id)), puede_cargar: puedeCargarNp(c.get('ctx').user) });
});
// {general?: NP | null, productos?: {clave: NP | null}}: lo que no se manda queda como está; null o vacío lo saca.
api.put('/records/order/:id/np', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const rec = await registroVisible(c, Number(c.req.param('id')));
  if (rec.object_type !== 'order') throw new HttpError(404, 'No es un pedido.');
  return c.json({ ...(await guardarNp(c.env.DB, ctx, rec.id, await c.req.json())), puede_cargar: true });
});

// «Volver a buscar» el PDF de la factura (facturaPdf.ts): cualquiera que vea el pedido y no sea de solo lectura.
api.post('/records/order/:id/factura-pdf', async (c) => {
  canWrite(c.get('ctx'));
  const rec = await registroVisible(c, Number(c.req.param('id')));
  if (rec.object_type !== 'order') throw new HttpError(404, 'No es un pedido.');
  const { file_id } = await c.req.json<{ file_id?: number }>().catch(() => ({ file_id: undefined }));
  return c.json(await pedirPdf(c.env, rec.id, file_id ? Number(file_id) : undefined));
});

// Abrir un archivo: el PDF guardado, o el remito traído de ClickUp en el momento (los links de ClickUp vencen).
api.get('/files/:id', async (c) => {
  const f = await c.env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(Number(c.req.param('id'))).first<{ name: string; mime: string | null; source: string; source_ref: string; data: ArrayBuffer | null; record_id: number }>();
  if (!f) throw new HttpError(404, 'No existe el archivo.');
  await registroVisible(c, f.record_id);
  const disposition = `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`;
  // D1 devuelve los BLOB como lista de números: se pasan a bytes.
  if (f.data) return new Response(f.data instanceof ArrayBuffer ? f.data : new Uint8Array(f.data as unknown as number[]), { headers: { 'content-type': f.mime ?? 'application/octet-stream', 'content-disposition': disposition, 'cache-control': 'private, max-age=3600' } });
  if (f.source === 'clickup') {
    const [task, att] = f.source_ref.split(':');
    const a = await clickupAttachment(c.env, task, att);
    if (!a) throw new HttpError(502, 'ClickUp no devolvió el archivo. Abrilo desde el PDV en ClickUp.');
    return new Response(a.body, { headers: { 'content-type': a.type, 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(a.name)}` } });
  }
  throw new HttpError(404, 'El PDF de la factura todavía no está en el Hub. Desde el pedido, «Volver a buscar» lo pide de nuevo a Finnegans.');
});

// ---------- Direcciones de entrega del pedido (direcciones.ts) ----------

// Las direcciones, los productos y cuánto de cada uno va a cada dirección (y cuánto falta repartir).
api.get('/records/order/:id/direcciones', async (c) => c.json(await direccionesDe(c.env, Number(c.req.param('id')))));
// Se guardan todas de una vez. Las elegidas de Google se validan acá contra Google Maps.
api.put('/records/order/:id/direcciones', async (c) => {
  canWrite(c.get('ctx'));
  return c.json(await guardarDirecciones(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json<GuardarInput>()));
});
// Lo que sugiere Google Maps mientras se escribe la dirección (la clave de Google queda en el servidor).
api.get('/maps/sugerencias', async (c) => {
  if (!mapsConfigurado(c.env)) return c.json({ maps: false, sugerencias: [] });
  return c.json({ maps: true, sugerencias: await sugerencias(c.env, c.req.query('q') ?? '', c.req.query('sesion')) });
});

// ---------- Remitos y estado de entrega (remitos.ts) ----------

// Los remitos del pedido (de ClickUp, del CRM y del chofer), lo que se entregó y lo que falta. Los que todavía no se
// leyeron se leen de fondo (como mucho 2 por vez).
api.get('/records/order/:id/remitos', async (c) => {
  const id = Number(c.req.param('id'));
  await registroVisible(c, id, 'order');
  // Perfil Ventas: solo los remitos de este pedido (no los «puede ser de este» de otros pedidos, que revisa Logística).
  // Y solo los de entrega: los internos (retiros, egresos, encargos) son de Producción y Logística.
  const remitos = (await remitosDelPedido(c.env.DB, id)).filter((r) => !esVentas(c.get('ctx').user) || (r.tipo === 'entrega' && (r.record_id === id || (r.pedidos ?? []).some((p) => p.id === id))));
  const sinLeer = remitos.filter((r) => r.estado === 'sin_leer' && r.record_id === id).slice(0, 2);
  if (sinLeer.length && c.env.ANTHROPIC_API_KEY) {
    c.executionCtx.waitUntil((async () => { const b = Budget.of(c.env); for (const r of sinLeer) await leerRemito(c.env, r.id, { budget: b }).catch((e) => console.error('remito', r.id, (e as Error).message)); })());
  }
  // Se recalcula (y se guarda si cambió): así el estado del pedido, que usan el filtro «Faltan entregas» y las tarjetas,
  // se pone al día cuando cambia cómo se cuenta, sin esperar un remito nuevo.
  return c.json({ remitos, entrega: await recalcularEntrega(c.env, id), puede_finalizar: puedeFinalizar(c.get('ctx')), lector: !!c.env.ANTHROPIC_API_KEY });
});
// Subir un remito al pedido (foto o PDF, formulario con «archivo»): se guarda y se lee en el momento.
api.post('/records/order/:id/remitos', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const id = Number(c.req.param('id'));
  const form = await c.req.formData();
  const archivo = form.get('archivo');
  if (!(archivo instanceof File)) throw new HttpError(400, 'Falta el archivo del remito.');
  // «Interno» (un remito de un proveedor o de un impresor, uno de traslado): no se lee y no cuenta para la entrega. Ventas
  // sube solo los de entrega.
  const interno = form.get('tipo') === 'interno' && !esVentas(ctx.user);
  const { id: rid } = await guardarRemito(c.env, ctx, { recordId: id, origen: 'crm', bytes: await archivo.arrayBuffer(), mime: archivo.type || 'application/octet-stream', nombre: archivo.name,
    tipo: interno ? 'interno' : 'entrega', pedidos: interno ? [id] : [] });
  const r = interno ? await remitoPorId(c.env.DB, rid) : await leerRemito(c.env, rid, { ctx });
  return c.json({ remito: remitoPublico(r, (await itemsDe(c.env.DB, [rid])).get(rid)), entrega: await calcularEntrega(c.env.DB, id) }, 201);
});
// Logística corrige si un remito es de entrega (al cliente) o interno (proveedor, impresor, traslado).
api.patch('/remitos/:id/tipo', async (c) => {
  const r = await cambiarTipoRemito(c.env, c.get('ctx'), Number(c.req.param('id')), (await c.req.json<{ tipo?: string }>()).tipo);
  return c.json({ remito: remitoPublico(r, (await itemsDe(c.env.DB, [r.id])).get(r.id)) });
});
api.get('/remitos/:id/archivo', async (c) => {
  const id = Number(c.req.param('id'));
  // Perfil Ventas: el remito de entrega de alguno de sus pedidos (el principal o los otros del mismo remito).
  if (esVentas(c.get('ctx').user)) {
    const t = await c.env.DB.prepare('SELECT tipo FROM remitos WHERE id = ?').bind(id).first<{ tipo: string }>();
    if (t?.tipo === 'interno') throw new HttpError(403, 'Es un remito interno: lo ven Producción y Logística.');
    const { results } = await c.env.DB.prepare('SELECT record_id FROM remitos WHERE id = ?1 AND record_id IS NOT NULL UNION SELECT record_id FROM remito_pedidos WHERE remito_id = ?1')
      .bind(id).all<{ record_id: number }>();
    if (!(await idsVisibles(c.env.DB, c.get('ctx').user, results.map((r) => r.record_id))).size) throw new HttpError(403, 'Este remito es de pedidos de otra vendedora.', { ajeno: true });
  }
  const a = await archivoDeRemito(c.env, id);
  if (!a) throw new HttpError(404, 'No se pudo traer el archivo del remito (si es de ClickUp, abrilo desde el PDV).');
  // ?descargar=1: se baja como archivo (para mandárselo al cliente); si no, se abre en el navegador.
  const como = c.req.query('descargar') ? 'attachment' : 'inline';
  return new Response(a.bytes, { headers: { 'content-type': a.mime, 'content-disposition': `${como}; filename*=UTF-8''${encodeURIComponent(a.nombre)}`, 'cache-control': 'private, max-age=3600' } });
});
// Revisión: asignarlo a un pedido, confirmarlo (cuenta para la entrega), descartarlo o leerlo de nuevo.
api.post('/remitos/:id/revisar', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const r = await revisarRemito(c.env, ctx, Number(c.req.param('id')), await c.req.json());
  return c.json(remitoPublico(r, (await itemsDe(c.env.DB, [r.id])).get(r.id)));
});
// La bandeja de Logística: lo que no se pudo adjuntar solo o no se pudo leer.
api.get('/remitos/revisar', async (c) => c.json({ remitos: await remitosParaRevisar(c.env.DB), lector: !!c.env.ANTHROPIC_API_KEY }));
// Los que ya revisó una persona, para ver qué se hizo y corregirlo.
api.get('/remitos/revisados', async (c) => c.json({ remitos: await remitosRevisados(c.env.DB) }));
api.get('/remitos/revisar/cuantos', async (c) => {
  const r = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM remitos WHERE estado = 'revisar' OR (estado = 'sin_leer' AND intentos >= 1)").first<{ n: number }>();
  return c.json({ total: r?.n ?? 0 });
});
// Asignar a mano un renglón de los remitos (que no se reconoció como producto del pedido) a uno o más productos, con la
// cantidad de cada uno: { clave, lineas: [{ i, cantidad }] }. Con lineas vacío, deshace la asignación.
api.post('/records/order/:id/entrega/asignar', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const b = await c.req.json<{ clave?: string; lineas?: Array<{ i: number; cantidad: number }> }>();
  if (!b.clave) throw new HttpError(400, 'Falta qué renglón del remito.');
  return c.json(await asignarRenglon(c.env, ctx, Number(c.req.param('id')), b.clave, Array.isArray(b.lineas) ? b.lineas : []));
});
// Finalizar la entrega con faltante (Logística o un administrador), con el motivo; DELETE la vuelve a abrir.
api.post('/records/order/:id/entrega/finalizar', async (c) => {
  const { motivo } = await c.req.json<{ motivo?: string }>();
  return c.json(await finalizarEntrega(c.env, c.get('ctx'), Number(c.req.param('id')), String(motivo ?? '')));
});
api.delete('/records/order/:id/entrega/finalizar', async (c) => c.json(await finalizarEntrega(c.env, c.get('ctx'), Number(c.req.param('id')), null)));

// Links de los choferes (tokens tipo «chofer», que solo sirven para la app de remitos). Los manejan Logística y los
// administradores, que los pueden volver a copiar mientras estén activos. Cada link tiene además su código de 8 números
// (pedido de Rodrigo del 13/11/2026): el chofer lo escribe una vez en la app y queda guardado en el celular
// (/hooks/chofer/api/entrar). Ni el link ni el código vienen en la lista: se ven con «Ver código».
const linkChofer = (url: string, token: string) => `${new URL(url).origin}/hooks/chofer/#t=${token}`;
const appChofer = (url: string) => `${new URL(url).origin}/hooks/chofer/`;
async function codigoNuevo(db: D1Database) {
  for (;;) {
    const codigo = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100_000_000).padStart(8, '0');
    if (!(await db.prepare('SELECT 1 FROM api_tokens WHERE codigo = ?').bind(codigo).first())) return codigo;
  }
}
function logistica(ctx: Ctx) { if (!puedeFinalizar(ctx)) throw new HttpError(403, 'Solo Logística o un administrador.'); }
api.get('/choferes', async (c) => {
  logistica(c.get('ctx'));
  const { results } = await c.env.DB.prepare(`SELECT t.id, t.name, t.created_at, t.last_used_at, t.revoked, u.name AS user_name,
      (SELECT COUNT(*) FROM remitos r WHERE r.token_id = t.id) AS remitos,
      (SELECT MAX(r.created_at) FROM remitos r WHERE r.token_id = t.id) AS ultimo
    FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.source = 'chofer' ORDER BY t.revoked, t.name`).all();
  return c.json(results);
});
// La camioneta de cada chofer (vehiculos.ts): modelo, tamaño, foto y cuántas cajas entran. La cargan Logística y los
// administradores; la foto la ve cualquiera con usuario (sale en la Ruta del día).
api.get('/choferes/vehiculos', async (c) => c.json(await vehiculos(c.env.DB)));
api.put('/choferes/vehiculo', async (c) => { const ctx = c.get('ctx'); logistica(ctx); return c.json(await guardarVehiculo(c.env.DB, ctx, await c.req.json())); });
api.post('/choferes/vehiculo/foto', async (c) => {
  const ctx = c.get('ctx'); logistica(ctx);
  const f = await c.req.formData();
  return c.json(await guardarFotoVehiculo(c.env.DB, ctx, f.get('nombre'), f.get('foto')));
});
api.delete('/choferes/vehiculo/foto', async (c) => { const ctx = c.get('ctx'); logistica(ctx); return c.json(await quitarFotoVehiculo(c.env.DB, ctx, c.req.query('nombre'))); });
api.get('/choferes/vehiculo/foto', async (c) => {
  const f = await fotoVehiculo(c.env.DB, c.req.query('nombre'));
  // Con `v` (cuándo se subió) en la dirección, se puede guardar: una foto nueva tiene otra dirección.
  return new Response(f.bytes, { headers: { 'content-type': f.mime, 'cache-control': c.req.query('v') ? 'private, max-age=31536000, immutable' : 'private, no-cache' } });
});
// Los choferes de la lista del cronograma (transportistas) que todavía no tienen código activo: en la pantalla Choferes
// aparecen para crearles el código con un clic, con el mismo nombre (así ven su recorrido).
api.get('/choferes/sugeridos', async (c) => {
  logistica(c.get('ctx'));
  const igual = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  const [ts, activos] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT nombre FROM transportistas WHERE activo = 1 AND tipo = 'chofer' ORDER BY nombre"),
    c.env.DB.prepare("SELECT name FROM api_tokens WHERE source = 'chofer' AND revoked = 0"),
  ]);
  const con = new Set((activos.results as Array<{ name: string }>).map((a) => igual(a.name)));
  return c.json({ nombres: (ts.results as Array<{ nombre: string }>).map((t) => t.nombre).filter((n) => !con.has(igual(n))) });
});
api.post('/choferes', async (c) => {
  const ctx = c.get('ctx');
  logistica(ctx);
  const { name } = await c.req.json<{ name?: string }>();
  const nombre = String(name ?? '').trim();
  if (nombre.length < 2) throw new HttpError(400, 'Escribí el nombre del chofer.');
  // El recorrido del día se le asigna por nombre (cronograma.ts): dos links activos con el mismo nombre verían lo mismo.
  const activos = (await c.env.DB.prepare("SELECT name FROM api_tokens WHERE source = 'chofer' AND revoked = 0").all<{ name: string }>()).results;
  const igual = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  if (activos.some((a) => igual(a.name) === igual(nombre))) throw new HttpError(409, `Ya hay un link activo para «${nombre}». Dalo de baja primero, o usá otro nombre.`);
  const token = newToken(), codigo = await codigoNuevo(c.env.DB);
  const r = await c.env.DB.prepare("INSERT INTO api_tokens (name, token_hash, user_id, source, chofer_token, codigo) VALUES (?, ?, ?, 'chofer', ?, ?) RETURNING id")
    .bind(nombre.slice(0, 80), await sha256(token), ctx.user.id, token, codigo).first<{ id: number }>();
  return c.json({ id: r!.id, token, link: linkChofer(c.req.url, token), codigo, app: appChofer(c.req.url) }, 201);
});
// El link y el código de un chofer, para volver a pasárselos si los perdió (solo los activos). Los links de antes del
// código lo reciben acá la primera vez.
api.get('/choferes/:id/link', async (c) => {
  logistica(c.get('ctx'));
  const id = Number(c.req.param('id'));
  const t = await c.env.DB.prepare("SELECT name, chofer_token, revoked, codigo FROM api_tokens WHERE id = ? AND source = 'chofer'")
    .bind(id).first<{ name: string; chofer_token: string | null; revoked: number; codigo: string | null }>();
  if (!t) throw new HttpError(404, 'No existe ese chofer.');
  if (t.revoked) throw new HttpError(410, 'Ese link está dado de baja: creá uno nuevo.');
  if (!t.chofer_token) throw new HttpError(410, 'Ese link no se guardó: dalo de baja y creá uno nuevo.');
  let codigo = t.codigo;
  if (!codigo) { codigo = await codigoNuevo(c.env.DB); await c.env.DB.prepare('UPDATE api_tokens SET codigo = ? WHERE id = ?').bind(codigo, id).run(); }
  return c.json({ nombre: t.name, link: linkChofer(c.req.url, t.chofer_token), codigo, app: appChofer(c.req.url) });
});
// El link y el código del chofer que se eligió en la Ruta del día, por su nombre (el recorrido se le asigna por nombre).
// `existe: false` si todavía no tiene: la pantalla ofrece crearlo ahí mismo (POST /choferes).
api.get('/choferes/por-nombre', async (c) => {
  logistica(c.get('ctx'));
  const igual = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  const nombre = igual(String(c.req.query('nombre') ?? ''));
  if (nombre.length < 2) throw new HttpError(400, 'Falta el nombre del chofer.');
  const activos = (await c.env.DB.prepare("SELECT id, name, chofer_token, codigo FROM api_tokens WHERE source = 'chofer' AND revoked = 0 ORDER BY id DESC")
    .all<{ id: number; name: string; chofer_token: string | null; codigo: string | null }>()).results;
  const t = activos.find((a) => igual(a.name) === nombre);
  if (!t) return c.json({ existe: false });
  if (!t.chofer_token) return c.json({ existe: true, id: t.id, nombre: t.name, perdido: true });
  let codigo = t.codigo;
  if (!codigo) { codigo = await codigoNuevo(c.env.DB); await c.env.DB.prepare('UPDATE api_tokens SET codigo = ? WHERE id = ?').bind(codigo, t.id).run(); }
  return c.json({ existe: true, id: t.id, nombre: t.name, link: linkChofer(c.req.url, t.chofer_token), codigo, app: appChofer(c.req.url) });
});
api.delete('/choferes/:id', async (c) => {
  logistica(c.get('ctx'));
  await c.env.DB.prepare("UPDATE api_tokens SET revoked = 1, chofer_token = NULL, codigo = NULL WHERE id = ? AND source = 'chofer'").bind(Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

// ---------- Bocetos de producción (bocetos.ts, drive.ts) ----------

// El registro existe y quien pide lo puede ver: pipelines por equipo y, en el perfil Ventas, que sea suyo, sin propietario
// o asociado a lo suyo (alcance.ts).
// Referidos (referidos.ts): la tarjeta de la ficha y la carga desde la ficha del cliente.

api.get('/records/:type/:id/referidos', async (c) => {
  assertType(c.req.param('type'));
  const rec = await registroVisible(c, Number(c.req.param('id')));
  return c.json(await referidosDeFicha(c.env.DB, c.get('ctx').user, rec));
});

// Desde la ficha de un cliente (empresa o contacto): «Agregar referido». Queda a nombre de quien lo carga si es vendedora;
// si lo carga un administrador, de quien tiene al cliente (o de quien carga, si no tiene a nadie).
api.post('/referidos', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  if (esOperaciones(ctx.user)) throw new HttpError(403, 'Los referidos no están en tu perfil.');
  const b = await c.req.json<{ referidor_id?: number; nombre?: string; empresa?: string; contacto?: string; nota?: string }>();
  const ref = await registroVisible(c, Number(b.referidor_id));
  if (ref.object_type !== 'company' && ref.object_type !== 'contact') throw new HttpError(400, 'Quien recomienda tiene que ser una empresa o un contacto.');
  const owner = esVentas(ctx.user) ? ctx.user.id : (ref.owner_id ?? ctx.user.id);
  const duenio = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(owner).first<User>();
  const r = await cargarReferido(c.env.DB, ctx, {
    referido: { nombre: b.nombre, empresa: b.empresa, contacto: b.contacto }, nota: b.nota, owner_id: owner,
    referidor: ref.object_type === 'company' ? { empresa_id: ref.id, nombre: ref.name } : { contacto_id: ref.id, nombre: ref.name },
    cargado_por: ctx.user.name, origen: 'crm', pipeline: await pipelineDe(c.env.DB, duenio ?? ctx.user),
  });
  return c.json(r, 201);
});

// Perfil Ventas (aviso de la revisión de la versión celular, 18/11/2026): cambia solo lo suyo o lo que no tiene
// propietario (para tomarlo), y como propietario se pone solo a sí misma (o lo deja sin). Ver una empresa ajena porque
// está asociada a lo suyo no la habilita a editarla ni a quedársela: se la pide a un administrador (docs/PERFILES.md).
// Es la misma regla que ya tenía Claude para todos (soloLoSuyo en mcp.ts).
async function soloLoSuyoVentas(c: { env: Env; get: (k: 'ctx') => Ctx }, rec: { id?: number; object_type?: string; name: string; owner_id: number | null; pipeline_id?: string | null }, props?: Record<string, unknown>) {
  const user = c.get('ctx').user;
  await marketingPuedeCambiar(c.env.DB, user, rec, props);
  if (!ladoComercial(user)) return;
  // Con Producción o Logística además, los pedidos los cambia como ellos (todos).
  if (ladoOperaciones(user) && rec.object_type === 'order') return;
  // Back office y gerenta (alcance.ts): también lo de quienes atiende o lo de su equipo, y se lo puede asignar a ellas.
  if (!(await esSuyo(c.env.DB, user, rec))) {
    const de = (await c.env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(rec.owner_id).first<{ name: string }>())?.name ?? 'otra persona';
    throw new HttpError(403, `«${rec.name}» es de ${de}: lo puede cambiar ella, su back office o un administrador.`);
  }
  for (const owner of propietariosPedidos(props)) if (!(await esDeSuEquipo(c.env.DB, user, owner))) throw new HttpError(403, mensajeAsignar(user));
}
// A quién puede poner como propietario una vendedora (alcance.ts): ella, a quienes atiende como back office y su equipo si es gerenta.
function mensajeAsignar(user: User) {
  const a = [atiende(user).length ? 'a las personas que atendés como back office' : '', gerenciaDe(user) ? 'a alguien de tu equipo' : ''].filter(Boolean);
  return `Como propietario ${a.length ? `podés ponerte a vos o ${a.join(' o ')}` : 'solo podés ponerte a vos'}. Para pasárselo a otra persona, pedíselo a un administrador.`;
}

// El middleware y la ruta GET consumen la misma fila autorizada. Solo vive en el contexto de
// esta solicitud. Cada cambio o nueva apertura vuelve a leer la fila y a evaluar los permisos.
function fichaLeida(c: Context<App>, id: number) {
  if (c.req.method !== 'GET') return;
  const ficha = c.get('fichaVisible');
  if (ficha && ficha.user === c.get('ctx').user && ficha.row.id === id) return ficha;
}

async function registroVisible(c: Context<App>, id: number, type?: ObjectType) {
  const ficha = fichaLeida(c, id);
  if (ficha && (!type || ficha.row.object_type === type)) return ficha.row;
  const user = c.get('ctx').user;
  const row = await getRow(c.env.DB, id, type);
  const meta = new Meta(c.env.DB);
  await assertVisible(c.env.DB, meta, user, row);
  if (c.req.method === 'GET') c.set('fichaVisible', { user, row, meta });
  return row;
}

// Aprobado en un pedido (así arrancan todos): a ClickUp, a la subtarea del artículo, enseguida, sin esperar la próxima corrida.
const bocetoAClickup = (c: Context<App>, rec: { object_type: string }, b: { estado: string; clickup_at: string | null }) => {
  if (rec.object_type === 'order' && b.estado === 'aprobado' && !b.clickup_at) c.executionCtx.waitUntil(procesarSalidaClickup(c.env).catch(() => undefined));
};
// Los bocetos de un pedido o negocio; en un pedido, también los de los negocios de su empresa que todavía no se usaron.
api.get('/records/:type/:id/bocetos', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const cfg = await driveConfig(c.env);
  return c.json({
    bocetos: await bocetosDe(c.env.DB, rec.id),
    de_negocios: rec.object_type === 'order' ? await bocetosDeNegocios(c.env.DB, rec.id) : [],
    configurado: !!(cfg.carpeta && cfg.usuario && c.env.GOOGLE_SA_JSON),
  });
});
// Subir uno (formulario con «archivo», «producto», «producto_nombre» y «tipo»). Los del Boceteador traen además «datos» (el .json
// para volver a abrirlo), «nota» y «repite» (el id del boceto del que salió).
api.post('/records/:type/:id/bocetos', async (c) => {
  canWrite(c.get('ctx'));
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const form = await c.req.formData();
  const archivo = form.get('archivo');
  if (!(archivo instanceof File)) throw new HttpError(400, 'Falta el archivo del boceto.');
  const s = (k: string) => (typeof form.get(k) === 'string' ? (form.get(k) as string) : null);
  const editable = form.get('datos');
  const repite = Number(s('repite')) || null;
  if (repite) await registroVisible(c, (await bocetoPorId(c.env.DB, repite)).record_id);
  const b = await subirBoceto(c.env, c.get('ctx'), rec, archivo, { producto: s('producto'), producto_nombre: s('producto_nombre'), tipo: s('tipo') ?? undefined,
    editable: editable instanceof File ? editable : null, nota: s('nota'), origen_id: repite });
  bocetoAClickup(c, rec, b);
  return c.json(b, 201);
});
// Con qué se abre el Boceteador (boceteador.ts): los datos del pedido o negocio y, con ?repetir=boceto:12, el boceto anterior.
api.get('/records/:type/:id/boceteador', async (c) => {
  canWrite(c.get('ctx'));
  const rec = await registroVisible(c, Number(c.req.param('id')));
  return c.json(await datosBoceteador(c.env, c.get('ctx'), rec, origen(c), c.req.query()));
});
// Cargar en un producto un adjunto de la conversación que ya está en Drive (uno de antes, usadosAntes.ts), sin subirlo de nuevo.
api.post('/records/:type/:id/bocetos/desde-adjunto', async (c) => {
  canWrite(c.get('ctx'));
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const datos = await c.req.json<{ adjunto_id?: unknown; producto?: string | null; producto_nombre?: string | null; tipo?: string }>();
  // Uno que se mandó como archivo no está en Drive: se sube, como desde la pantalla (28/12/2026, para asignarlo desde el conector).
  const suelto = await c.env.DB.prepare('SELECT id FROM mensaje_adjuntos WHERE id = ? AND record_id = ? AND mensaje_id IS NOT NULL AND drive_id IS NULL').bind(Number(datos.adjunto_id) || 0, rec.id).first<{ id: number }>();
  const a = suelto && await adjunto(c.env, c.get('ctx'), suelto.id);
  const b = a ? await subirBoceto(c.env, c.get('ctx'), rec, new File([a.bytes as Uint8Array<ArrayBuffer>], a.nombre, { type: a.mime }), { producto: datos.producto, producto_nombre: datos.producto_nombre, tipo: datos.tipo })
    : await bocetoDesdeAdjunto(c.env.DB, c.get('ctx'), rec, datos);
  bocetoAClickup(c, rec, b);
  return c.json(b, 201);
});
// Buscar entre todos los que ve: ?q= (cliente, PDV, producto o archivo), &estado=, &limite= y &todas=1 (también las versiones anteriores).
api.get('/bocetos/buscar', async (c) => c.json(await buscarBocetos(c.env.DB, c.get('ctx').user, { q: c.req.query('q'), estado: c.req.query('estado'), limite: Number(c.req.query('limite')), todas: c.req.query('todas') === '1' })));
// Mandárselos al cliente por mail y anotar qué contestó (bocetosCliente.ts): con qué se arma, mandarlo, la respuesta y lo que espera.
api.get('/records/:type/:id/bocetos/cliente', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const m = await paraElCliente(c.env, c.get('ctx'), rec);
  // De otra persona: lo ve, pero no lo manda. La ventana dice por qué.
  const motivo = m.puede_mandar ? await soloLoSuyoVentas(c, rec).then(() => null, (e: Error) => { if (e instanceof HttpError) return e.message; throw e; }) : 'Los mandan las comerciales, su back office y los administradores.';
  return c.json({ ...m, puede_mandar: !motivo, ...(motivo ? { motivo } : {}) });
});
api.post('/records/:type/:id/bocetos/cliente', async (c) => {
  canWrite(c.get('ctx'));
  const rec = await registroVisible(c, Number(c.req.param('id')));
  await soloLoSuyoVentas(c, rec);
  return c.json(await mandarAlCliente(c.env, c.get('ctx'), rec, await c.req.json()));
});
api.get('/bocetos/esperando', async (c) => c.json(await esperandoCliente(c.env.DB, c.get('ctx').user)));
api.post('/bocetos/envios/:id/respuesta', async (c) => {
  canWrite(c.get('ctx'));
  const e = await envioPorId(c.env.DB, Number(c.req.param('id')));
  await soloLoSuyoVentas(c, await registroVisible(c, e.record_id));
  return c.json(await anotarRespuesta(c.env.DB, c.get('ctx'), e.id, await c.req.json()));
});
api.patch('/bocetos/:id', async (c) => {
  canWrite(c.get('ctx'));
  const b0 = await bocetoPorId(c.env.DB, Number(c.req.param('id')));
  const rec = await registroVisible(c, b0.record_id);
  const b = await actualizarBoceto(c.env.DB, b0.id, await c.req.json(), c.get('ctx').user.id);
  await avisarBocetoMal(c.env.DB, c.get('ctx'), b0, b.estado);
  bocetoAClickup(c, rec, b);
  return c.json(b);
});
api.post('/bocetos/:id/usar', async (c) => {
  canWrite(c.get('ctx'));
  const b0 = await bocetoPorId(c.env.DB, Number(c.req.param('id')));
  await registroVisible(c, b0.record_id);
  const body = await c.req.json<{ order_id: number; producto?: string | null; producto_nombre?: string | null }>();
  const b = await usarEnPedido(c.env.DB, c.get('ctx'), b0.id, Number(body.order_id), body.producto ?? null, body.producto_nombre ?? null);
  if (b.estado === 'aprobado') c.executionCtx.waitUntil(procesarSalidaClickup(c.env).catch(() => undefined));
  return c.json(b, 201);
});
api.delete('/bocetos/:id', async (c) => {
  canWrite(c.get('ctx'));
  const b0 = await bocetoPorId(c.env.DB, Number(c.req.param('id')));
  await registroVisible(c, b0.record_id);
  await quitarBoceto(c.env.DB, b0.id);
  return c.json({ ok: true });
});
// Los datos de un boceto hecho con el Boceteador, para volver a abrirlo.
api.get('/bocetos/:id/datos', async (c) => {
  const b = await bocetoPorId(c.env.DB, Number(c.req.param('id')));
  await registroVisible(c, b.record_id);
  const id = await datosDeBoceto(c.env.DB, b.id);
  if (!id) throw new HttpError(404, 'Ese boceto se subió hecho: no tiene datos para volver a abrirlo.');
  return new Response((await bajarArchivo(c.env, id)).body, { headers: { 'content-type': 'application/json', 'cache-control': 'private, max-age=3600' } });
});
// El archivo, desde Drive (para verlo en el CRM aunque no se tenga acceso a la unidad de Drive).
api.get('/bocetos/:id/archivo', async (c) => {
  const b = await bocetoPorId(c.env.DB, Number(c.req.param('id')));
  await registroVisible(c, b.record_id);
  const res = await bajarArchivo(c.env, b.drive_id);
  const disp = c.req.query('descargar') ? 'attachment' : 'inline';
  return new Response(res.body, { headers: { 'content-type': b.mime ?? res.headers.get('content-type') ?? 'application/octet-stream',
    'content-disposition': `${disp}; filename*=UTF-8''${encodeURIComponent(b.nombre)}`, 'cache-control': 'private, max-age=3600' } });
});
// ---------- Email marketing (marketing.ts, docs/EMAIL-MARKETING.md) ----------

// El estado de marketing del contacto: lo ven todos menos Producción y Logística; lo cambian Marketing y Admin.
api.get('/records/contact/:id/marketing', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const mk = await marketingDe(c.env.DB, c.get('ctx'), rec);
  // Las listas fijas en las que está (parte 3), para quien arma los segmentos.
  return c.json({ ...mk, listas: mk.puede_cambiar ? await listasDeContacto(c.env.DB, rec.id) : [] });
});
api.patch('/records/contact/:id/marketing', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  return c.json(await cambiarMarketing(c.env.DB, c.get('ctx'), rec, await c.req.json<CambioMarketing>()));
});
// Baja a pedido de la persona: cualquiera que vea el contacto y pueda editar.
api.post('/records/contact/:id/marketing/baja', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const { motivo } = await c.req.json<{ motivo?: string }>();
  return c.json(await darDeBaja(c.env.DB, c.get('ctx'), rec, motivo ?? ''));
});
// Las opciones del permiso (bases y temas), para la pantalla de importar.
api.get('/marketing/opciones', async (c) => c.json({ bases: BASES, temas: await temasConfig(c.env.DB), confirmacion: TEXTO_CONFIRMACION }));
// Revisar los mails de un archivo antes de importarlo (Marketing y Admin): mal escritos, tipeos, dominios sin correo, supresión.
api.post('/marketing/revisar-emails', async (c) => {
  const { emails } = await c.req.json<{ emails: unknown[] }>();
  return c.json(await revisarEmails(c.env.DB, c.get('ctx'), emails, c.env.DNS_API_URL));
});
// La lista de supresión (Marketing y Admin) y su carga desde un CSV (solo Admin).
api.get('/marketing/supresion', async (c) => c.json(await listaSupresion(c.env.DB, c.get('ctx'),
  { buscar: c.req.query('q'), motivo: c.req.query('motivo'), limite: Number(c.req.query('limite')), desde: Number(c.req.query('desde')),
    orden: c.req.query('orden'), dir: c.req.query('dir') })));
api.post('/marketing/supresion/importar', async (c) => {
  const { filas, fuente } = await c.req.json<{ filas: Array<Record<string, unknown>>; fuente?: string }>();
  return c.json(await importarSupresion(c.env.DB, c.get('ctx'), filas, fuente ?? ''));
});

// Segmentos y listas (segmentos.ts, parte 3): los ven y arman Marketing y Admin.
api.get('/marketing/segmentos', async (c) => c.json(await listarSegmentos(c.env.DB, c.get('ctx'))));
api.get('/marketing/segmentos/sugeridos', async (c) => c.json(await segmentosSugeridos(c.env.DB, c.get('ctx'))));
api.post('/marketing/segmentos', async (c) => c.json(await guardarSegmento(c.env.DB, c.get('ctx'), null, await c.req.json<CuerpoSegmento>())));
// El conteo en vivo (SEG-05): de uno guardado o de la regla que se está armando, con cuántos entran y por qué no el resto.
// Permiso de marketing en lote (dar o sacar), desde Contactos o desde un segmento; y los contactos de un segmento con un motivo.
// Permiso por defecto (decisión de Rodrigo del 04/12/2026, marketing.ts): clientes y quienes hablaron con un comercial.
api.get('/marketing/permiso-por-defecto', async (c) => c.json(await verPermisoPorDefecto(c.env.DB, c.get('ctx'))));
api.put('/marketing/permiso-por-defecto', async (c) => c.json(await cambiarPermisoPorDefecto(c.env.DB, c.get('ctx'), (await c.req.json<{ activo?: unknown }>()).activo)));
api.post('/marketing/permiso-por-defecto/correr', async (c) => {
  if (c.get('ctx').user.role !== 'admin') throw new HttpError(403, 'Solo un administrador.');
  return c.json(await permisoPorDefecto(c.env.DB, { maximo: 1000 }));
});
api.post('/marketing/permiso-lote', async (c) => c.json(await permisoEnLote(c.env.DB, c.get('ctx'), await c.req.json())));
api.post('/marketing/segmentos/ids', async (c) => c.json(await idsDeSegmento(c.env.DB, c.get('ctx'), await c.req.json())));
api.post('/marketing/segmentos/conteos', async (c) => c.json(await conteosSegmentos(c.env.DB, c.get('ctx'), (await c.req.json<{ ids: number[] }>()).ids)));
api.post('/marketing/segmentos/contar', async (c) => c.json(await contarSegmento(c.env.DB, c.get('ctx'), await c.req.json<PedidoConteo>())));
api.get('/marketing/segmentos/:id', async (c) => c.json(await verSegmento(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.put('/marketing/segmentos/:id', async (c) => c.json(await guardarSegmento(c.env.DB, c.get('ctx'), Number(c.req.param('id')), await c.req.json<CuerpoSegmento>())));
api.delete('/marketing/segmentos/:id', async (c) => c.json(await borrarSegmento(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.post('/marketing/segmentos/:id/contactos', async (c) => c.json(await agregarALista(c.env.DB, c.get('ctx'), Number(c.req.param('id')), await c.req.json<{ ids?: unknown[]; emails?: unknown[] }>())));
api.post('/marketing/segmentos/:id/quitar', async (c) => {
  const { ids } = await c.req.json<{ ids: unknown[] }>();
  return c.json(await quitarDeLista(c.env.DB, c.get('ctx'), Number(c.req.param('id')), ids));
});

// Plantillas de mail por bloques (plantillas.ts, parte 4): las ven y arman Marketing y Admin; el pie legal lo cambia Admin.
// Las imágenes y links del mail van con la dirección pública del Hub (https), no con la del pedido.
const origen = (c: { env: Env; req: { url: string } }) => (c.env.APP_URL ?? new URL(c.req.url).origin).replace(/\/$/, '');
api.get('/marketing/plantillas', async (c) => c.json(await listarPlantillas(c.env.DB, c.get('ctx'))));
api.post('/marketing/plantillas', async (c) => c.json(await guardarPlantilla(c.env.DB, c.get('ctx'), origen(c), null, await c.req.json<Partial<Plantilla>>())));
// El mail armado como sale (HTML y texto plano), con lo que falta corregir y los avisos.
// Parte 4.5: la galería de inicio, la marca (la cambia Admin) y las secciones guardadas del equipo.
api.get('/marketing/plantillas/inicios', (c) => c.json(listarInicios(c.get('ctx'))));
api.get('/marketing/plantillas/inicios/:clave', (c) => c.json(verInicio(c.get('ctx'), c.req.param('clave'))));
api.get('/marketing/marca', async (c) => c.json(await verMarca(c.env.DB, c.get('ctx'))));
api.put('/marketing/marca', async (c) => c.json(await guardarMarca(c.env.DB, c.get('ctx'), await c.req.json<Partial<Marca>>())));
api.get('/marketing/secciones', async (c) => c.json(await listarSecciones(c.env.DB, c.get('ctx'))));
api.post('/marketing/secciones', async (c) => c.json(await crearSeccion(c.env.DB, c.get('ctx'), await c.req.json())));
api.put('/marketing/secciones/:id', async (c) => c.json(await cambiarSeccion(c.env.DB, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));
api.delete('/marketing/secciones/:id', async (c) => c.json(await borrarSeccion(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
// Parte 4.4: la IA del editor (asunto, texto de un bloque, sección y mail entero), con tope diario por persona.
api.get('/marketing/plantillas/ia/cupo', async (c) => c.json(await cupoIA(c.env.DB, c.get('ctx'))));
api.post('/marketing/plantillas/ia', async (c) => c.json(await pedirIA(c.env, c.get('ctx'), await c.req.json<PedidoIA>())));
api.post('/marketing/plantillas/vista-previa', async (c) => c.json(await vistaPrevia(c.env.DB, c.get('ctx'), origen(c), await c.req.json())));
// Parte 4.6: historial de versiones de una plantilla.
api.get('/marketing/plantillas/:id/versiones', async (c) => c.json(await listarVersiones(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.get('/marketing/plantillas/:id/versiones/:vid', async (c) => c.json(await verVersion(c.env.DB, c.get('ctx'), Number(c.req.param('id')), Number(c.req.param('vid')))));
api.post('/marketing/plantillas/:id/versiones/:vid/restaurar', async (c) => c.json(await restaurarVersion(c.env.DB, c.get('ctx'), origen(c), Number(c.req.param('id')), Number(c.req.param('vid')))));
api.get('/marketing/plantillas/:id', async (c) => c.json(await verPlantilla(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.put('/marketing/plantillas/:id', async (c) => c.json(await guardarPlantilla(c.env.DB, c.get('ctx'), origen(c), Number(c.req.param('id')), await c.req.json<Partial<Plantilla>>())));
api.delete('/marketing/plantillas/:id', async (c) => c.json(await borrarPlantilla(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.get('/marketing/pie', async (c) => c.json(await verPie(c.env.DB, c.get('ctx'))));
api.put('/marketing/pie', async (c) => c.json(await guardarPie(c.env.DB, c.get('ctx'), await c.req.json<Partial<Pie>>())));
api.post('/marketing/imagenes', async (c) => c.json(await subirImagen(c.env, c.get('ctx'), origen(c), (await c.req.formData()).get('imagen'))));
api.get('/marketing/catalogos', async (c) => c.json(await catalogosParaMail(c.env.DB, c.get('ctx'))));

// Campañas (campanas.ts, parte 5): en modo prueba hasta que esté el envío real (parte 6).
const idc = (c: { req: { param: (k: string) => string } }) => Number(c.req.param('id'));
api.get('/marketing/campanas', async (c) => c.json(await listarCampanas(c.env.DB, c.get('ctx'))));
api.post('/marketing/campanas', async (c) => c.json(await crearCampana(c.env.DB, c.get('ctx'), await c.req.json<CuerpoCampana>())));
api.get('/marketing/campanas/tope', async (c) => c.json({ por_semana: await leerTope(c.env.DB) }));
api.put('/marketing/campanas/tope', async (c) => c.json(await guardarTope(c.env.DB, c.get('ctx'), await c.req.json())));
// Correr ya lo programado (lo mismo que hace el cron cada 10 minutos): para un administrador que no quiere esperar.
api.post('/marketing/campanas/correr', async (c) => {
  if (c.get('ctx').user.role !== 'admin') throw new HttpError(403, 'Solo un administrador.');
  // Desde un botón manda mails reales a lo sumo 20 segundos; lo demás sigue en el cron de marketing (cada 5 minutos).
  return c.json(await correrCampanas(c.env, { hasta: Date.now() + 20_000 }));
});
// Envío real (envio.ts, parte 6): la configuración (la ven Marketing y Admin; la cambia Admin) y cómo está la cuenta de SES.
api.get('/marketing/envio', async (c) => c.json(await verEnvio(c.env, c.get('ctx'), origen(c), { probar: c.req.query('probar') === '1' })));
api.put('/marketing/envio', async (c) => c.json(await guardarEnvio(c.env, c.get('ctx'), await c.req.json())));
// Parte 7 (seguimiento.ts): la llave «Medir aperturas y clics» (la ven Marketing y Admin; la cambia Admin).
api.get('/marketing/seguimiento', async (c) => c.json(await verSeguimiento(c.env.DB, c.get('ctx'))));
api.put('/marketing/seguimiento', async (c) => c.json(await guardarSeguimiento(c.env.DB, c.get('ctx'), await c.req.json())));
// Parte 7: aperturas, clics, CTR, links, por hora, y quiénes abrieron o clickearon.
api.get('/marketing/campanas/:id/metricas', async (c) => c.json(await metricasCampana(c.env.DB, c.get('ctx'), idc(c))));
api.get('/marketing/campanas/:id/mapa', async (c) => c.json(await mapaCampana(c.env.DB, c.get('ctx'), origen(c), idc(c))));
api.get('/marketing/campanas/:id/que-salio', async (c) => c.json(await queSalioCampana(c.env.DB, c.get('ctx'), idc(c))));
api.get('/marketing/campanas/:id/quienes', async (c) => c.json(await quienesCampana(c.env.DB, c.get('ctx'), idc(c),
  { que: c.req.query('que'), estado: c.req.query('estado'), limite: Number(c.req.query('limite')) || undefined })));
api.get('/marketing/campanas/:id', async (c) => c.json(await verCampana(c.env.DB, c.get('ctx'), idc(c))));
api.put('/marketing/campanas/:id', async (c) => c.json(await cambiarCampana(c.env.DB, c.get('ctx'), idc(c), await c.req.json<CuerpoCampana>())));
api.delete('/marketing/campanas/:id', async (c) => c.json(await borrarCampana(c.env.DB, c.get('ctx'), idc(c))));
api.post('/marketing/campanas/:id/duplicar', async (c) => c.json(await duplicarCampana(c.env.DB, c.get('ctx'), idc(c))));
api.post('/marketing/campanas/:id/como-plantilla', async (c) => c.json(await comoPlantilla(c.env.DB, c.get('ctx'), origen(c), idc(c), await c.req.json().catch(() => ({})))));
api.post('/marketing/campanas/:id/vista-previa', async (c) => c.json(await vistaPreviaCampana(c.env.DB, c.get('ctx'), origen(c), idc(c), await c.req.json().catch(() => ({})))));
api.post('/marketing/campanas/:id/prueba', async (c) => c.json(await mandarPrueba(c.env, c.get('ctx'), origen(c), idc(c), await c.req.json().catch(() => ({})))));
api.post('/marketing/campanas/:id/revision', async (c) => c.json(await pedirRevision(c.env.DB, c.get('ctx'), origen(c), idc(c), (await c.req.json().catch(() => ({})))?.version)));
api.post('/marketing/campanas/:id/aprobar', async (c) => c.json(await aprobarCampana(c.env.DB, c.get('ctx'), origen(c), idc(c), (await c.req.json().catch(() => ({})))?.version)));
api.post('/marketing/campanas/:id/devolver', async (c) => c.json(await devolverCampana(c.env.DB, c.get('ctx'), idc(c), await c.req.json())));
api.post('/marketing/campanas/:id/programar', async (c) => c.json(await programarCampana(c.env, c.get('ctx'), origen(c), idc(c), await c.req.json())));
api.post('/marketing/campanas/:id/desprogramar', async (c) => c.json(await desprogramarCampana(c.env.DB, c.get('ctx'), idc(c))));
api.post('/marketing/campanas/:id/pausar', async (c) => c.json(await pausarCampana(c.env.DB, c.get('ctx'), idc(c))));
api.post('/marketing/campanas/:id/reanudar', async (c) => c.json(await reanudarCampana(c.env.DB, c.get('ctx'), idc(c))));
api.post('/marketing/campanas/:id/cancelar', async (c) => c.json(await cancelarCampana(c.env.DB, c.get('ctx'), idc(c))));
api.get('/marketing/campanas/:id/envios', async (c) => c.json(await enviosDeCampana(c.env.DB, c.get('ctx'), idc(c),
  { estado: c.req.query('estado'), motivo: c.req.query('motivo'), limite: Number(c.req.query('limite')) || undefined, despues: Number(c.req.query('despues')) || undefined })));

// ---------- Secuencias (secuencias.ts, docs/SECUENCIAS.md) ----------
// Tandas de un mail desde la casilla de cada comercial. Los permisos están adentro de cada función.
const cuerpoDe = async <T>(c: { req: { json: () => Promise<any> } }): Promise<T> => (await c.req.json().catch(() => ({}))) ?? {};
api.get('/secuencias', async (c) => c.json(await listarSecuencias(c.env.DB, c.get('ctx'))));
api.post('/secuencias', async (c) => c.json(await crearSecuencia(c.env.DB, c.get('ctx'), await cuerpoDe<CuerpoSecuencia>(c)), 201));
api.get('/secuencias/config', async (c) => c.json(await verConfigSecuencias(c.env.DB, c.get('ctx'))));
api.put('/secuencias/config', async (c) => c.json(await guardarConfigSecuencias(c.env.DB, c.get('ctx'), await cuerpoDe(c))));
api.get('/secuencias/firma', async (c) => c.json(await verFirma(c.env.DB, c.get('ctx'))));
api.put('/secuencias/firma', async (c) => c.json(await guardarFirma(c.env.DB, c.get('ctx'), await cuerpoDe(c))));
// Lo mismo que hace el cron cada 5 minutos, para un administrador que no quiere esperar (respeta la llave, el horario y los topes).
api.post('/secuencias/correr', async (c) => {
  if (c.get('ctx').user.role !== 'admin') throw new HttpError(403, 'Solo un administrador.');
  return c.json(await correrSecuencias(c.env, { hasta: Date.now() + 20_000, ya: true }));
});
api.get('/secuencias/por-comercial', async (c) => c.json(await porComercial(c.env.DB, c.get('ctx'), { dias: Number(c.req.query('dias') || 0) })));
// «Escribir con Claude»: devuelve un borrador, no guarda.
api.post('/secuencias/ia', async (c) => c.json(await escribirSecuencia(c.env, c.get('ctx'), await cuerpoDe(c))));
// El seguimiento de los interesados (secuenciasSeguir.ts): por el número de su tarea.
api.get('/secuencias/seguimientos', async (c) => c.json(await listarSeguimientos(c.env.DB, c.get('ctx'), { cerrados: c.req.query('cerrados') === '1' })));
api.get('/secuencias/seguimientos/:id', async (c) => c.json(await verSeguimientoSecuencia(c.env.DB, c.get('ctx'), idc(c))));
api.post('/secuencias/seguimientos/:id/escribir', async (c) => c.json(await escribirSeguimiento(c.env, c.get('ctx'), idc(c), await cuerpoDe(c))));
api.post('/secuencias/seguimientos/:id/mandar', async (c) => c.json(await mandarSeguimiento(c.env, c.get('ctx'), idc(c), await cuerpoDe(c))));
api.get('/secuencias/:id', async (c) => c.json(await verSecuencia(c.env.DB, c.get('ctx'), idc(c))));
api.put('/secuencias/:id', async (c) => c.json(await cambiarSecuencia(c.env.DB, c.get('ctx'), idc(c), await cuerpoDe<CuerpoSecuencia>(c))));
api.delete('/secuencias/:id', async (c) => c.json(await borrarSecuencia(c.env.DB, c.get('ctx'), idc(c))));
api.post('/secuencias/:id/copiar', async (c) => c.json(await copiarSecuencia(c.env.DB, c.get('ctx'), idc(c), await cuerpoDe(c)), 201));
api.get('/secuencias/:id/envios', async (c) => c.json(await enviosDeSecuencia(c.env.DB, c.get('ctx'), idc(c),
  { estado: c.req.query('estado'), limite: Number(c.req.query('limite')) || undefined, despues: Number(c.req.query('despues')) || undefined })));
api.post('/secuencias/:id/contactos', async (c) => c.json(await sumarContactos(c.env.DB, c.get('ctx'), idc(c), await cuerpoDe<CuerpoContactos>(c))));
api.post('/secuencias/:id/contactos/sacar', async (c) => c.json(await sacarContactos(c.env.DB, c.get('ctx'), idc(c), await cuerpoDe(c))));
// Solo lee: va por GET para que ande en «Ver como». El POST queda por las pantallas abiertas de antes.
api.get('/secuencias/:id/vista-previa', async (c) => c.json(await vistaPreviaSecuencia(c.env, c.get('ctx'), idc(c), { contact_id: c.req.query('contact_id') })));
api.post('/secuencias/:id/vista-previa', async (c) => c.json(await vistaPreviaSecuencia(c.env, c.get('ctx'), idc(c), await cuerpoDe(c))));
api.post('/secuencias/:id/prueba', async (c) => c.json(await probarSecuencia(c.env, c.get('ctx'), idc(c))));
api.post('/secuencias/:id/programar', async (c) => c.json(await programarSecuencia(c.env, c.get('ctx'), idc(c), await cuerpoDe(c))));
api.post('/secuencias/:id/desprogramar', async (c) => c.json(await desprogramarSecuencia(c.env.DB, c.get('ctx'), idc(c))));
api.post('/secuencias/:id/pausar', async (c) => c.json(await pausarSecuencia(c.env.DB, c.get('ctx'), idc(c))));
api.post('/secuencias/:id/reanudar', async (c) => c.json(await reanudarSecuencia(c.env.DB, c.get('ctx'), idc(c))));
api.post('/secuencias/:id/cancelar', async (c) => c.json(await cancelarSecuencia(c.env.DB, c.get('ctx'), idc(c))));

// ---------- Logos del cliente (logos.ts, drive.ts) ----------

// Los logos de la empresa (en un pedido o negocio, los de su empresa, con el elegido en cada producto).
api.get('/records/:type/:id/logos', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const db = c.env.DB;
  const company = await empresaDe(db, rec);
  const cfg = await driveConfig(c.env);
  const emp = company ? await db.prepare('SELECT name FROM records WHERE id = ?').bind(company).first<{ name: string }>() : null;
  return c.json({
    company_id: company, empresa: emp?.name ?? null,
    ...(company ? await logosYMarcas(db, company, rec.object_type === 'company' ? null : rec.name, (await marcasDeRegistros(db, [rec.id])).get(rec.id)) : { logos: [], marcas: [], sugerido_id: null }),
    elegidos: rec.object_type === 'company' ? [] : await elegidosDe(db, rec.id),
    configurado: !!(cfg.carpeta && cfg.usuario && c.env.GOOGLE_SA_JSON),
  });
});
// Subir uno a la empresa (formulario con «archivo», «etiqueta», «curvas» —lo que vio pdf.js— y, desde un producto,
// «producto»: queda elegido para ese producto).
api.post('/records/:type/:id/logos', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const company = await empresaDe(c.env.DB, rec);
  if (!company) throw new HttpError(400, 'Este registro no tiene empresa: asociale una para guardar el logo.');
  const form = await c.req.formData();
  const archivo = form.get('archivo');
  if (!(archivo instanceof File)) throw new HttpError(400, 'Falta el archivo del logo.');
  const s = (k: string) => (typeof form.get(k) === 'string' ? (form.get(k) as string) : null);
  const logo = await subirLogo(c.env, ctx, company, archivo, { etiqueta: s('etiqueta'), curvas: s('curvas'), recordId: rec.object_type === 'company' ? null : rec.id, marcaId: Number(s('marca_id')) || null });
  const producto = s('producto')?.trim();
  if (producto && rec.object_type !== 'company') {
    await elegirLogo(c.env.DB, ctx, rec, producto, logo.id, s('producto_nombre'));
    if (rec.object_type === 'order') c.executionCtx.waitUntil(procesarSalidaClickup(c.env).catch(() => undefined));
  }
  return c.json(logo, 201);
});
// Beneficios al personal (beneficios.ts, docs/BENEFICIOS.md): los pedidos de la gente de la casa y la lista con la que se los reconoce.
api.get('/beneficios', async (c) => c.json(await verBeneficios(c.env.DB, c.get('ctx'))));
api.post('/beneficios/pedidos', async (c) => { canWrite(c.get('ctx')); return c.json(await cambiarBeneficios(c.env.DB, c.get('ctx'), await c.req.json())); });
api.post('/beneficios/personas', async (c) => { canWrite(c.get('ctx')); return c.json(await guardarPersonas(c.env.DB, c.get('ctx'), await c.req.json())); });
api.delete('/beneficios/personas/:id', async (c) => { canWrite(c.get('ctx')); return c.json(await quitarPersona(c.env.DB, c.get('ctx'), Number(c.req.param('id')))); });
api.get('/records/order/:id/beneficio', async (c) => { const rec = await registroVisible(c, Number(c.req.param('id')), 'order'); return c.json(await beneficioDe(c.env.DB, c.get('ctx').user, rec.id)); });
api.put('/records/order/:id/beneficio', async (c) => {
  canWrite(c.get('ctx'));
  const rec = await registroVisible(c, Number(c.req.param('id')), 'order');
  return c.json(await cambiarBeneficio(c.env.DB, c.get('ctx'), rec.id, await c.req.json()));
});
// «Va sin logo»: el producto se entrega liso ({ producto, producto_nombre, sin_logo: true | false }; sinLogo.ts). Quien puede
// elegirle el logo.
api.put('/records/:type/:id/sin-logo', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const rec = await registroVisible(c, Number(c.req.param('id')));
  return c.json(await marcarSinLogo(c.env.DB, ctx, rec, await c.req.json()));
});
// Elegir el logo de un producto ({ producto, producto_nombre?, logo_id }; logo_id null: ninguno).
api.put('/records/:type/:id/logos/producto', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const rec = await registroVisible(c, Number(c.req.param('id')));
  const body = await c.req.json<{ producto?: string; producto_nombre?: string; logo_id?: number | null }>();
  const logo = await elegirLogo(c.env.DB, ctx, rec, String(body.producto ?? ''), body.logo_id == null ? null : Number(body.logo_id), body.producto_nombre);
  if (rec.object_type === 'order') c.executionCtx.waitUntil(procesarSalidaClickup(c.env).catch(() => undefined));
  return c.json({ logo });
});
api.patch('/logos/:id', async (c) => {
  canWrite(c.get('ctx'));
  const l = await logoPorId(c.env.DB, Number(c.req.param('id')));
  await registroVisible(c, l.company_id);
  return c.json(await actualizarLogo(c.env.DB, l.id, await c.req.json()));
});
api.delete('/logos/:id', async (c) => {
  canWrite(c.get('ctx'));
  const l = await logoPorId(c.env.DB, Number(c.req.param('id')));
  await registroVisible(c, l.company_id);
  await quitarLogo(c.env.DB, l.id);
  return c.json({ ok: true });
});
// Los logos y las marcas se comparten en el grupo: alcanza con ver una de sus empresas (Producción ve solo las de sus pedidos).
const empresaOSuGrupo = async (c: Context<App>, companyId: number) => {
  try { await registroVisible(c, companyId); } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 403) throw e;
    const otras = (await juntas(c.env.DB, companyId)).filter((id) => id !== companyId);
    if (!otras.length || !(await idsVisibles(c.env.DB, c.get('ctx').user, otras)).size) throw e;
  }
};
// Marcas del cliente (marcas.ts, docs/MARCAS.md). Las ve quien ve la empresa; las crea y cambia quien la tiene asignada, su back office y los
// administradores. Lo que falta confirmar lo ve solo quien lo puede confirmar.
const dejaMarcas = async (c: Context<App>, rec: RecordRow) => !esOperaciones(c.get('ctx').user) && dejaCargarOc(c, rec);
const cambiaMarcas = async (c: Context<App>, rec: RecordRow) => {
  if (esOperaciones(c.get('ctx').user)) throw new HttpError(403, 'Las marcas de una empresa las cambia quien la tiene asignada, su back office o un administrador.');
  await puedeOc(c, rec);
};
const pipelinesQueVe = (c: Context<App>) => visiblePipelineIds(new Meta(c.env.DB), c.get('ctx').user);
const verMarcas = async (c: Context<App>, rec: RecordRow) => {
  const puede = await dejaMarcas(c, rec);
  const [marcas, propuestas, pipes] = await Promise.all([marcasDe(c.env.DB, rec.id), puede ? propuestasDe(c.env.DB, rec.id) : [], pipelinesQueVe(c)]);
  const cuentas = await cuentasDe(c.env.DB, c.get('ctx').user, marcas.map((m) => m.id), pipes);
  return { empresa_id: rec.id, empresa: rec.name, marcas: marcas.map((m) => ({ ...m, ...cuentas.get(m.id)! })), propuestas, puede };
};
const marcaDeRuta = async (c: Context<App>) => {
  const m = await marcaPorId(c.env.DB, Number(c.req.param('marca')));
  const rec = await registroVisible(c, m.company_id, 'company');
  await cambiaMarcas(c, rec);
  return { m, rec };
};
api.get('/records/company/:id/marcas', async (c) => c.json(await verMarcas(c, await registroVisible(c, Number(c.req.param('id')), 'company'))));
// { agregar?, descartar?, proponer? }: listas de nombres. «proponer» las deja para confirmar (el conector).
api.post('/records/company/:id/marcas', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')), 'company');
  await cambiaMarcas(c, rec);
  await cambiarMarcas(c.env.DB, c.get('ctx'), rec.id, await c.req.json());
  return c.json(await verMarcas(c, rec));
});
// La marca de un contacto o negocio (marcasRegistros.ts): la elige quien puede cambiar el registro. { agregar?, quitar? }: ids o nombres.
const marcaRegistro = async (c: Context<App>, cambia: boolean) => {
  const rec = await registroVisible(c, Number(c.req.param('id')), c.req.param('tipo') as ObjectType), user = c.get('ctx').user;
  const deja = !esOperaciones(user) && !(esMarketing(user) && rec.object_type === 'deal');
  if (cambia) {
    if (!deja) throw new HttpError(403, 'La marca de un contacto o negocio la cambia quien lo tiene, su back office o un administrador.');
    await puedeOc(c, rec);
    await cambiarMarcasDe(c.env.DB, c.get('ctx'), rec, await c.req.json());
  }
  return verMarcasDe(c.env.DB, rec, cambia || (deja && await dejaCargarOc(c, rec)));
};
api.get('/records/:tipo{contact|deal}/:id/marcas', async (c) => c.json(await marcaRegistro(c, false)));
api.post('/records/:tipo{contact|deal}/:id/marcas', async (c) => c.json(await marcaRegistro(c, true)));
// Ordenar lo anterior: los contactos y negocios sin marca que el Hub reconoce, y confirmarlos o descartarlos en lote.
api.get('/records/company/:id/marcas/ordenar', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')), 'company');
  await cambiaMarcas(c, rec);
  return c.json(await porOrdenar(c.env.DB, c.get('ctx').user, rec.id, await pipelinesQueVe(c)));
});
api.post('/records/company/:id/marcas/ordenar', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')), 'company');
  await cambiaMarcas(c, rec);
  return c.json(await ordenar(c.env.DB, c.get('ctx'), rec.id, await pipelinesQueVe(c), await c.req.json()));
});
// Lo de una marca: ?que=contactos, negocios o bocetos, lo que esa persona ve.
api.get('/marcas/:marca{[0-9]+}/registros', async (c) => {
  const m = await marcaPorId(c.env.DB, Number(c.req.param('marca'))), que = c.req.query('que'), user = c.get('ctx').user;
  await empresaOSuGrupo(c, m.company_id);
  const pipes = await pipelinesQueVe(c), marca = { id: m.id, nombre: m.nombre };
  if (que === 'contactos' || que === 'negocios') return c.json({ marca, [que]: await registrosDeMarca(c.env.DB, user, m.id, que === 'contactos' ? 'contact' : 'deal', pipes) });
  if (que !== 'bocetos') throw new HttpError(400, '`que` es contactos, negocios o bocetos.');
  return c.json({ marca, bocetos: esMarketing(user) ? [] : await bocetosDeMarca(c.env.DB, user, m, pipes, idsUltimaVersion) });
});
api.get('/marcas/pendientes', async (c) => {
  const user = c.get('ctx').user;
  if (esOperaciones(user) || esMarketing(user) || user.role === 'viewer') return c.json({ empresas: [] });
  return c.json(await pendientesDe(c.env.DB, user, c.req.query('todas') === '1'));
});
api.post('/marcas/buscar', async (c) => { requireRole(c.get('ctx'), 'admin'); return c.json(await proponerMarcas(c.env.DB, true)); });
api.patch('/marcas/:marca', async (c) => {
  const { m, rec } = await marcaDeRuta(c);
  await renombrarMarca(c.env.DB, c.get('ctx'), m, (await c.req.json<{ nombre?: unknown }>()).nombre);
  return c.json(await verMarcas(c, rec));
});
api.delete('/marcas/:marca', async (c) => {
  const { m, rec } = await marcaDeRuta(c);
  await quitarMarca(c.env.DB, c.get('ctx'), m);
  return c.json(await verMarcas(c, rec));
});
// La imagen que se muestra en lugar del nombre: un formulario con «foto», o JSON con base64, url o logo_id (uno de los ya cargados).
api.get('/marcas/:marca/imagen', async (c) => {
  const m = await marcaPorId(c.env.DB, Number(c.req.param('marca')));
  await empresaOSuGrupo(c, m.company_id);
  return servirImagen(c.env, m);
});
api.on(['POST', 'DELETE'], '/marcas/:marca/imagen', async (c) => {
  const { m, rec } = await marcaDeRuta(c);
  const json = c.req.method === 'POST' && (c.req.header('content-type') ?? '').includes('json') ? await c.req.json<Record<string, unknown>>() : null;
  if (json?.logo_id) await imagenDeLogo(c.env, m, await logoPorId(c.env.DB, Number(json.logo_id)));
  else await ponerImagen(c.env, m, c.req.method === 'DELETE' ? null : await (json ? await imagenDeJson(json) : await fotoSubida(c)).arrayBuffer());
  return c.json(await verMarcas(c, rec));
});
// El archivo, desde Drive. Lo que el CRM sabe mostrar va «inline» (el SVG, encerrado: sin scripts ni nada de afuera);
// lo demás (AI, CDR, EPS…), siempre como descarga.
api.get('/logos/:id/archivo', async (c) => {
  const l = await logoPorId(c.env.DB, Number(c.req.param('id')));
  await empresaOSuGrupo(c, l.company_id);
  const res = await bajarArchivo(c.env, l.drive_id);
  const inline = !!l.vista && !c.req.query('descargar');
  const headers: Record<string, string> = {
    'content-type': inline ? (l.vista === 'pdf' ? 'application/pdf' : l.mime ?? 'application/octet-stream') : 'application/octet-stream',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(l.nombre)}`,
    'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff',
  };
  if (l.vista === 'svg') headers['content-security-policy'] = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'";
  return new Response(res.body, { headers });
});

// Dónde se guardan (Configuración → Integraciones): la carpeta o unidad compartida de Drive y con qué usuario se entra.
api.get('/integrations/bocetos', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json({ ...(await driveConfig(c.env)), cuenta_de_servicio: !!c.env.GOOGLE_SA_JSON });
});
api.put('/integrations/bocetos', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await guardarDriveConfig(c.env, await c.req.json()));
});
api.get('/integrations/bocetos/probar', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await probarDrive(c.env));
});

// Estado de las conexiones con ClickUp y Finnegans, y correrlas a mano.
// ---------- Producción (produccion.ts): los PDV de ClickUp con sus artículos, editables desde el CRM ----------

api.get('/produccion', async (c) => {
  const q = c.req.query();
  const unidades = q.unidades ? q.unidades.split(',').map((u) => u.trim()).filter(Boolean) : undefined;
  return c.json(await vistaProduccion(c.env.DB, c.get('ctx').user, { unidades, cerrados: q.cerrados === '1', creado_desde: q.creado_desde, creado_hasta: q.creado_hasta,
    fechas_estado: q.fechas_estado === '1' }));
});
api.get('/produccion/config', async (c) => c.json(await produccionConfig(c.env.DB)));
api.put('/produccion/config', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const cambio = await c.req.json<Record<string, unknown>>();
  // La réplica a ClickUp está apagada desde el 10/12/2026 y ya no se usa ClickUp (Rodrigo, 18/12/2026): no se vuelve a
  // prender, ni desde la pantalla ni desde el conector. Solo en local (DEV_USER_EMAIL) las pruebas la prenden para
  // probar el código de ClickUp, que sigue estando.
  if (cambio?.replica_clickup === true && !c.env.DEV_USER_EMAIL && !(await replicaClickup(c.env.DB))) {
    throw new HttpError(409, 'La réplica a ClickUp está apagada y no se vuelve a prender: Producción se maneja solo en el Hub.');
  }
  return c.json(await guardarProduccionConfig(c.env.DB, cambio));
});
// «Traer pedidos nuevos» (produccionSincro.ts): los pedidos de venta nuevos de Finnegans y sus PDV, ya. Administradores y
// Producción (no los de solo lectura); para todos juntos, una vez cada 2 minutos y hasta 15 por hora.
api.post('/produccion/traer-pedidos', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const r = await traerPedidosNuevos(c.env, ctx);
  return c.json({ ...r, texto: textoTraer(r) });
});
// El N° de PDV de un negocio, elegido de una lista (pdvNegocio.ts): los pedidos de venta del Hub que coinciden con lo escrito
// (número o cliente) o, sin texto, los recientes de las empresas del negocio que todavía no tienen negocio.
api.get('/negocios/pdv-pedidos', async (c) => {
  const deal = Number(c.req.query('deal')) || null;
  return c.json(await pedidosParaNegocio(c.env.DB, c.get('ctx'), { q: c.req.query('q'), deal }));
});
// Si el número todavía no está en el Hub: traer los pedidos nuevos de Finnegans desde ahí (también el lado comercial; mismo
// turno de 2 minutos que el botón de Producción).
api.post('/negocios/pdv-pedidos/traer', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const r = await traerPedidosNuevos(c.env, ctx, { desdeNegocio: true });
  return c.json({ ...r, texto: textoTraer(r) });
});
// La última vez que se trajeron y cuándo se puede de nuevo (para el botón).
api.get('/produccion/traer-pedidos', async (c) => c.json(await estadoTraerPedidos(c.env.DB, c.get('ctx').user)));
// Un producto con talles, todos sus talles a la vez (talles.ts): { tareas: [...], campo, valor }. Va antes que «/:task».
api.patch('/produccion/grupo', async (c) => {
  const b = await c.req.json<{ tareas?: unknown; campo?: string; valor?: unknown; boceto?: unknown }>();
  const previos = await itemsAntes(c.env, b.campo, b.tareas);
  const r = await editarProduccionGrupo(c.env, c.get('ctx'), b.tareas, String(b.campo ?? ''), b.valor, b.boceto);
  return c.json({ ...r, ...(await entregaRealDesdeProduccion(c.env, c.get('ctx'), b.campo, Array.isArray(b.tareas) ? b.tareas.map(String) : [], previos)) });
});
// Editar en lote (la barra de selección de la tabla): { tareas: [artículos y/o PDV], campo, valor, modo?, con_articulos? }.
// Devuelve cuántos se cambiaron, cuáles no y por qué, y cómo quedaron los PDV tocados. Va antes que «/:task».
api.post('/produccion/lote', async (c) => {
  const ctx = c.get('ctx');
  const b = await c.req.json<{ tareas?: unknown; campo?: unknown; valor?: unknown; modo?: unknown; con_articulos?: unknown; boceto?: unknown }>();
  const previos = await itemsAntes(c.env, b.campo, b.tareas);
  const r = await editarProduccionLote(c.env, ctx, b);
  return c.json({ ...r, ...(r.cambiados ? await entregaRealDesdeProduccion(c.env, ctx, b.campo, r.cambiadas, previos) : {}) });
});
// Cómo está el boceto de uno o varios artículos: { tareas, boceto: 'aprobado' | 'falta' | 'no_lleva' | 'para_aprobar' | 'sin_logo' | null } (null saca lo marcado).
// Va aparte del estado (bocetoProduccion.ts). Producción y administradores.
api.post('/produccion/boceto', async (c) => c.json(await marcarBoceto(c.env, c.get('ctx'), await c.req.json())));
// Vincular a mano una OC suelta del pedido a un producto, o sacarla: { tareas, oc, accion: 'vincular' | 'sacar' } (ocManual.ts).
// Producción y administradores. No escribe nada en Finnegans.
api.post('/produccion/oc', async (c) => c.json(await vincularOc(c.env, c.get('ctx'), await c.req.json())));
// El aviso a las comerciales de lo que ya está en el impresor sin boceto, a mano: para probarlo. Avisa a gente de verdad.
api.post('/produccion/avisos-boceto', async (c) => { requireRole(c.get('ctx'), 'admin'); return c.json(await avisarFaltaBoceto(c.env, { ya: true })); });
// Los proveedores e impresores de Producción con su empresa, su uso y los que parecen repetidos. Va antes que «/:task».
api.get('/produccion/opciones', async (c) => c.json(await listaOpciones(c.env.DB)));
// Combinar repetidos: { campo, de: [option_id…], a: option_id }. Los productos pasan a `a`; los otros salen de los desplegables.
api.post('/produccion/opciones/combinar', async (c) => {
  const b = await c.req.json<{ campo?: unknown; de?: unknown; a?: unknown }>();
  return c.json(await combinarOpciones(c.env.DB, c.get('ctx'), b.campo, b.de, b.a));
});
// El mail para mandarle el pedido a un proveedor o impresor: { company_id, mail } (vacío lo saca). Producción y admin.
api.put('/produccion/opciones/mail', async (c) => {
  const b = await c.req.json<{ company_id?: unknown; mail?: unknown }>();
  return c.json({ opciones: await guardarMailProduccion(c.env.DB, c.get('ctx'), b.company_id, b.mail) });
});
// Un proveedor o impresor nuevo para la lista de Producción: { campo: 'proveedor' | 'impresor', nombre }. Va antes que «/:task».
api.post('/produccion/opciones', async (c) => {
  const b = await c.req.json<{ campo?: unknown; nombre?: unknown; company_id?: unknown }>();
  return c.json(await agregarOpcion(c.env.DB, c.get('ctx'), b.campo, b.nombre, b.company_id));
});
// Empresas para elegir al agregar un proveedor o impresor (todas, también clientes; solo nombre, CUIT y relación): ?q=.
api.get('/produccion/opciones/empresas', async (c) => c.json(await buscarEmpresasParaOpcion(c.env.DB, c.get('ctx'), c.req.query('q'))));
// Las piezas de un artículo desglosado: { nombres: [] } (la primera vez, dos o más) o { nombre } para sumar una.
api.post('/produccion/:task/piezas', async (c) => {
  const b = await c.req.json<{ nombre?: unknown; nombres?: unknown }>();
  return c.json(await agregarPiezas(c.env, c.get('ctx'), c.req.param('task'), b.nombres ?? b.nombre));
});
// Una foto que llega de la pantalla (multipart «foto») o de Claude (JSON { base64, tipo } o { url }).
async function fotoSubida(c: Context<App>) {
  const file = (c.req.header('content-type') ?? '').includes('multipart/form-data')
    ? await c.req.formData().then((f) => f.get('foto')).then((x) => (x instanceof File ? x : null))
    : await imagenDeJson(await c.req.json<Record<string, unknown>>());
  if (!file) throw new HttpError(400, 'Elegí una foto.');
  return file;
}
// Subartículos que creó Producción (piezas de un kit): renombrar { nombre } y borrar. La foto (fotoSubida; DELETE la saca), también
// de los artículos del pedido. Permisos en produccion.ts (subarticulo).
api.patch('/produccion/:task/pieza', async (c) => {
  const b = await c.req.json<{ nombre?: unknown }>();
  return c.json(await renombrarPieza(c.env, c.get('ctx'), c.req.param('task'), b.nombre));
});
api.delete('/produccion/:task/pieza', async (c) => c.json(await borrarPieza(c.env, c.get('ctx'), c.req.param('task'))));
api.get('/produccion/:task/foto', async (c) => {
  // Quien no ve Producción la abre solo con la dirección que le dio el Hub (`v`).
  const u = c.get('ctx').user;
  return servirFotoPieza(c.env, c.req.param('task'), c.req.query('v') ?? (esVentas(u) || esDeposito(u) ? '' : undefined));
});
api.post('/produccion/:task/foto', async (c) => c.json(await fotoPieza(c.env, c.get('ctx'), c.req.param('task'), await fotoSubida(c))));
api.delete('/produccion/:task/foto', async (c) => c.json(await fotoPieza(c.env, c.get('ctx'), c.req.param('task'), null)));
// Un artículo marcado «Quitado en Finnegans» (cambiosFinnegans.ts): { accion: 'anular' | 'mantener' }. Producción y administradores.
api.post('/produccion/:task/quitado-finnegans', async (c) => {
  const b = await c.req.json<{ accion?: unknown }>();
  return c.json(await resolverQuitado(c.env, c.get('ctx'), c.req.param('task'), b.accion));
});
// La cantidad que cambió en Finnegans con el artículo ya arrancado: {accion: 'usar' | 'mantener'} (cambiosFinnegans.ts).
api.post('/produccion/:task/cantidad-finnegans', async (c) => {
  const b = await c.req.json<{ accion?: unknown }>();
  return c.json(await resolverCantidad(c.env, c.get('ctx'), c.req.param('task'), b.accion));
});
// El mail al impresor de un artículo (mailImpresor.ts): armado, con lo que falta y los archivos para adjuntar; no manda nada.
api.get('/produccion/:task/borrador-impresor', async (c) => c.json(await borradorImpresor(c.env, c.get('ctx').user, c.req.param('task'))));
// Cargar en sus productos el boceto o el logo que falta: JSON { como: boceto | logo, tareas, id } (uno de `opciones`) o, subido, un
// formulario con `como`, `tareas` (JSON), `archivo` y `curvas`. Devuelve el mail armado de nuevo y qué quedó en cada producto.
api.post('/produccion/:task/mail-impresor/archivo', async (c) => {
  const ctx = c.get('ctx'), task = c.req.param('task');
  let r: Awaited<ReturnType<typeof asociarArchivo>>;
  if ((c.req.header('content-type') ?? '').includes('multipart/form-data')) {
    const f = await c.req.formData(), archivo = f.get('archivo');
    if (!(archivo instanceof File)) throw new HttpError(400, 'Falta el archivo.');
    let tareas: unknown;
    try { tareas = JSON.parse(String(f.get('tareas'))); } catch { throw new HttpError(400, 'Falta decir de qué producto es.'); }
    r = await asociarArchivo(c.env, ctx, task, { como: f.get('como'), tareas, archivo, curvas: typeof f.get('curvas') === 'string' ? String(f.get('curvas')) : null });
  } else {
    const b = await c.req.json<{ como?: unknown; tareas?: unknown; id?: unknown }>();
    r = await asociarArchivo(c.env, ctx, task, { como: b.como, tareas: b.tareas, id: b.id });
  }
  c.executionCtx.waitUntil(procesarSalidaClickup(c.env).catch(() => undefined));
  return c.json({ ...r, mail: await borradorImpresor(c.env, ctx.user, task) });
});
// Mandarlo desde la casilla de quien lo pide: { para, asunto, cuerpo, adjuntos: { tarea: { boceto, logo } }, sin_lo_que_falta, clave }.
api.post('/produccion/:task/mail-impresor', async (c) => c.json(await mandarMailImpresor(c.env, c.get('ctx'), c.req.param('task'), await c.req.json())));
api.patch('/produccion/:task', async (c) => {
  const b = await c.req.json<{ campo?: string; valor?: unknown; boceto?: unknown; pisar_piezas?: boolean }>();
  if (b.pisar_piezas !== true && c.req.header('x-confirmar') !== 'piezas') await confirmarPiezas(c.env, c.get('ctx'), c.req.param('task'), String(b.campo ?? ''), b.valor);
  const previos = await itemsAntes(c.env, b.campo, [c.req.param('task')]);
  const pdv = await editarProduccion(c.env, c.get('ctx'), c.req.param('task'), String(b.campo ?? ''), b.valor, { boceto: b.boceto });
  return c.json({ pdv, ...(await entregaRealDesdeProduccion(c.env, c.get('ctx'), b.campo, [c.req.param('task')], previos)) });
});
// Cómo estaba cada artículo antes de cambiarle la entrega, para que el aviso diga cuál se movió (itemsEntrega.ts).
const itemsAntes = async (env: Env, campo: unknown, tareas: unknown) => (campo === 'entrega_real' && Array.isArray(tareas)
  ? itemsAntesDe(env.DB, await pedidosDeTareas(env.DB, tareas.map(String))) : undefined);
// Producción le cambió la «Entrega real» a un PDV o a un artículo: la fecha real del pedido, su historial y el aviso al
// comercial y su back office (entregaReal.ts), como cuando Logística la mueve en el Cronograma.
async function entregaRealDesdeProduccion(env: Env, ctx: Ctx, campo: unknown, tareas: string[], previos?: ItemsAntes) {
  if (campo !== 'entrega_real') return {};
  return { entrega_real: await actualizarEntregaReal(env, ctx, await pedidosDeTareas(env.DB, tareas), 'en Producción', { previos }) };
}
// ---------- Notas de producto (notasproducto.ts): lo que pasó con un producto de importador, atado a su SKU ----------
// Las ven todos (también Ventas, que vende el producto); las escriben Producción y los administradores.

api.get('/productos/notas', async (c) => {
  const q = c.req.query();
  return c.json(await productosConNotas(c.env.DB, { buscar: q.q, tipo: q.tipo, gravedad: q.gravedad, archivadas: q.archivadas === '1' }));
});
// Los productos vendidos (pantalla «Productos»): totales sin clientes ni precios, para todos los perfiles.
api.get('/productos/vendidos', async (c) => {
  const q = c.req.query();
  return c.json(await productosVendidos(c.env.DB, { buscar: q.q, orden: q.orden }));
});
api.get('/productos/sku/:sku', async (c) => c.json(await fichaProducto(c.env, c.get('ctx').user, c.req.param('sku'))));
// Una nota nueva: JSON o, con fotos, un formulario (texto, tipo, gravedad, todos_colores, record_id, task_id, producto y
// `foto` repetido, una vez por foto).
api.post('/productos/sku/:sku/notas', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  if ((c.req.header('content-type') ?? '').includes('multipart/form-data')) {
    const form = await c.req.formData();
    const datos: Record<string, unknown> = {};
    for (const k of ['texto', 'tipo', 'gravedad', 'todos_colores', 'record_id', 'task_id', 'producto']) { const v = form.get(k); if (typeof v === 'string') datos[k] = v; }
    const fotos = form.getAll('foto').filter((f): f is File => f instanceof File);
    return c.json(await crearNotaProducto(c.env, ctx, c.req.param('sku'), datos, fotos), 201);
  }
  return c.json(await crearNotaProducto(c.env, ctx, c.req.param('sku'), await c.req.json()), 201);
});
api.patch('/productos/notas/:id', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  return c.json(await editarNotaProducto(c.env, ctx, Number(c.req.param('id')), await c.req.json()));
});
api.delete('/productos/notas/:id', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  return c.json(await borrarNotaProducto(c.env, ctx, Number(c.req.param('id'))));
});
// Las fotos de una nota: agregar (formulario con `foto` repetido), sacar una y verla. «/notas/:id/foto» es la primera.
api.post('/productos/notas/:id/fotos', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  const form = await c.req.formData();
  return c.json(await agregarFotosNota(c.env, ctx, Number(c.req.param('id')), form.getAll('foto').filter((f): f is File => f instanceof File)), 201);
});
api.delete('/productos/notas/fotos/:fotoId', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx);
  return c.json(await borrarFotoNota(c.env, ctx, Number(c.req.param('fotoId'))));
});
api.get('/productos/notas/fotos/:fotoId', async (c) => fotoNotaProducto(c.env, Number(c.req.param('fotoId'))));
api.get('/productos/notas/:id/foto', async (c) => primeraFotoNota(c.env, Number(c.req.param('id'))));

// ---------- No conformidades (noConformidades.ts, docs/NO-CONFORMIDADES.md) ----------
// Los permisos (quién ve, carga, trata y borra) están en noConformidades.ts: valen igual para la pantalla y para Claude.
api.get('/no-conformidades', async (c) => c.json(await listarNc(c.env.DB, c.get('ctx'), c.req.query())));
api.get('/no-conformidades/opciones', async (c) => c.json({ ...opcionesNc(), puede: permisosNc(c.get('ctx').user) }));
api.get('/no-conformidades/pedido/:id{[0-9]+}/articulos', async (c) => c.json(await articulosDePedido(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
// Parte 5 (ncNumeros.ts, ncPlazos.ts): los números y, para probar, el recordatorio de hoy (administradores).
api.get('/no-conformidades/numeros', async (c) => c.json(await numerosNc(c.env.DB, c.get('ctx'), { desde: c.req.query('desde'), hasta: c.req.query('hasta') })));
api.post('/no-conformidades/recordatorios', async (c) => c.json(await recordatoriosAhora(c.env, c.get('ctx'))));
// Parte 6 (ncRelacion.ts): las alertas por producto y las parecidas de una.
api.get('/no-conformidades/alertas', async (c) => c.json(await alertasNc(c.env.DB, c.get('ctx'), { dias: c.req.query('dias') })));
api.get('/no-conformidades/:id{[0-9]+}/parecidas', async (c) => c.json(await parecidasNc(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.get('/no-conformidades/avisos', async (c) => c.json(await verNcAvisosConfig(c.env.DB, c.get('ctx'))));
api.put('/no-conformidades/avisos', async (c) => c.json(await guardarNcAvisosConfig(c.env.DB, c.get('ctx'), await c.req.json())));
// Importar lo de Formas Studio (ncImportar.ts): lo usa una vez el workflow de Studio, con el token de un administrador.
api.post('/no-conformidades/importar', async (c) => c.json(await importarNc(c.env, c.get('ctx'), await c.req.json())));
api.put('/no-conformidades/importar/:sid{NC-[0-9]+}/adjuntos/:fid', async (c) => c.json(await importarAdjuntoNc(c.env, c.get('ctx'), c.req.param('sid'), c.req.param('fid'),
  decodeURIComponent(c.req.header('x-nombre') ?? ''), c.req.header('content-type') ?? '', await c.req.arrayBuffer())));
api.post('/no-conformidades/:id{[0-9]+}/notas', async (c) => c.json(await notaNc(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json()), 201));
api.post('/no-conformidades/:id{[0-9]+}/tomar', async (c) => c.json(await tomarNcRuta(c.env, c.get('ctx'), Number(c.req.param('id')))));
api.post('/no-conformidades', async (c) => c.json(await crearNc(c.env, c.get('ctx'), await c.req.json()), 201));
api.get('/no-conformidades/:id{[0-9]+}', async (c) => c.json(await verNc(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.patch('/no-conformidades/:id{[0-9]+}', async (c) => c.json(await editarNc(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));
api.delete('/no-conformidades/:id{[0-9]+}', async (c) => c.json(await borrarNc(c.env, c.get('ctx'), Number(c.req.param('id')))));
api.post('/no-conformidades/:id{[0-9]+}/adjuntos', async (c) => {
  const form = await c.req.formData();
  return c.json(await adjuntarNc(c.env, c.get('ctx'), Number(c.req.param('id')), form.getAll('archivo').filter((f): f is File => f instanceof File)), 201);
});
api.get('/no-conformidades/adjuntos/:aid{[0-9]+}', async (c) => verAdjuntoNc(c.env, c.get('ctx'), Number(c.req.param('aid'))));
api.delete('/no-conformidades/adjuntos/:aid{[0-9]+}', async (c) => c.json(await quitarAdjuntoNc(c.env, c.get('ctx'), Number(c.req.param('aid')))));

// ---------- Charla semanal con la IA (charlas.ts, docs/CHARLAS.md) ----------
// Cada una ve y revisa lo suyo (el back office, también lo de quienes atiende; los administradores, todo). La charla la empieza
// solo la vendedora. La configuración, los administradores.
api.get('/charlas', async (c) => c.json(await listarCharlas(c.env.DB, c.get('ctx'), c.req.query())));
api.get('/charlas/equipo', async (c) => c.json(await charlasDelEquipo(c.env.DB, c.get('ctx'), c.req.query('semana'))));
api.post('/charlas/recordar', async (c) => c.json(await recordarCharla(c.env, c.get('ctx'), await c.req.json().catch(() => ({})))));
api.get('/charlas/mia', async (c) => c.json(await charlaDeLaSemana(c.env, c.get('ctx'), num(c.req.query('user_id')), c.executionCtx)));
api.get('/charlas/inicio', async (c) => c.json(await charlaParaInicio(c.env, c.get('ctx'), c.executionCtx)));
api.get('/charlas/config', async (c) => c.json(await verCharlasConfig(c.env, c.get('ctx'))));
api.put('/charlas/config', async (c) => c.json(await guardarCharlasConfig(c.env, c.get('ctx'), await c.req.json())));
api.get('/charlas/:id{[0-9]+}', async (c) => c.json(await verCharla(c.env, c.get('ctx'), Number(c.req.param('id')), c.executionCtx)));
api.post('/charlas/:id{[0-9]+}/agenda', async (c) => c.json(await rearmarAgenda(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.post('/charlas/:id{[0-9]+}/iniciar', async (c) => c.json(await iniciarCharla(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json().catch(() => ({})))));
api.post('/charlas/:id{[0-9]+}/temas', async (c) => c.json(await cambiarTemas(c.env, c.get('ctx'), c.executionCtx, Number(c.req.param('id')), await c.req.json())));
api.post('/charlas/:id{[0-9]+}/mail/borrador', async (c) => c.json(await mailDeTema(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));
api.post('/charlas/:id{[0-9]+}/mail', async (c) => c.json(await mandarMailDeTema(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));
api.put('/charlas/modo', async (c) => c.json(await guardarModo(c.env.DB, c.get('ctx'), (await c.req.json().catch(() => ({})) as { modo?: unknown }).modo)));
api.post('/charlas/:id{[0-9]+}/terminar', async (c) => c.json(await terminarCharla(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json(), c.executionCtx)));
api.post('/charlas/:id{[0-9]+}/aprobar-todas', async (c) => c.json(await aprobarTodas(c.env, c.get('ctx'), c.executionCtx, Number(c.req.param('id')), await c.req.json().catch(() => ({})))));
api.post('/charlas/propuestas/:id{[0-9]+}', async (c) => c.json(await revisarPropuesta(c.env, c.get('ctx'), c.executionCtx, Number(c.req.param('id')), await c.req.json())));

// ---------- Buzón de ideas (ideas.ts): Chispín, abajo a la derecha. Todos proponen y votan; los administradores las marcan ----------

api.get('/ideas', async (c) => c.json(await listarIdeas(c.env.DB, c.get('ctx').user)));
api.post('/ideas', async (c) => c.json(await crearIdea(c.env.DB, c.get('ctx'), await c.req.json()), 201));
api.patch('/ideas/:id', async (c) => c.json(await editarIdea(c.env.DB, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));
api.delete('/ideas/:id', async (c) => c.json(await borrarIdea(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.put('/ideas/:id/voto', async (c) => c.json(await votarIdea(c.env.DB, c.get('ctx'), Number(c.req.param('id')), true)));
api.delete('/ideas/:id/voto', async (c) => c.json(await votarIdea(c.env.DB, c.get('ctx'), Number(c.req.param('id')), false)));
api.post('/ideas/:id/estado', async (c) => c.json(await cambiarEstadoIdea(c.env.DB, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));

// ---------- Recorridos (recorridos.ts): los encargos al recorrido y la base de destinos ----------
// Para todos los perfiles (también Ventas): cada uno carga y ve lo suyo; Logística, todo.

api.get('/recorridos/agenda', async (c) => c.json(await agenda(c.env, c.get('ctx').user, c.req.query())));
api.get('/recorridos/sugerencias', async (c) => c.json(await sugerenciasRecorrido(c.env, c.get('ctx').user, (p) => c.executionCtx.waitUntil(p))));
api.get('/recorridos/destinos', async (c) => c.json(await buscarDestinos(c.env, c.get('ctx').user, String(c.req.query('q') ?? ''))));
api.get('/recorridos/destino', async (c) => c.json(await diasDelDestino(c.env, c.get('ctx').user, c.req.query(), (p) => c.executionCtx.waitUntil(p))));
api.get('/recorridos/libreta', async (c) => c.json(await listarDestinos(c.env, c.get('ctx').user)));
// Buscar en el mapa las direcciones de la libreta que todavía no se buscaron (de a pocas; la pantalla repite).
api.post('/recorridos/libreta/mapa', async (c) => c.json(await ubicarDestinos(c.env)));
// Empresas con varias sucursales: juntar destinos, cambiar el grupo, deshacerlo.
api.post('/recorridos/grupos', async (c) => c.json(await agrupar(c.env.DB, c.get('ctx'), await c.req.json())));
api.patch('/recorridos/grupos/:id', async (c) => c.json(await editarGrupo(c.env.DB, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));
api.post('/recorridos/grupos/:id/sacar', async (c) => c.json(await desagrupar(c.env.DB, c.get('ctx'), Number(c.req.param('id')), await c.req.json().catch(() => ({})))));
// Completar con IA las direcciones de la libreta (localidad, provincia, el punto en el mapa): solo lo que está ≥ 90 % seguro.
api.post('/recorridos/libreta/ia', async (c) => c.json(await completarDestinos(c.env, c.get('ctx'), await c.req.json().catch(() => ({})))));
api.post('/recorridos/libreta', async (c) => c.json(await guardarDestino(c.env, c.get('ctx'), null, await c.req.json())));
api.patch('/recorridos/libreta/:id', async (c) => c.json(await guardarDestino(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));
api.get('/recorridos/encargos', async (c) => {
  const q = c.req.query();
  return c.json(await listarEncargos(c.env.DB, c.get('ctx').user, { desde: q.desde, hasta: q.hasta, todos: q.todos === '1', estado: q.estado, usuario: Number(q.usuario) || undefined,
    record_id: Number(q.record_id) || undefined }));
});
api.post('/recorridos/encargos', async (c) => c.json(await crearEncargo(c.env, c.get('ctx'), await c.req.json())));
// Uno solo: el propio o, fuera del perfil Ventas, cualquiera.
const encargoVisible = async (c: { env: Env; get: (k: 'ctx') => Ctx }, id: number) => {
  const e = await encargoPorId(c.env.DB, id);
  const u = c.get('ctx').user;
  if (esVentas(u) && e.user_id !== u.id && (e.user_id == null || !atiende(u).includes(e.user_id))) throw new HttpError(403, 'Es un encargo de otra persona.');
  return e;
};
api.get('/recorridos/encargos/:id', async (c) => c.json(await encargoVisible(c, Number(c.req.param('id')))));
api.patch('/recorridos/encargos/:id', async (c) => c.json(await editarEncargo(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));
// Fotos y archivos del encargo (encargoAdjuntos.ts): un formulario con `archivo` (la pantalla) o JSON con base64 o url (el
// conector). Los permisos son los del encargo.
api.post('/recorridos/encargos/:id/adjuntos', async (c) => {
  const id = Number(c.req.param('id'));
  if ((c.req.header('content-type') ?? '').includes('multipart/form-data')) {
    const fd = await c.req.formData();
    const archivo = fd.get('archivo');
    if (!(archivo instanceof File)) throw new HttpError(400, 'Falta el archivo.');
    return c.json(await subirAdjuntoEncargo(c.env, c.get('ctx'), id, archivo, { ancho: fd.get('ancho'), alto: fd.get('alto') }));
  }
  const b = await c.req.json().catch(() => ({}));
  return c.json(await subirAdjuntoEncargo(c.env, c.get('ctx'), id, await archivoDeJson(b), {}));
});
api.get('/recorridos/encargos/adjuntos/:id', async (c) => servirAdjuntoEncargo(c.env, c.get('ctx').user, Number(c.req.param('id')), c.req.query('descargar') === '1'));
api.delete('/recorridos/encargos/adjuntos/:id', async (c) => c.json(await quitarAdjuntoEncargo(c.env, c.get('ctx'), Number(c.req.param('id')))));
api.post('/recorridos/encargos/:id/remito', async (c) => {
  await encargoVisible(c, Number(c.req.param('id')));
  return c.json(await numerarRemito(c.env.DB, c.get('ctx'), Number(c.req.param('id'))));
});
api.get('/recorridos/encargos/:id/remito', async (c) => c.html(await remitoHtml(c.env.DB, c.get('ctx').user, Number(c.req.param('id')))));
api.get('/recorridos/config', async (c) => {
  const x = await recorridosConfig(c.env.DB);
  return c.json(c.get('ctx').user.role === 'admin' ? x : { remito_pv: x.remito_pv, remito_ultimo: x.remito_ultimo });
});
api.put('/recorridos/config', async (c) => c.json(await guardarRecorridosConfig(c.env.DB, c.get('ctx'), await c.req.json())));
api.post('/recorridos/historial', async (c) => c.json(await importarHistorial(c.env, c.get('ctx'), await c.req.json().catch(() => ({})))));

// ---------- Muestras (muestras.ts, docs/MUESTRAS.md): la pestaña Muestras de Recorridos ----------
// Quién ve y edita lo decide muestras.ts (admin y Back office, todas; Ventas, las suyas; Marketing no entra a Recorridos).
api.get('/recorridos/muestras', async (c) => c.json(await listarMuestras(c.env, c.get('ctx').user, c.req.query())));
api.post('/recorridos/muestras', async (c) => c.json(await crearMuestra(c.env, c.get('ctx'), await c.req.json())));
api.post('/recorridos/muestras/lote', async (c) => c.json(await moverMuestras(c.env, c.get('ctx'), await c.req.json())));
api.get('/recorridos/muestras/:id', async (c) => c.json(await verMuestra(c.env, c.get('ctx').user, Number(c.req.param('id')))));
api.patch('/recorridos/muestras/:id', async (c) => c.json(await editarMuestra(c.env, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));
// El viaje de una muestra (retirar del proveedor, llevar al cliente, retirar del cliente): GET propone el encargo; POST lo
// carga, con lo propuesto salvo lo que se mande (fecha es obligatoria; destino, si no se encontró uno).
api.get('/recorridos/muestras/:id/viaje', async (c) => c.json(await propuestaViaje(c.env, c.get('ctx').user, Number(c.req.param('id')), c.req.query('viaje'))));
api.post('/recorridos/muestras/:id/viaje', async (c) => {
  const id = Number(c.req.param('id')), b = await c.req.json<Record<string, unknown>>();
  const p = await propuestaViaje(c.env, c.get('ctx').user, id, b.viaje);
  if (!b.destino && !p.destino) throw new HttpError(400, 'No encontré a dónde va: decí el destino (lugar_id, company_id o nombre y dirección).');
  return c.json(await crearEncargo(c.env, c.get('ctx'), {
    llevar: p.llevar, retirar: p.retirar, record_id: p.record_id ?? undefined, notas: p.notas, ...b,
    destino: (b.destino as Record<string, unknown> | undefined) ?? { company_id: p.destino!.company_id },
    muestra_id: id, muestra_viaje: b.viaje,
  }));
});

// ---------- Cronograma (cronograma.ts): entregas, ingresos, retiros y egresos por día, y la ruta de cada día ----------

// «Hoy en el depósito» (deposito.ts): lo atrasado sin hacer, hoy y el próximo día hábil, recortado para la mesa (sin plata,
// vendedoras ni la parte comercial). Lo ven Depósito, Logística, Producción y los administradores.
api.get('/deposito/dia', async (c) => {
  const d = await diaDeposito(c.env.DB, c.get('ctx').user, c.req.query('fecha'));
  // ?para_verificar=1: solo las tarjetas con algo controlado que Logística todavía no verificó.
  return c.json({ ...d, motivos: MOTIVOS, ...(c.req.query('para_verificar') === '1' ? { tarjetas: paraVerificar(d) } : {}) });
});
// Buscar un PDV en toda la base (no solo en lo de hoy): sus entregas, retiros e ingresos con su fecha y su estado.
api.get('/deposito/buscar', async (c) => c.json(await buscarPdv(c.env.DB, c.get('ctx').user, c.req.query('pdv'))));
// Los rótulos de las cajas de una entrega, uno por bulto (rotulos.ts, docs/ROTULOS.md).
api.get('/deposito/rotulos', async (c) => c.json(await datosRotulos(c.env, c.get('ctx').user, c.req.query('tarjeta'))));
api.get('/deposito/rotulos/hoja', async (c) => c.html(await hojaRotulos(c.env, c.get('ctx').user, c.req.query()), 200, { 'cache-control': 'private, no-store' }));
// Lo que pide el cliente (clientePide.ts, docs/CLIENTE-PIDE.md): lo que se completó al imprimir, y anotar o quitar lo que pide siempre.
const deRotulos = (c: { get: (k: 'ctx') => Ctx }) => { const ctx = c.get('ctx'); canWrite(ctx); if (!veDeposito(ctx.user)) throw new HttpError(403, 'Los rótulos son de los perfiles Depósito, Logística y Producción.'); return ctx; };
api.get('/deposito/rotulos/cliente/:id', async (c) => {
  if (!veDeposito(c.get('ctx').user)) throw new HttpError(403, 'Los rótulos son de los perfiles Depósito, Logística y Producción.');
  return c.json(await sabeDePedido(c.env.DB, c.get('ctx').user, Number(c.req.param('id')), c.req.query('calle') ?? ''));
});
api.post('/deposito/rotulos/cliente', async (c) => { const ctx = deRotulos(c); return c.json(await guardarDeRotulo(c.env.DB, ctx, await c.req.json())); });
api.post('/deposito/rotulos/pide', async (c) => { const ctx = deRotulos(c); return c.json({ pide: await agregarDesdeRotulo(c.env.DB, ctx, await c.req.json()) }, 201); });
api.delete('/deposito/rotulos/pide/:id', async (c) => {
  const ctx = deRotulos(c), f = await filaPide(c.env.DB, Number(c.req.param('id')));
  if (!puedeQuitarPide(ctx.user, f)) throw new HttpError(403, 'Lo puede quitar quien lo anotó, Logística, Producción o un administrador.');
  await quitarPide(c.env.DB, f.id);
  return c.json({ ok: true });
});
// Lo que el Hub pregunta para aprender (clienteAprende.ts) y lo que lee en la orden de compra y los mails (clienteLee.ts).
api.post('/deposito/rotulos/pregunta', async (c) => { const ctx = deRotulos(c); return c.json(await contestarDeRotulo(c.env.DB, ctx, await c.req.json())); });
api.post('/deposito/rotulos/leer', async (c) => { const ctx = deRotulos(c); return c.json(await leerCodigos(c.env, ctx, await c.req.json())); });
api.delete('/deposito/rotulos/respuesta/:id', async (c) => {
  const ctx = deRotulos(c), f = await filaRespuesta(c.env.DB, Number(c.req.param('id')));
  if (!puedeQuitarPide(ctx.user, f)) throw new HttpError(403, 'La puede corregir quien la contestó, Logística, Producción o un administrador.');
  await quitarRespuesta(c.env.DB, f.id);
  return c.json({ ok: true });
});
// Lo mismo en la ficha de la empresa, «Cómo trabaja este cliente»: lo ve quien ve la empresa; lo cambia quien la puede cambiar, y Logística y Producción.
const cambiaPide = async (c: Parameters<typeof puedeOc>[0], rec: Parameters<typeof puedeOc>[1]) => { if (veDeposito(c.get('ctx').user)) canWrite(c.get('ctx')); else await puedeOc(c, rec); };
api.get('/records/company/:id/pide', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')), 'company');
  const puede = await cambiaPide(c, rec).then(() => true, (e: Error) => { if (e instanceof HttpError) return false; throw e; });
  const [d, sabe] = await Promise.all([pideDeEmpresa(c.env.DB, rec.id), aprendeDeEmpresa(c.env.DB, c.get('ctx').user, rec.id)]);
  return c.json({ ...d, no_pide: sabe.no_pide, preguntas: puede ? sabe.preguntas : [], puede });
});
api.post('/records/company/:id/pregunta', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')), 'company');
  await cambiaPide(c, rec);
  await contestarDeEmpresa(c.env.DB, c.get('ctx'), rec.id, await c.req.json());
  return c.json({ ok: true });
});
api.delete('/records/company/:id/respuestas/:respuesta', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')), 'company');
  await cambiaPide(c, rec);
  const f = await filaRespuesta(c.env.DB, Number(c.req.param('respuesta')));
  if (f.company_id !== rec.id) throw new HttpError(404, 'Esa respuesta no es de esta empresa.');
  await quitarRespuesta(c.env.DB, f.id);
  return c.json({ ok: true });
});
api.post('/records/company/:id/pide', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')), 'company');
  await cambiaPide(c, rec);
  await agregarAEmpresa(c.env.DB, c.get('ctx'), rec.id, await c.req.json());
  return c.json(await pideDeEmpresa(c.env.DB, rec.id), 201);
});
api.delete('/records/company/:id/pide/:pide', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')), 'company');
  await cambiaPide(c, rec);
  const f = await filaPide(c.env.DB, Number(c.req.param('pide')));
  if (f.company_id !== rec.id) throw new HttpError(400, 'Eso está anotado en otra empresa del grupo: quitalo desde su ficha.');
  await quitarPide(c.env.DB, f.id);
  return c.json({ ok: true });
});
api.delete('/records/company/:id/codigos/:codigo', async (c) => {
  const rec = await registroVisible(c, Number(c.req.param('id')), 'company');
  await cambiaPide(c, rec);
  await olvidarCodigo(c.env.DB, rec.id, Number(c.req.param('codigo')));
  return c.json({ ok: true });
});
// «Información» de la empresa (investigacion.ts, docs/INFORMACION-EMPRESAS.md): lo que encontró el Claude de cada ejecutiva. Lo ve quien ve la
// empresa (menos Producción, Logística y Depósito); investiga, descarta y acepta quien la puede cambiar.
const empresaInfo = async (c: Context<App>, cambia = true) => {
  exigirInformacion(c.get('ctx').user);
  const rec = await registroVisible(c, Number(c.req.param('id')), 'company');
  await assertHistorial(c.env.DB, c.get('ctx').user, rec);
  if (cambia) await puedeOc(c, rec);
  return rec;
};
const verInformacion = async (c: Context<App>, rec: RecordRow) => {
  const puede = await dejaCargarOc(c, rec);
  return { ...await informacionDe(c.env.DB, c.get('ctx').user, rec, await hiddenPipelines(c.env.DB, c.get('ctx'))), puede };
};
api.get('/records/company/:id/informacion', async (c) => c.json(await verInformacion(c, await empresaInfo(c, false))));
api.post('/records/company/:id/informacion', async (c) => c.json(await guardarInformacion(c.env.DB, c.get('ctx'), await empresaInfo(c), await c.req.json()), 201));
api.post('/records/company/:id/informacion/empezar', async (c) => {
  const rec = await empresaInfo(c);
  return c.json(await empezarInvestigacion(c.env.DB, c.get('ctx'), rec, await hiddenPipelines(c.env.DB, c.get('ctx')), await c.req.json()));
});
api.post('/records/company/:id/informacion/:dato', async (c) => {
  const rec = await empresaInfo(c);
  await cambiarDato(c.env.DB, c.get('ctx'), rec.id, Number(c.req.param('dato')), await c.req.json());
  return c.json(await verInformacion(c, await getRow(c.env.DB, rec.id, 'company')));
});
// La búsqueda diaria (investigacionDiaria.ts): cada uno la suya. «hoy» la llama la tarea programada de su Claude.
api.get('/investigacion/diaria', async (c) => { exigirDiaria(c.get('ctx').user); return c.json(await diariaDe(c.env.DB, c.get('ctx'))); });
api.put('/investigacion/diaria', async (c) => {
  const ctx = c.get('ctx');
  canWrite(ctx); exigirDiaria(ctx.user);
  await cambiarDiaria(c.env.DB, ctx, await c.req.json());
  return c.json(await diariaDe(c.env.DB, ctx));
});
api.post('/investigacion/diaria/hoy', async (c) => { const ctx = c.get('ctx'); canWrite(ctx); exigirDiaria(ctx.user); return c.json(await queTocaHoy(c.env.DB, ctx)); });
// Parte 2: el control de la mesa por producto y los bultos de la tarjeta. Parte 3: la verificación de Logística (deposito.ts).
// El Rotulador (web/rotulador, rotulador.ts): los PDV para elegir, las entregas de uno con todo cargado y la hoja para imprimir.
api.get('/deposito/rotulador', async (c) => c.json(await buscarParaRotular(c.env.DB, c.get('ctx').user, c.req.query('q'))));
api.get('/deposito/rotulador/pdv', async (c) => c.json(await pdvParaRotular(c.env, c.get('ctx').user, c.req.query('pdv'))));
api.get('/deposito/rotulador/hoja', async (c) => c.html(await hojaRotulador(c.env, c.get('ctx').user, c.req.query()), 200, { 'cache-control': 'private, no-store' }));
// La dirección con Google y el expreso de la libreta (o uno nuevo), también en la ventana «Rótulos» del Hub.
api.get('/deposito/rotulador/direcciones', async (c) => c.json(await direccionesRotulador(c.env, c.get('ctx').user, c.req.query('q'), c.req.query('sesion'))));
api.get('/deposito/rotulador/direccion', async (c) => c.json(await direccionRotulador(c.env, c.get('ctx').user, c.req.query('place_id'), c.req.query('sesion'))));
api.get('/deposito/rotulador/expresos', async (c) => c.json(await expresosRotulador(c.env.DB, c.get('ctx').user, c.req.query('q'))));
api.post('/deposito/rotulador/expresos', async (c) => { canWrite(c.get('ctx')); return c.json(await nuevoExpreso(c.env, c.get('ctx'), await c.req.json())); });
api.post('/deposito/control', async (c) => { canWrite(c.get('ctx')); return c.json(await controlar(c.env, c.get('ctx'), await c.req.json())); });
api.post('/deposito/bultos', async (c) => { canWrite(c.get('ctx')); return c.json(await bultosDeposito(c.env, c.get('ctx'), await c.req.json())); });
// La «Foto real» de cada producto al salir o al entrar (opcional; deposito.ts).
api.post('/deposito/foto', async (c) => { canWrite(c.get('ctx')); return c.json(await fotoReal(c.env, c.get('ctx'), await c.req.json())); });
api.post('/deposito/verificar', async (c) => { canWrite(c.get('ctx')); return c.json(await verificar(c.env, c.get('ctx'), await c.req.json())); });
// El chat interno del pedido desde la mesa (solo lo interno; deposito.ts). Depósito, Logística, Producción y admin.
api.get('/deposito/chat/:id', async (c) => c.json(await chatDeposito(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.post('/deposito/chat/:id', async (c) => {
  canWrite(c.get('ctx'));
  return c.json(await escribirDeposito(c.env.DB, c.get('ctx'), Number(c.req.param('id')), await c.req.json<{ body?: unknown; responde_a?: unknown; adjuntos?: unknown }>()), 201);
});
api.post('/deposito/chat/:id/leido', async (c) => c.json(await leidoDeposito(c.env.DB, c.get('ctx'), Number(c.req.param('id')), (await c.req.json<{ hasta?: unknown }>()).hasta)));
api.post('/deposito/chat/:id/adjuntos', async (c) => {
  canWrite(c.get('ctx'));
  const form = await c.req.formData();
  const archivo = form.get('archivo');
  if (!(archivo instanceof File)) throw new HttpError(400, 'Falta el archivo.');
  return c.json(await adjuntoDeposito(c.env.DB, c.get('ctx'), Number(c.req.param('id')), archivo, { ancho: form.get('ancho'), alto: form.get('alto') }), 201);
});
// El boceto de un pedido de la mesa, desde Drive (deposito.ts, bocetoDeLaMesa).
api.get('/deposito/bocetos/:id', async (c) => {
  const b = await bocetoDeLaMesa(c.env.DB, c.get('ctx').user, Number(c.req.param('id')));
  const res = await bajarArchivo(c.env, b.drive_id);
  return new Response(res.body, { headers: { 'content-type': b.mime ?? res.headers.get('content-type') ?? 'application/octet-stream',
    'content-disposition': `${c.req.query('descargar') ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(b.nombre)}`,
    'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' } });
});
api.get('/deposito/adjuntos/:id', async (c) => {
  const a = await verAdjuntoDeposito(c.env, c.get('ctx'), Number(c.req.param('id')));
  const ver = seVe(a.mime) && !c.req.query('descargar');
  return new Response(a.bytes, { headers: { 'content-type': ver ? a.mime : 'application/octet-stream',
    'content-disposition': `${ver ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nombre)}`,
    'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
});
api.get('/cronograma', async (c) => {
  const q = c.req.query();
  const user = c.get('ctx').user;
  // La barra de semanas de la vendedora cuenta solo sus entregas y sus encargos.
  const v = await vistaCronograma(c.env.DB, user, { desde: q.desde, hasta: q.hasta, rd: q.rd, rh: q.rh },
    esVentas(user) ? (movs, encs, hoy) => diasVentas(c.env.DB, user, movs, encs, hoy) : undefined);
  // La vendedora: lo suyo con todo el detalle y lo de los demás en general (quién va, a qué zona). Después, el filtro
  // «Comercial» (`comercial`: ids o «sin»), que nunca suma lo que ese perfil no ve.
  return c.json(filtrarPorComercial(esVentas(user) ? await cronogramaVentas(c.env.DB, user, v) : v, q.comercial));
});
api.post('/cronograma/enviado', async (c) => c.json(await guardarEnviado(c.env, c.get('ctx'), await c.req.json())));
// Los bultos de una tarjeta del cronograma (Logística, a mano): `{ claves, bultos }`.
api.post('/cronograma/bultos', async (c) => c.json(await guardarBultos(c.env, c.get('ctx'), await c.req.json())));
// Anotaciones de logística (logistica.ts): las de un pedido, las de siempre de su empresa; las escribe quien ve el pedido
// (la vendedora, desde su ficha) o quien edita el cronograma.
api.get('/logistica/notas', async (c) => {
  const recordId = Number(c.req.query('record_id'));
  const destino = { company_id: Number(c.req.query('company_id')) || null, lugar_id: Number(c.req.query('lugar_id')) || null, nombre: c.req.query('nombre') ?? null };
  // Sin pedido: las de siempre de un destino (la tarjeta de un encargo de Recorridos). Solo quien edita el cronograma.
  if (!recordId) {
    if (!puedeEditarCronograma(c.get('ctx').user)) throw new HttpError(403, 'Las anotaciones de un destino las ven Logística y Producción.');
    return c.json({ ...(await notasDeDestino(c.env.DB, destino)), horarios: [], edita: true });
  }
  if (!puedeEditarCronograma(c.get('ctx').user)) await registroVisible(c, recordId);
  const tipo = String(c.req.query('tipo') ?? 'entrega');
  // En la ficha del pedido, también el horario fijado para su entrega en el cronograma.
  const horarios = tipo === 'entrega' ? (await horariosDePedido(c.env.DB, recordId)).map((h) => ({ fecha: h.fecha, texto: textoPactada({ modo: h.modo as ModoHora, min: h.minutos, hasta: h.hasta }) })) : [];
  return c.json({ ...(await notasDePedido(c.env.DB, recordId, tipo, destino)), horarios, edita: puedeEditarCronograma(c.get('ctx').user) });
});
api.post('/logistica/notas', async (c) => {
  const b = await c.req.json<{ record_id?: unknown; tipo?: unknown; alcance?: unknown; texto?: unknown; destino?: DestinoNota | null }>();
  const edita = puedeEditarCronograma(c.get('ctx').user);
  // Quien no edita el cronograma (la vendedora) anota sobre la entrega de un pedido que ve.
  if (!edita) { if (!Number(b.record_id)) throw new HttpError(400, 'Falta el pedido.'); await registroVisible(c, Number(b.record_id)); b.tipo = 'entrega'; b.destino = null; }
  return c.json(await crearNota(c.env.DB, c.get('ctx'), b), 201);
});
api.delete('/logistica/notas/:id', async (c) => c.json(await borrarNotaLogistica(c.env.DB, c.get('ctx'), Number(c.req.param('id')), puedeEditarCronograma(c.get('ctx').user))));
api.post('/cronograma/colgar', async (c) => c.json(await colgarMovimiento(c.env, c.get('ctx'), await c.req.json())));
// Los avisos de los colgados (lo corre la tarea de cada hora; acá, para probarlo o forzarlo). Avisa a gente de verdad.
// `hoy` (AAAA-MM-DD): hacer de cuenta que es ese día a las 9 (el recordatorio de las entregas colgadas sale desde esa hora).
api.post('/cronograma/colgados/revisar', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const hoy = c.req.query('hoy');
  return c.json(await revisarColgados(c.env, { now: hoy && esDia(hoy) ? new Date(`${hoy}T12:00:00Z`) : undefined }));
});
// El aviso a Producción de los pedidos nuevos y el recordatorio de los que siguen sin avanzar (produccionAvisos.ts), a mano: para
// probar o reenviar, sin mirar la hora ni si ya salió hoy. Solo administradores (avisa a gente de verdad).
api.post('/produccion/avisos-nuevos', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json({ nuevos: await avisarPedidosNuevos(c.env), recordatorio: await recordarSinAvanzar(c.env, { force: true }) });
});
// Responsable de Producción automático al pasar a Listo (produccionAsignar.ts). Lo ven y lo cambian Producción y los
// administradores (los mismos que reasignan en la pantalla de Producción); completar los PDV de antes que siguen sin nadie,
// solo administradores (toca muchos de una vez).
api.get('/produccion/asignar', async (c) => {
  if (!puedeEditarProduccion(c.get('ctx').user)) throw new HttpError(403, 'La asignación automática de Producción la ven Producción y los administradores.');
  return c.json(await estadoAsignar(c.env.DB));
});
api.put('/produccion/asignar', async (c) => {
  if (!puedeEditarProduccion(c.get('ctx').user)) throw new HttpError(403, 'La asignación automática de Producción la cambian Producción y los administradores.');
  return c.json(await guardarAsignarConfig(c.env.DB, await c.req.json()));
});
api.post('/produccion/asignar/completar', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  const r = await asignarAlListo(c.env, { anteriores: true, ctx });
  return c.json({ ...r, estado: await estadoAsignar(c.env.DB) });
});
// El aviso de las entregas de dentro de dos días hábiles, a mano (para probar o reenviar): sin mirar la hora ni si ya salió hoy; `hoy`
// (AAAA-MM-DD) para hacer de cuenta que es otro día.
api.post('/cronograma/entregas-manana/avisar', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const hoy = c.req.query('hoy');
  // Con otro día, en producción, no se toca lo que ya se dio por cerrado: solo avisa. `ver=1`: lo que avisaría, sin avisar.
  const otroDia = !!hoy && esDia(hoy);
  return c.json(await avisarEntregasManana(c.env, { force: true, ver: c.req.query('ver') === '1', cerrar: !otroDia || !!c.env.DEV_USER_EMAIL, now: otroDia ? new Date(`${hoy}T19:00:00Z`) : undefined }));
});
// Lo que cambió en las entregas ya avisadas, a mano y ya (sale solo cada 10 minutos). `hoy`, solo en desarrollo.
api.post('/cronograma/entregas-cambios/avisar', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const hoy = c.env.DEV_USER_EMAIL ? c.req.query('hoy') : undefined;
  return c.json(await revisarCambiosEntregas(c.env, { force: c.req.query('esperar') !== '1', now: hoy && esDia(hoy) ? new Date(`${hoy}T19:30:00Z`) : undefined }));
});
api.post('/cronograma/mover', async (c) => c.json(await moverMovimiento(c.env, c.get('ctx'), await c.req.json())));
// Dividir una entrega: parte sale el día de la tarjeta y el resto otro día, al mismo lugar (Logística, Producción y admin).
api.post('/cronograma/dividir', async (c) => c.json(await dividirEntrega(c.env, c.get('ctx'), await c.req.json())));
api.post('/cronograma/hecho', async (c) => c.json(await marcarHecho(c.env, c.get('ctx'), await c.req.json(), { enFondo: (p) => c.executionCtx.waitUntil(p) })));
api.post('/cronograma/notas', async (c) => c.json(await guardarNota(c.env.DB, c.get('ctx'), null, await c.req.json())));
api.patch('/cronograma/notas/:id', async (c) => c.json(await guardarNota(c.env.DB, c.get('ctx'), Number(c.req.param('id')), await c.req.json())));
api.delete('/cronograma/notas/:id', async (c) => c.json(await borrarNota(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.put('/cronograma/feriados', async (c) => c.json(await guardarFeriado(c.env.DB, c.get('ctx'), await c.req.json())));
// Buscar direcciones afuera (Finnegans, el mapa, Claude) es solo para quien edita el cronograma, y no en «Ver como».
api.get('/cronograma/ruta', async (c) => {
  const ctx = c.get('ctx');
  return c.json(await rutaDelDia(c.env, ctx.user, String(c.req.query('fecha') ?? ''), { buscar: puedeEditarCronograma(ctx.user) && !ctx.realUser }));
});
// La dirección de cada parada de la semana, para las tarjetas (y si está ubicada en el mapa).
api.get('/cronograma/direcciones', async (c) => {
  const ctx = c.get('ctx');
  const r = await direccionesSemana(c.env, ctx.user, { desde: c.req.query('desde'), hasta: c.req.query('hasta') }, puedeEditarCronograma(ctx.user) && !ctx.realUser);
  return c.json(esVentas(ctx.user) ? await direccionesVentas(c.env.DB, ctx.user, r) : r);
});
api.put('/cronograma/ruta', async (c) => c.json(await guardarRutas(c.env.DB, c.get('ctx'), await c.req.json())));
// El chofer de una tarjeta de la semana: su parada pasa al recorrido de ese chofer ese día.
api.put('/cronograma/chofer', async (c) => c.json(await asignarChofer(c.env, c.get('ctx'), await c.req.json())));
// El remito de traslado de los egresos de una parada (lo que se le lleva al impresor ese día, de todos sus PDV).
api.post('/cronograma/remito-traslado', async (c) => c.json(await remitoEgreso(c.env, c.get('ctx'), await c.req.json())));
api.get('/cronograma/remito-traslado/:id', async (c) => c.html(await remitoEgresoHtml(c.env.DB, c.get('ctx').user, Number(c.req.param('id')))));
// La hora fijada a mano en una parada de la ruta del día («a las 12:00»): el recorrido se vuelve a ordenar solo.
api.put('/cronograma/hora', async (c) => c.json(await guardarHora(c.env.DB, c.get('ctx'), await c.req.json())));
// Choferes y expresos: la lista del desplegable «Chofer», y las entregas que van por expreso con su guía.
api.post('/cronograma/transportistas', async (c) => c.json(await guardarTransportista(c.env.DB, c.get('ctx'), await c.req.json())));
api.delete('/cronograma/transportistas/:id', async (c) => c.json(await quitarTransportista(c.env.DB, c.get('ctx'), Number(c.req.param('id')))));
api.put('/cronograma/expreso', async (c) => c.json(await guardarExpreso(c.env.DB, c.get('ctx'), await c.req.json())));
// Una entrega al interior: «Lo lleva el chofer» (directo true) o vuelve a «Van por expreso» (false).
api.put('/cronograma/interior', async (c) => c.json(await guardarInterior(c.env.DB, c.get('ctx'), await c.req.json())));
api.put('/cronograma/punto', async (c) => c.json(await fijarPunto(c.env.DB, c.get('ctx'), await c.req.json())));
api.delete('/cronograma/punto', async (c) => c.json(await soltarPunto(c.env.DB, c.get('ctx'), String(c.req.query('direccion') ?? ''))));
api.put('/cronograma/direccion', async (c) => c.json(await guardarDireccion(c.env, c.get('ctx'), await c.req.json())));
api.post('/cronograma/sugerencia', async (c) => {
  const b = await c.req.json<{ record_id?: number; aceptar?: boolean }>();
  return c.json(await resolverSugerencia(c.env, c.get('ctx'), Number(b.record_id), !!b.aceptar));
});
// La libreta de direcciones: buscar un lugar para una parada, y de qué planilla se copia.
api.get('/cronograma/lugares', async (c) => c.json(await buscarLugares(c.env.DB, String(c.req.query('q') ?? ''), String(c.req.query('de') ?? ''))));
api.get('/cronograma/lugares/estado', async (c) => { const x = await lugaresConfig(c.env.DB); return c.json({ at: x.at, filas: x.filas, error: x.error ?? null, url: c.get('ctx').user.role === 'admin' ? x.url : undefined }); });
api.post('/cronograma/lugares/actualizar', async (c) => {
  if (!puedeEditarCronograma(c.get('ctx').user)) throw new HttpError(403, 'La libreta la actualizan Logística, Producción y los administradores.');
  const x = await actualizarLugares(c.env, true, true);
  return c.json({ at: x.at, filas: x.filas, error: x.error ?? null });
});
api.put('/cronograma/lugares/planilla', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const x = await guardarLugaresConfig(c.env, await c.req.json());
  return c.json({ at: x.at, filas: x.filas, error: x.error ?? null });
});
api.get('/cronograma/config', async (c) => c.json(await cronogramaConfig(c.env.DB)));
api.put('/cronograma/config', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await guardarCronogramaConfig(c.env.DB, await c.req.json()));
});

// Rendimiento de los choferes (rendimiento.ts): km y tiempo de cada recorrido, medidos.
api.get('/rendimiento', async (c) => c.json(await rendimiento(c.env, c.get('ctx').user, { desde: c.req.query('desde'), hasta: c.req.query('hasta') })));
api.post('/rendimiento/medir', async (c) => c.json(await medirAMano(c.env, c.get('ctx'), await c.req.json())));
api.put('/rendimiento/chofer', async (c) => c.json(await marcarPropio(c.env, c.get('ctx'), await c.req.json())));
api.patch('/rendimiento/:fecha/:n', async (c) => c.json(await corregir(c.env, c.get('ctx'), c.req.param('fecha'), Number(c.req.param('n')), await c.req.json())));

api.get('/records/company/:id/produccion', async (c) => c.json(await produccionDeEmpresa(c.env.DB, Number(c.req.param('id')))));

// Darwin (darwin.ts): las consultas de los clientes (quién consultó por botellas), las conversaciones sin respuesta y el
// estado del resumen diario. Resumir a mano lo que quedó pendiente es de administradores (el cron lo hace a la madrugada).
api.get('/consultas', async (c) => c.json(await buscarConsultas(c.env.DB, c.get('ctx').user, c.req.query())));
api.get('/darwin/pendientes', async (c) => c.json(await pendientesDeRespuesta(c.env.DB, c.get('ctx').user, Number(c.req.query('horas')) || 24)));
api.get('/darwin/estado', async (c) => {
  const origen = new URL(c.req.url).origin;
  const webhook = await suscripcionDarwin(c.env, origen).catch((e) => ({ configurada: false, clave: !!c.env.DARWIN_API_KEY, error: (e as Error).message }));
  return c.json({ configured: !!c.env.ANTHROPIC_API_KEY, webhook, ...(await estadoDarwin(c.env.DB)) });
});
api.post('/darwin/conectar', async (c) => c.json(await conectarDarwin(c.env, c.get('ctx'), new URL(c.req.url).origin)));
api.post('/darwin/resumir', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<{ hasta?: string }>().catch(() => ({} as { hasta?: string }));
  return c.json(await resumirPendientes(c.env, { hasta: b.hasta }));
});

// «Crear pedidos a mano» (pedidosAMano.ts): los pedidos vienen de Finnegans. Apagada (como viene), nadie los crea; prendida,
// solo los administradores. Mirarla puede cualquiera (la pantalla y Claude explican por qué no hay «Crear pedido»).
api.get('/config/pedidos-a-mano', async (c) => {
  const modo = await pedidosAMano(c.env.DB);
  return c.json({ prendida: modo !== 'no', modo, puedo: await puedeCrearPedidos(c.env.DB, c.get('ctx')), mensaje: MENSAJE_SIN_PEDIDOS });
});
api.put('/config/pedidos-a-mano', async (c) => {
  const b = await c.req.json<{ prendida?: unknown }>().catch(() => ({} as { prendida?: unknown }));
  return c.json(await guardarPedidosAMano(c.env.DB, c.get('ctx'), b.prendida));
});

// Quiénes trabajan solo en el Hub: la carga desde HubSpot no toca lo suyo (soloHub.ts). Solo administradores.
api.get('/integrations/hubspot-solo-hub', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await soloHubConNombres(c.env.DB));
});
api.put('/integrations/hubspot-solo-hub', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<{ usuarios?: unknown }>().catch(() => ({} as { usuarios?: unknown }));
  if (!Array.isArray(b.usuarios)) throw new HttpError(400, 'Mandá «usuarios» con la lista de ids de usuario del Hub.');
  const ids = b.usuarios.map(Number);
  const { results } = await c.env.DB.prepare('SELECT id FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<{ id: number }>();
  const faltan = ids.filter((id) => !results.some((r) => r.id === id));
  if (faltan.length) throw new HttpError(400, `No hay usuarios del Hub con estos ids: ${faltan.join(', ')}`);
  await guardarSoloHub(c.env.DB, ids);
  return c.json(await soloHubConNombres(c.env.DB));
});

api.get('/integrations/pedidos', async (c) => {
  const pend = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM files WHERE kind = 'factura' AND data IS NULL").first<{ n: number }>();
  return c.json({
    clickup: { configured: !!c.env.CLICKUP_TOKEN, ...(await clickupStatus(c.env.DB)) },
    finnegans: { configured: !!(c.env.FINNEGANS_CLIENT_ID && c.env.FINNEGANS_CLIENT_SECRET), ...(await finnegansState(c.env.DB)), pdf_pendientes: pend?.n ?? 0,
      // Los pedidos que se dieron de alta desde el informe de Finnegans (pedidosfin.ts) y los repetidos, para control.
      pedidos: JSON.parse((await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'pedidos_finnegans'").first<{ value: string }>())?.value ?? 'null'),
      duplicados: await pedidosDuplicados(c.env.DB) },
    remitos: { configured: !!c.env.ANTHROPIC_API_KEY, ...(await c.env.DB.prepare(`SELECT SUM(estado = 'sin_leer') AS sin_leer, SUM(estado = 'revisar') AS revisar,
      SUM(estado = 'ok') AS leidos, MAX(leido_at) AS at FROM remitos`).first<{ sin_leer: number | null; revisar: number | null; leidos: number | null; at: string | null }>()) },
  });
});
// La dirección a la que Finnegans avisa cuando se crea un pedido de venta (hooks.ts, /hooks/finnegans/<llave>). Solo
// administradores; pedirla otra vez da la misma, salvo con {nueva: true}.
api.post('/integrations/finnegans/webhook', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<{ nueva?: boolean }>().catch(() => ({} as { nueva?: boolean }));
  let key = (await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'finnegans_webhook_key'").first<{ value: string }>())?.value;
  if (!key || b.nueva) {
    key = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
    await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('finnegans_webhook_key', ?)").bind(key).run();
  }
  return c.json({ url: `${new URL(c.req.url).origin}/hooks/finnegans/${key}` });
});
// Leer una tanda de remitos sin leer ahora (lo mismo que hace el cron cada 10 minutos).
api.post('/integrations/remitos/leer', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await leerPendientes(c.env, undefined, 4));
});
api.post('/integrations/clickup/sync', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<{ full?: boolean }>().catch(() => ({} as { full?: boolean }));
  return c.json(await syncClickup(c.env, { full: !!b.full }));
});
// Lo que devuelve Finnegans de un pedido de venta: sus documentos destino (facturas, remitos y notas). Solo lectura,
// administrador, para revisar cómo vienen.
api.get('/integrations/finnegans/documentos', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const pedido = String(c.req.query('pedido') ?? '').trim();
  if (!pedido) throw new HttpError(400, 'Falta ?pedido=PEDVTASTP - 31577');
  const token = await finnegansToken(c.env);
  if (!token) throw new HttpError(503, 'Faltan FINNEGANS_CLIENT_ID y FINNEGANS_CLIENT_SECRET.');
  const documentos = await documentosDestino(c.env, token, pedido);
  return c.json({ pedido: pedidoIds(pedido), documentos });
});

api.post('/integrations/finnegans/sync', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  // El botón recorre también los pedidos abiertos; {barrido: false} lee solo los que tienen una factura nueva avisada.
  const b = await c.req.json<{ barrido?: boolean }>().catch(() => ({} as { barrido?: boolean }));
  const facturas = await syncFacturas(c.env, { barrido: b.barrido !== false });
  // Y los remitos de los pedidos listos con entrega cercana (estados de despacho del cronograma).
  const remitos = await revisarRemitos(c.env, { forzar: true });
  // Y si quedó algún PDF listo para bajar, se llama a la tarea que los baja.
  return c.json({ ...facturas, remitos, pdf: await dispararPdfPendientes(c.env) });
});

// ---------- Administración ----------

api.put('/key-props/:type', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const type = assertType(c.req.param('type'));
  const { props } = await c.req.json<{ props: string[] }>();
  const known = new Set((await new Meta(c.env.DB).properties(type)).map((p) => p.name));
  const row = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'key_props'").first<{ value: string }>();
  const all = { ...JSON.parse(row?.value ?? '{}'), [type]: (props ?? []).filter((p) => known.has(p)) };
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('key_props', ?)").bind(JSON.stringify(all)).run();
  return c.json(all);
});

// Etiquetas de color con regla. Se valida la regla armando su consulta (propiedades y operadores que existen).
async function tagBody(c: { req: { json: <T>() => Promise<T> }; env: Env; get: (k: 'ctx') => Ctx }) {
  const b = await c.req.json<{ name: string; color?: string; object_type?: string; description?: string; rule?: { groups?: Filter[][]; pipelines?: string[] } }>();
  if (!b.name?.trim()) throw new HttpError(400, 'Falta el nombre de la etiqueta.');
  const color = /^#[0-9a-f]{6}$/i.test(b.color ?? '') ? b.color! : '#7c8597';
  const type = assertType(b.object_type ?? 'deal');
  const rule = { groups: (b.rule?.groups ?? []).map((g) => g.filter((f) => f.prop && f.prop !== '__tag')).filter((g) => g.length), pipelines: b.rule?.pipelines ?? [] };
  if (!rule.groups.length) throw new HttpError(400, 'La etiqueta necesita al menos un filtro en su regla.');
  await tagSql(new Meta(c.env.DB), c.get('ctx'), { id: 0, name: b.name, color, object_type: type, description: '', display_order: 0, rule }, []);
  return { name: b.name.trim(), color, type, description: b.description ?? '', rule };
}
api.post('/tags', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const t = await tagBody(c);
  const row = await c.env.DB.prepare('INSERT INTO tags (name, color, object_type, description, rule, display_order) VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(display_order), 0) + 1 FROM tags)) RETURNING id')
    .bind(t.name, t.color, t.type, t.description, JSON.stringify(t.rule)).first<{ id: number }>();
  return c.json(row, 201);
});
api.put('/tags/:id', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const t = await tagBody(c);
  await c.env.DB.prepare('UPDATE tags SET name = ?, color = ?, object_type = ?, description = ?, rule = ? WHERE id = ?')
    .bind(t.name, t.color, t.type, t.description, JSON.stringify(t.rule), Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});
api.delete('/tags/:id', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  await c.env.DB.prepare('DELETE FROM tags WHERE id = ?').bind(Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

// Opciones de un desplegable: cada una con valor y etiqueta, sin valores repetidos (el valor es lo que guardan los registros).
function cleanOptions(options: unknown): Array<{ value: string; label: string }> | undefined {
  if (options == null) return undefined;
  if (!Array.isArray(options)) throw new HttpError(400, 'Las opciones tienen que ser una lista.');
  const out = options.map((o) => {
    const x = (o ?? {}) as { value?: unknown; label?: unknown };
    const value = String(x.value ?? '').trim();
    const label = String(x.label ?? '').trim() || value;
    if (!value) throw new HttpError(400, 'Hay una opción sin valor.');
    return { value, label };
  });
  const rep = out.find((o, i) => out.findIndex((x) => x.value === o.value) !== i);
  if (rep) throw new HttpError(400, `La opción «${rep.label}» está repetida.`);
  return out;
}

api.post('/properties/:type', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const type = assertType(c.req.param('type'));
  const b = await c.req.json<{ name?: string; label: string; type: string; options?: { value: string; label: string }[]; group_name?: string; description?: string; in_create_form?: boolean }>();
  b.options = cleanOptions(b.options);
  const name = (b.name || b.label).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (!name) throw new HttpError(400, 'Falta el nombre de la propiedad.');
  await c.env.DB.prepare(`INSERT INTO properties (object_type, name, label, type, options, group_name, description, in_create_form)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(type, name, b.label, b.type, JSON.stringify(b.options ?? []), b.group_name ?? 'Información',
    b.description ?? '', b.in_create_form ? 1 : 0).run();
  return c.json({ name }, 201);
});

api.patch('/properties/:type/:name', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const type = assertType(c.req.param('type'));
  const b = await c.req.json<{ label?: string; options?: unknown[]; group_name?: string; description?: string; in_create_form?: boolean; required?: boolean; archived?: boolean; display_order?: number }>();
  const p = await c.env.DB.prepare('SELECT * FROM properties WHERE object_type = ? AND name = ?').bind(type, c.req.param('name')).first<Record<string, unknown>>();
  if (!p) throw new HttpError(404, 'No existe la propiedad.');
  b.options = cleanOptions(b.options);
  if (p.system && b.archived) throw new HttpError(400, 'Las propiedades del sistema no se pueden borrar.');
  await c.env.DB.prepare(`UPDATE properties SET label = ?, options = ?, group_name = ?, description = ?, in_create_form = ?, required = ?, archived = ?, display_order = ?
    WHERE object_type = ? AND name = ?`).bind(b.label ?? p.label, b.options ? JSON.stringify(b.options) : p.options, b.group_name ?? p.group_name,
    b.description ?? p.description, b.in_create_form === undefined ? p.in_create_form : b.in_create_form ? 1 : 0,
    b.required === undefined ? p.required : b.required ? 1 : 0, b.archived ? 1 : 0, b.display_order ?? p.display_order, type, c.req.param('name')).run();
  return c.json({ ok: true });
});

interface StageInput { id?: string; label: string; probability: number; is_closed?: boolean | number; is_won?: boolean | number; config?: Record<string, unknown> }

api.post('/pipelines', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<{ label: string; team_id?: number | null; copy_from?: string; stages?: StageInput[] }>();
  if (!b.label?.trim()) throw new HttpError(400, 'Falta el nombre del pipeline.');
  const meta = new Meta(c.env.DB);
  const source = b.copy_from ? (await meta.pipelines()).find((p) => p.id === b.copy_from) : undefined;
  const stages: StageInput[] = source ? source.stages.map((s) => ({ label: s.label, probability: s.probability, is_closed: s.is_closed, is_won: s.is_won, config: s.config as Record<string, unknown> }))
    : b.stages?.length ? b.stages
      : [{ label: 'Nueva oportunidad', probability: 0.2 }, { label: 'Envío de cotización', probability: 0.4 }, { label: 'Negociación', probability: 0.7 },
        { label: 'Cierre ganado', probability: 1, is_closed: true, is_won: true }, { label: 'Cierre perdido', probability: 0, is_closed: true, config: { required_props: ['motivo_de_cierre_perdido'] } }];
  const id = `p${Date.now()}`;
  const stmts = [c.env.DB.prepare("INSERT INTO pipelines (id, object_type, label, display_order, team_id, config) VALUES (?, 'deal', ?, (SELECT COALESCE(MAX(display_order), 0) + 1 FROM pipelines), ?, ?)")
    .bind(id, b.label.trim(), b.team_id ?? null, JSON.stringify(source?.config ?? {}))];
  stages.forEach((s, i) => stmts.push(c.env.DB.prepare('INSERT INTO stages (id, pipeline_id, label, display_order, probability, is_closed, is_won, config) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(`${id}_${i}`, id, s.label, i, Number(s.probability), s.is_closed ? 1 : 0, s.is_won ? 1 : 0, JSON.stringify(s.config ?? {}))));
  await c.env.DB.batch(stmts);
  return c.json({ id }, 201);
});

// Guarda nombre, equipo, reglas y etapas (orden, nombre, probabilidad, tipo, propiedades obligatorias, tarea automática).
// Las etapas que no vienen se borran; si tienen negocios, hay que decir a qué etapa pasan (`remove: [{ id, move_to }]`).
// La tarea automática de una etapa (pipelines.ts, stageAutomation): título (con {negocio}), días hábiles y tipo. Sin título se
// saca. Lo mismo que la columna «Tarea al entrar» de Configuración → Pipelines; administradores.
api.put('/pipelines/:id/etapas/:etapa/tarea', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<{ titulo?: string | null; dias?: number; tipo?: string }>();
  const st = await c.env.DB.prepare('SELECT id, label, config FROM stages WHERE pipeline_id = ? AND id = ? AND archived = 0')
    .bind(c.req.param('id'), c.req.param('etapa')).first<{ id: string; label: string; config: string | null }>();
  if (!st) throw new HttpError(404, 'No existe esa etapa en ese pipeline.');
  const titulo = typeof b.titulo === 'string' ? b.titulo.trim().slice(0, 200) : '';
  const dias = b.dias == null ? 1 : Number(b.dias);
  if (titulo && (!Number.isInteger(dias) || dias < 0 || dias > 60)) throw new HttpError(400, 'dias: un número entero de 0 a 60 (días hábiles).');
  if (titulo && b.tipo && !TIPOS_TAREA.includes(b.tipo)) throw new HttpError(400, `tipo: ${TIPOS_TAREA.join(', ')}.`);
  const config = JSON.parse(st.config || '{}') as Record<string, unknown>;
  config.task = titulo ? { subject: titulo, due_days: dias, task_type: b.tipo ?? 'todo' } : null;
  await c.env.DB.prepare('UPDATE stages SET config = ? WHERE id = ?').bind(JSON.stringify(config), st.id).run();
  return c.json({ etapa: st.id, label: st.label, tarea: config.task });
});

api.put('/pipelines/:id', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  const id = c.req.param('id');
  const db = c.env.DB;
  const b = await c.req.json<{ label: string; team_id?: number | null; config?: Record<string, unknown>; stages: StageInput[]; remove?: Array<{ id: string; move_to?: string }> }>();
  const current = (await new Meta(db).pipelines()).find((p) => p.id === id);
  if (!current) throw new HttpError(404, 'No existe el pipeline.');
  if (!b.stages?.length) throw new HttpError(400, 'El pipeline necesita al menos una etapa.');
  if (!b.stages.some((s) => !s.is_closed)) throw new HttpError(400, 'El pipeline necesita al menos una etapa abierta.');
  const keep = new Set(b.stages.map((s) => s.id).filter(Boolean));
  const head = db.prepare('UPDATE pipelines SET label = ?, team_id = ?, config = ? WHERE id = ?').bind(b.label, b.team_id ?? null, JSON.stringify(b.config ?? current.config ?? {}), id);
  const removals: D1PreparedStatement[] = [];
  const upserts: D1PreparedStatement[] = [];
  for (const st of current.stages.filter((s) => !keep.has(s.id))) {
    const n = (await db.prepare("SELECT COUNT(*) AS n FROM records WHERE object_type = 'deal' AND stage_id = ? AND archived = 0").bind(st.id).first<{ n: number }>())!.n;
    const move = b.remove?.find((r) => r.id === st.id)?.move_to;
    if (n && !move) throw new HttpError(409, `La etapa «${st.label}» tiene ${n} negocios: elegí a qué etapa pasan antes de borrarla.`);
    if (n && move) {
      const target = b.stages.find((s) => s.id === move);
      if (!target) throw new HttpError(400, 'La etapa de destino tiene que quedar en el pipeline.');
      removals.push(db.prepare("UPDATE records SET stage_id = ?, props = json_set(props, '$.dealstage', ?), updated_at = ? WHERE object_type = 'deal' AND stage_id = ?").bind(move, move, now(), st.id));
      removals.push(db.prepare(`INSERT INTO changes (record_id, prop, old_value, new_value, user_id, source)
        SELECT id, 'dealstage', ?, ?, ?, 'crm' FROM records WHERE object_type = 'deal' AND stage_id = ?`).bind(st.id, move, ctx.user.id, st.id));
    }
    removals.push(db.prepare('UPDATE stages SET archived = 1 WHERE id = ?').bind(st.id));
  }
  b.stages.forEach((s, i) => {
    const cfg = JSON.stringify(s.config ?? {});
    if (s.id && current.stages.some((x) => x.id === s.id)) {
      upserts.push(db.prepare('UPDATE stages SET label = ?, display_order = ?, probability = ?, is_closed = ?, is_won = ?, config = ? WHERE id = ? AND pipeline_id = ?')
        .bind(s.label, i, Number(s.probability), s.is_closed ? 1 : 0, s.is_won ? 1 : 0, cfg, s.id, id));
    } else {
      upserts.push(db.prepare('INSERT INTO stages (id, pipeline_id, label, display_order, probability, is_closed, is_won, config) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(`${id}_${Date.now()}_${i}`, id, s.label, i, Number(s.probability), s.is_closed ? 1 : 0, s.is_won ? 1 : 0, cfg));
    }
  });
  // Todo junto (D1 lo aplica en una transacción): etapas, después los negocios que se mueven y las etapas que se borran.
  await db.batch([head, ...upserts, ...removals]);
  return c.json({ ok: true });
});

api.delete('/pipelines/:id', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const id = c.req.param('id');
  const n = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM records WHERE object_type = 'deal' AND pipeline_id = ? AND archived = 0").bind(id).first<{ n: number }>())!.n;
  if (n) throw new HttpError(409, `El pipeline tiene ${n} negocios: pasalos a otro pipeline antes de borrarlo.`);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE pipelines SET archived = 1 WHERE id = ?').bind(id),
    c.env.DB.prepare('UPDATE stages SET archived = 1 WHERE pipeline_id = ?').bind(id),
  ]);
  return c.json({ ok: true });
});

api.get('/users', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM users WHERE deleted_at IS NULL ORDER BY active DESC, name').all<User>();
  // Superadmin: con la marca o el administrador principal (ADMIN_EMAIL), que lo es siempre (no se le puede sacar).
  const principal = (c.env.ADMIN_EMAIL ?? '').toLowerCase();
  return c.json(results.map((u) => ({ ...u, codigo_hash: undefined, tiene_codigo: !!(u as User & { codigo_hash?: string | null }).codigo_hash,
    superadmin: esSuperadmin(c.env, u) ? 1 : 0, principal: !!principal && u.email.toLowerCase() === principal })));
});

// Equipos de un usuario: en la pantalla es una sola lista; se guarda como el principal (el primero, con el que arranca
// Negocios) y los demás. También se aceptan team_id y extra_teams sueltos, como antes.
function equiposDe(b: { teams?: number[]; team_id?: number | null; extra_teams?: number[] }, cur: { team_id?: unknown; extra_teams?: unknown }) {
  if (b.teams !== undefined) {
    const t = [...new Set(b.teams.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
    return { team_id: t[0] ?? null, extra_teams: JSON.stringify(t.slice(1)) };
  }
  return {
    team_id: b.team_id === undefined ? cur.team_id ?? null : b.team_id,
    extra_teams: b.extra_teams === undefined ? cur.extra_teams ?? '[]' : JSON.stringify(b.extra_teams.map(Number)),
  };
}

// Perfil y permisos van juntos en un punto: el perfil admin es el rol admin. Pasar a admin (por cualquiera de los dos) da
// los dos; dejar de serlo vuelve a «edita» (member) y, si no se elige otro, al perfil comercial.
// Varios perfiles (20/11/2026; alcance.ts): `perfiles` es la lista, el primero el principal. Admin va solo: si está en la
// lista, queda solo Admin. `profile` suelto sigue andando (cambia el principal y deja los demás).
const ROLES = ['admin', 'manager', 'member', 'viewer'];
function profileAndRole(b: { profile?: string; perfiles?: string[]; role?: string }, cur: { profile: string; role: string; perfiles?: string | null }) {
  const extraCur = perfilesDe({ profile: cur.profile as Profile, perfiles: cur.perfiles }).slice(1);
  let lista: string[] | undefined;
  if (b.perfiles !== undefined) {
    if (!Array.isArray(b.perfiles) || !b.perfiles.length) throw new HttpError(400, 'Elegí al menos un perfil.');
    lista = [...new Set(b.perfiles.map(String))];
  } else if (b.profile !== undefined) lista = [b.profile, ...extraCur.filter((p) => p !== b.profile)];
  for (const p of lista ?? []) if (!(PROFILES as readonly string[]).includes(p)) throw new HttpError(400, `Perfil desconocido: ${p}.`);
  if (b.role !== undefined && !ROLES.includes(b.role)) throw new HttpError(400, `Permiso desconocido: ${b.role}.`);
  if (lista === undefined && b.role === undefined) return { profile: cur.profile, role: cur.role, perfiles: cur.perfiles ?? null };
  if (lista?.includes('admin') || (b.role === 'admin' && lista === undefined)) return { profile: 'admin', role: 'admin', perfiles: null };
  if (!lista) lista = cur.profile === 'admin' ? ['comercial'] : [cur.profile, ...extraCur];
  // Marketing va solo (alcance.ts): con otros perfiles, queda solo Marketing.
  if (lista.includes('marketing')) lista = ['marketing'];
  // Depósito también va solo (deposito.ts).
  if (lista.includes('deposito')) lista = ['deposito'];
  const role = b.role && b.role !== 'admin' ? b.role : cur.role === 'admin' || b.role === 'admin' ? 'member' : cur.role;
  return { profile: profileDeLista(lista), role, perfiles: JSON.stringify(lista) };
}

api.post('/users', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<{ email: string; name: string; role?: string; profile?: string; perfiles?: string[]; team_id?: number | null; teams?: number[]; avisos_mail?: boolean }>();
  const { profile, role, perfiles } = profileAndRole(b, { profile: 'comercial', role: 'member' });
  const avisos = b.avisos_mail ? 1 : 0;   // los avisos por mail arrancan apagados
  // Perfil Depósito sin mail (deposito.ts): entra con su código de 8 números. Se le pone un mail interno que no existe
  // (dominio .invalid, reservado): solo sirve para que la sesión sepa quién es; con Google no se puede entrar con él.
  const sinMail = perfiles === '["deposito"]' && !String(b.email ?? '').trim();
  if (sinMail && !String(b.name ?? '').trim()) throw new HttpError(400, 'Falta el nombre.');
  const email = sinMail ? `deposito.${crypto.randomUUID().slice(0, 8)}@deposito.invalid` : String(b.email ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Falta un mail válido.');
  if (role !== 'viewer' && !mailInterno(email) && !esDeFormas(c.env, email)) throw new HttpError(400, `${SOLO_MIRA_AFUERA} Elegí ese permiso para ${email}.`);
  const name = String(b.name ?? '').trim() || email;
  const { team_id, extra_teams } = equiposDe(b, { team_id: null, extra_teams: '[]' });
  // Un usuario eliminado con ese mail vuelve (con su historial); uno que ya está no se duplica.
  const prev = await c.env.DB.prepare('SELECT id, deleted_at FROM users WHERE email = ?').bind(email).first<{ id: number; deleted_at: string | null }>();
  if (prev && !prev.deleted_at) throw new HttpError(400, `Ya hay un usuario con ese mail (${email}).`);
  const row = prev
    ? await c.env.DB.prepare(`UPDATE users SET name = ?, role = ?, profile = ?, perfiles = ?, team_id = ?, extra_teams = ?, avisos_mail = ?, active = 1, deleted_at = NULL
        WHERE id = ? RETURNING *`).bind(name, role, profile, perfiles, team_id, extra_teams, avisos, prev.id).first<{ id: number }>()
    : await c.env.DB.prepare('INSERT INTO users (email, name, role, profile, perfiles, team_id, extra_teams, avisos_mail) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *')
      .bind(email, name, role, profile, perfiles, team_id, extra_teams, avisos).first<{ id: number }>();
  // Con perfil Producción, ya se le pueden asignar pedidos. Si falla, lo completa la corrida de cada 10 minutos.
  await sumarPersonasProduccion(c.env.DB).catch((e) => console.error('produccion: personas', (e as Error).message));
  // Su foto de Google, ya (si no se puede, la trae el cron).
  if (c.env.GOOGLE_SA_JSON) c.executionCtx.waitUntil(actualizarFotos(c.env, Budget.of(c.env), { ids: [row!.id] }).catch((e) => console.error((e as Error).message)));
  return c.json(row, 201);
});

// Código de ingreso del perfil Depósito (login.ts, «Entrar con código»): 8 números al azar que se muestran una sola vez (para
// pasárselo a la persona); en la base queda solo su firma. Darlo de nuevo invalida el anterior. Solo administradores y solo
// para usuarios con el perfil Depósito (un código no abre nunca una cuenta con más permisos).
api.post('/users/:id/codigo', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  if (!c.env.SESSION_SECRET) throw new HttpError(400, 'Falta SESSION_SECRET en el CRM: sin eso no se pueden dar códigos.');
  const u = await c.env.DB.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').bind(Number(c.req.param('id'))).first<User>();
  if (!u) throw new HttpError(404, 'No existe el usuario.');
  if (!esDeposito(u)) throw new HttpError(400, 'El código de ingreso es solo para el perfil Depósito.');
  for (let i = 0; i < 5; i++) {
    const n = crypto.getRandomValues(new Uint32Array(1))[0] % 100_000_000;
    const codigo = String(n).padStart(8, '0');
    const at = new Date().toISOString();
    try {
      await c.env.DB.prepare('UPDATE users SET codigo_hash = ?, codigo_at = ? WHERE id = ?').bind(await firmaCodigo(c.env.SESSION_SECRET, codigo), at, u.id).run();
      return c.json({ codigo, codigo_at: at });
    } catch (e) {
      if (!/UNIQUE/i.test((e as Error).message)) throw e;   // ya era de otra persona: se sortea otro
    }
  }
  throw new HttpError(500, 'No se pudo sortear un código libre. Probá de nuevo.');
});
api.delete('/users/:id/codigo', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  await c.env.DB.prepare('UPDATE users SET codigo_hash = NULL, codigo_at = NULL WHERE id = ?').bind(Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

// Fotos de los usuarios (las de su cuenta de Google, fotos.ts): cómo quedó la última vez y traerlas ya.
api.get('/users/fotos', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json({ cuenta_de_servicio: !!c.env.GOOGLE_SA_JSON, ...(await fotosEstado(c.env.DB)) });
});
api.post('/users/fotos', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await actualizarFotos(c.env, Budget.of(c.env), { todos: true }));
});

// Cambiar el mail con el que alguien entra (PATCH /users/:id, 23/12/2026: una vendedora no podía entrar porque su usuario tenía el
// otro dominio de Formas). Es el mismo usuario: conserva permisos, registros e historial. Devuelve null si no cambia.
async function mailNuevo(env: Env, quien: User, cur: Record<string, unknown>, pedido: unknown, role: string) {
  const email = String(pedido ?? '').trim().toLowerCase();
  const actual = String(cur.email).toLowerCase();
  if (email === actual) return null;
  if (!/^[^@\s;,<>"']+@[^@\s;,<>"']+\.[^@\s;,<>"']+$/.test(email) || mailInterno(email)) throw new HttpError(400, 'Falta un mail válido.');
  if (Number(cur.id) === quien.id) throw new HttpError(400, 'El tuyo no: si queda mal escrito no podés volver a entrar. Pedíselo a otro administrador.');
  if (env.ADMIN_EMAIL && actual === env.ADMIN_EMAIL.toLowerCase()) throw new HttpError(400, 'Es el administrador principal del CRM (ADMIN_EMAIL): su mail no se cambia desde acá.');
  // Quien maneja el mail maneja la cuenta: las que tienen permisos que solo da un superadmin, las cambia un superadmin.
  if ((esSuperadmin(env, cur as unknown as User) || cur.aprueba_facturas || cur.agente_facturacion) && !esSuperadmin(env, quien)) {
    throw new HttpError(403, 'Solo un superadmin puede cambiar el mail de un superadmin o de quien factura.');
  }
  if (role !== 'viewer' && !esDeFormas(env, email)) throw new HttpError(400, `${SOLO_MIRA_AFUERA} Elegí ese permiso antes de pasarlo a ${email}.`);
  const otro = await env.DB.prepare('SELECT name, deleted_at FROM users WHERE email = ? AND id != ?').bind(email, cur.id).first<{ name: string; deleted_at: string | null }>();
  if (otro) throw new HttpError(400, otro.deleted_at ? `Ese mail es de un usuario eliminado (${otro.name}): si es la misma persona, agregalo de nuevo con ese mail y vuelve.` : `Ya hay un usuario con ese mail (${otro.name}).`);
  return email;
}
async function cambiarMail(db: D1Database, id: number, antes: string, email: string) {
  // Si Gmail o el calendario se leen de una lista de casillas, la suya pasa al mail nuevo (con «todas» no hace falta).
  const { results } = await db.prepare("SELECT key, value FROM settings WHERE key IN ('gmail', 'calendar')").all<{ key: string; value: string }>();
  const listas = results.flatMap((r) => {
    const cfg = JSON.parse(r.value) as { users?: unknown };
    if (!Array.isArray(cfg.users) || !cfg.users.some((e) => String(e).toLowerCase() === antes.toLowerCase())) return [];
    const users = [...new Set(cfg.users.map((e) => (String(e).toLowerCase() === antes.toLowerCase() ? email : String(e))))];
    return [db.prepare('UPDATE settings SET value = ? WHERE key = ? AND value = ?').bind(JSON.stringify({ ...cfg, users }), r.key, r.value)];
  });
  try {
    await db.batch([db.prepare('UPDATE users SET email = ?, photo_checked_at = NULL WHERE id = ?').bind(email, id), ...listas]);
  } catch (e) {
    if (/UNIQUE/i.test((e as Error).message)) throw new HttpError(400, `Ya hay un usuario con ese mail (${email}).`);
    throw e;
  }
}

api.patch('/users/:id', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const b = await c.req.json<{ name?: string; email?: string; role?: string; profile?: string; team_id?: number | null; extra_teams?: number[]; teams?: number[]; active?: boolean; avisos_mail?: boolean; superadmin?: boolean; aprueba_facturas?: boolean; agente_facturacion?: boolean; aprueba_propias_campanas?: boolean; direccion?: boolean; cambia_empresa?: boolean; whatsapp?: string | null; apodo?: string | null; gerencia_team?: number | null; pipelines?: string[] | null; ve?: string; ve_usuarios?: number[]; perfiles?: string[] }>();
  const cur = await c.env.DB.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').bind(Number(c.req.param('id'))).first<Record<string, unknown>>();
  if (!cur) throw new HttpError(404, 'No existe el usuario.');
  // El mail se controla antes que nada: si no se puede, no se guarda a medias lo demás.
  const { profile, role, perfiles } = profileAndRole(b, { profile: String(cur.profile), role: String(cur.role), perfiles: cur.perfiles == null ? null : String(cur.perfiles) });
  const email = b.email === undefined ? null : await mailNuevo(c.env, c.get('ctx').user, cur, b.email, role);
  // Superadmin: lo dan y lo sacan solo los superadmins; el administrador principal (ADMIN_EMAIL) lo es siempre.
  if (b.superadmin !== undefined) {
    if (!esSuperadmin(c.env, c.get('ctx').user)) throw new HttpError(403, 'Solo un superadmin puede dar o sacar el permiso de superadmin.');
    if (!b.superadmin && c.env.ADMIN_EMAIL && String(cur.email).toLowerCase() === c.env.ADMIN_EMAIL.toLowerCase()) {
      throw new HttpError(400, 'Es el administrador principal del CRM (ADMIN_EMAIL): es superadmin siempre.');
    }
    await c.env.DB.prepare('UPDATE users SET superadmin = ? WHERE id = ?').bind(b.superadmin ? 1 : 0, cur.id).run();
  }
  // Facturación desde el Hub (facturacion.ts): quién aprueba la emisión y cuál es el usuario del agente. Solo superadmins.
  for (const campo of ['aprueba_facturas', 'agente_facturacion'] as const) {
    if (b[campo] === undefined) continue;
    if (!esSuperadmin(c.env, c.get('ctx').user)) throw new HttpError(403, 'Solo un superadmin decide quién aprueba facturas y cuál es el agente de facturación.');
    await c.env.DB.prepare(`UPDATE users SET ${campo} = ? WHERE id = ?`).bind(b[campo] ? 1 : 0, cur.id).run();
  }
  // Email marketing (campanas.ts): aprueba sus propias campañas, sin que tenga que aprobarlas otra persona. Lo da un administrador
  // (esta ruta ya es solo de administradores); solo cuenta para Marketing y administradores, los que aprueban campañas.
  if (b.aprueba_propias_campanas !== undefined) {
    if (b.aprueba_propias_campanas && cur.role === 'viewer') throw new HttpError(400, 'Es de solo lectura: no aprueba campañas.');
    await c.env.DB.prepare('UPDATE users SET aprueba_propias_campanas = ? WHERE id = ?').bind(b.aprueba_propias_campanas ? 1 : 0, cur.id).run();
  }
  // WhatsApp: el botón «Me gustó esto» del visor de Documentos le escribe directo a este número (documentos.ts).
  if (b.whatsapp !== undefined) {
    const n = b.whatsapp == null || !String(b.whatsapp).trim() ? null : numeroWhatsapp(b.whatsapp);
    if (b.whatsapp && String(b.whatsapp).trim() && !n) throw new HttpError(400, 'Ese WhatsApp no parece un número válido (con código de área, por ejemplo 11 1234-5678).');
    await c.env.DB.prepare('UPDATE users SET whatsapp = ? WHERE id = ?').bind(n, cur.id).run();
  }
  // Apodo (apodo.ts): con el que lo saluda el Hub; vacío vuelve al primer nombre.
  if (b.apodo !== undefined) await c.env.DB.prepare('UPDATE users SET apodo = ? WHERE id = ?').bind(limpiarApodo(b.apodo), cur.id).run();
  // Dirección: Inicio con los resultados de todo el equipo (direccion.ts).
  if (b.direccion !== undefined) await c.env.DB.prepare('UPDATE users SET direccion = ? WHERE id = ?').bind(b.direccion ? 1 : 0, cur.id).run();
  // Cambia de empresa: ve en su menú el pase al Hub de la otra empresa (otrosHubs.ts). No le da usuario allá.
  if (b.cambia_empresa !== undefined) await c.env.DB.prepare('UPDATE users SET cambia_empresa = ? WHERE id = ?').bind(b.cambia_empresa ? 1 : 0, cur.id).run();
  // Gerencia (alcance.ts): el equipo que gerencia (ve y edita lo de ese equipo), o null.
  if (b.gerencia_team !== undefined) {
    const t = b.gerencia_team == null ? null : Number(b.gerencia_team);
    if (t != null && !(await c.env.DB.prepare('SELECT 1 FROM teams WHERE id = ?').bind(t).first())) throw new HttpError(400, 'No existe ese equipo.');
    await c.env.DB.prepare('UPDATE users SET gerencia_team = ? WHERE id = ?').bind(t, cur.id).run();
  }
  // Qué ve (alcance.ts): lo suyo, lo de su equipo o todo, y además lo de las personas elegidas (solo usuarios que existen).
  if (b.ve !== undefined) {
    if (!(VE as readonly string[]).includes(b.ve)) throw new HttpError(400, `«Qué ve» desconocido: ${b.ve}.`);
    await c.env.DB.prepare('UPDATE users SET ve = ? WHERE id = ?').bind(b.ve, cur.id).run();
  }
  if (b.ve_usuarios !== undefined) {
    if (!Array.isArray(b.ve_usuarios)) throw new HttpError(400, 'Las personas que ve van en una lista.');
    const pedidos = [...new Set(b.ve_usuarios.map(Number))].filter((n) => Number.isInteger(n) && n !== Number(cur.id));
    const { results } = pedidos.length ? await c.env.DB.prepare('SELECT id FROM users WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(pedidos)).all<{ id: number }>() : { results: [] as Array<{ id: number }> };
    const existen = new Set(results.map((r) => r.id));
    await c.env.DB.prepare('UPDATE users SET ve_usuarios = ? WHERE id = ?').bind(JSON.stringify(pedidos.filter((n) => existen.has(n))), cur.id).run();
  }
  if (role !== 'viewer' && !email && !mailInterno(String(cur.email)) && !esDeFormas(c.env, String(cur.email))) throw new HttpError(400, `${SOLO_MIRA_AFUERA} ${cur.email} no puede tener otro.`);
  if (cur.role === 'admin' && (role !== 'admin' || b.active === false)) {
    const otros = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?").bind(cur.id).first<{ n: number }>();
    if (!otros?.n) throw new HttpError(400, 'Es el único administrador activo: primero hacé administrador a otra persona.');
  }
  // Pipelines que ve: la lista elegida (solo ids que existen) o null para volver a «según sus equipos».
  if (b.pipelines !== undefined) {
    const existen = new Set((await new Meta(c.env.DB).pipelines()).map((p) => p.id));
    const ids = b.pipelines === null ? null : [...new Set(b.pipelines.map(String))].filter((id) => existen.has(id));
    await c.env.DB.prepare('UPDATE users SET pipelines = ? WHERE id = ?').bind(ids ? JSON.stringify(ids) : null, cur.id).run();
  }
  const { team_id, extra_teams } = equiposDe(b, cur);
  await c.env.DB.prepare('UPDATE users SET name = ?, role = ?, profile = ?, perfiles = ?, team_id = ?, extra_teams = ?, active = ?, avisos_mail = ? WHERE id = ?')
    .bind(b.name ?? cur.name, role, profile, perfiles, team_id, extra_teams, b.active === undefined ? cur.active : b.active ? 1 : 0,
      b.avisos_mail === undefined ? cur.avisos_mail : b.avisos_mail ? 1 : 0, cur.id).run();
  await sumarPersonasProduccion(c.env.DB).catch((e) => console.error('produccion: personas', (e as Error).message));   // si pasó a Producción
  // Si deja de ser del perfil Depósito, su código de ingreso deja de andar (un código nunca abre más que esa pantalla).
  if (perfiles !== '["deposito"]' && cur.codigo_hash) await c.env.DB.prepare('UPDATE users SET codigo_hash = NULL, codigo_at = NULL WHERE id = ?').bind(cur.id).run();
  if (email) {
    await cambiarMail(c.env.DB, Number(cur.id), String(cur.email), email);
    // La foto de la cuenta nueva de Google, ya (si no se puede, la trae el cron).
    if (c.env.GOOGLE_SA_JSON) c.executionCtx.waitUntil(actualizarFotos(c.env, Budget.of(c.env), { ids: [Number(cur.id)] }).catch((e) => console.error((e as Error).message)));
  }
  return c.json({ ok: true, ...(email ? { email } : {}) });
});

// Lo que tiene a su nombre (para el aviso antes de eliminarlo): registros por tipo, tareas abiertas, tokens de integraciones
// y links de choferes que creó.
async function usoDe(db: D1Database, id: number) {
  const [regs, tareas, tokens, choferes] = await db.batch([
    db.prepare('SELECT object_type, COUNT(*) AS n FROM records WHERE owner_id = ? AND archived = 0 GROUP BY object_type').bind(id),
    db.prepare("SELECT COUNT(*) AS n FROM activities WHERE owner_id = ? AND type = 'task' AND COALESCE(status, '') != 'COMPLETED' AND archived = 0").bind(id),
    db.prepare("SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ? AND revoked = 0 AND source != 'chofer'").bind(id),
    db.prepare("SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ? AND revoked = 0 AND source = 'chofer'").bind(id),
  ]);
  const registros = Object.fromEntries(OBJECT_TYPES.map((t) => [t, 0])) as Record<ObjectType, number>;
  for (const r of regs.results as Array<{ object_type: ObjectType; n: number }>) registros[r.object_type] = r.n;
  const n = (r: D1Result) => (r.results[0] as { n: number }).n;
  return { registros, tareas_abiertas: n(tareas), tokens: n(tokens), choferes: n(choferes) };
}

api.get('/users/:id/uso', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await usoDe(c.env.DB, Number(c.req.param('id'))));
});

// Eliminar un usuario: sus registros (todos, también los borrados) y sus tareas abiertas pasan a `reasignar_a` (o quedan sin
// propietario), queda en el historial de cada registro, se revocan sus tokens de integraciones y deja de entrar. Los links de
// los choferes que creó no se cortan: pasan a la misma persona (o a quien lo elimina). La fila queda marcada
// (deleted_at): las notas, mails y tareas hechas siguen con su nombre, y la sincronización con HubSpot no lo vuelve a crear.
api.delete('/users/:id', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  const db = c.env.DB;
  const b = await c.req.json<{ reasignar_a?: number | null }>().catch(() => ({} as { reasignar_a?: number | null }));
  const cur = await db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').bind(Number(c.req.param('id'))).first<Ctx['user']>();
  if (!cur) throw new HttpError(404, 'No existe el usuario.');
  if (cur.id === ctx.user.id) throw new HttpError(400, 'No te podés eliminar a vos.');
  if (c.env.ADMIN_EMAIL && cur.email.toLowerCase() === c.env.ADMIN_EMAIL.toLowerCase()) {
    throw new HttpError(400, 'Es el administrador principal del CRM (ADMIN_EMAIL): no se puede eliminar.');
  }
  if (cur.role === 'admin' && cur.active) {
    const otros = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?").bind(cur.id).first<{ n: number }>();
    if (!otros?.n) throw new HttpError(400, 'Es el único administrador activo: primero hacé administrador a otra persona.');
  }
  const to = b.reasignar_a == null ? null : Number(b.reasignar_a);
  if (to != null) {
    const dest = await db.prepare('SELECT id FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(to).first();
    if (!dest || to === cur.id) throw new HttpError(400, 'Elegí un usuario activo para pasarle sus registros y tareas.');
  }
  const uso = await usoDe(db, cur.id);
  const ts = now();
  // json_set con el id (número) o json_remove si quedan sin propietario: la columna y la propiedad van siempre juntas.
  const props = to == null ? "json_remove(props, '$.owner_id')" : "json_set(props, '$.owner_id', ?)";
  const formProps = to == null ? "json_remove(value, '$.owner_id')" : "json_set(value, '$.owner_id', ?)";
  await db.batch([
    // Sus contactos y empresas lo van a tener en «Propietarios anteriores»: el cron los recalcula de a tandas (propietarios.ts).
    encolarDondeOwner(db, cur.id),
    db.prepare(`INSERT INTO changes (record_id, prop, old_value, new_value, changed_at, user_id, source)
      SELECT id, 'owner_id', CAST(owner_id AS TEXT), ?, ?, ?, ? FROM records WHERE owner_id = ?`)
      .bind(to == null ? null : String(to), ts, ctx.user.id, ctx.source, cur.id),
    db.prepare(`UPDATE records SET owner_id = ?, props = ${props}, updated_at = ? WHERE owner_id = ?`)
      .bind(...(to == null ? [null, ts, cur.id] : [to, to, ts, cur.id])),
    db.prepare("UPDATE activities SET owner_id = ?, updated_at = ? WHERE owner_id = ? AND type = 'task' AND COALESCE(status, '') != 'COMPLETED'")
      .bind(to, ts, cur.id),
    // Deja de colaborar en las tareas (y quien hereda sus tareas no queda a la vez como colaborador de ellas).
    db.prepare('DELETE FROM tarea_colaboradores WHERE user_id = ?').bind(cur.id),
    db.prepare('DELETE FROM tarea_colaboradores WHERE user_id = ? AND activity_id IN (SELECT id FROM activities WHERE owner_id = ?)').bind(to, to),
    // Los formularios web que le asignaban los contactos nuevos pasan a la misma persona.
    db.prepare(`UPDATE settings SET value = ${formProps} WHERE key LIKE 'form:%' AND json_extract(value, '$.owner_id') = ?`)
      .bind(...(to == null ? [cur.id] : [to, cur.id])),
    // Un token solo anda si su usuario está activo: los links de los choferes cambian de dueño para que sigan andando.
    db.prepare("UPDATE api_tokens SET user_id = ? WHERE user_id = ? AND revoked = 0 AND source = 'chofer'").bind(to ?? ctx.user.id, cur.id),
    db.prepare('UPDATE api_tokens SET revoked = 1 WHERE user_id = ? AND revoked = 0').bind(cur.id),
    // Sus cotizaciones de formas.shop pasan con sus negocios; el mail de STP queda libre para elegir de quién es.
    db.prepare('UPDATE cotizaciones SET owner_id = ? WHERE owner_id = ?').bind(to, cur.id),
    db.prepare('DELETE FROM stp_mails WHERE user_id = ?').bind(cur.id),
    db.prepare('DELETE FROM avisos WHERE user_id = ? AND sent_at IS NULL').bind(cur.id),
    db.prepare('UPDATE users SET active = 0, deleted_at = ? WHERE id = ?').bind(ts, cur.id),
  ]);
  // Una tanda de la cola ya (300): a quien tenía pocos registros le quedan listos al toque; el resto lo sigue el cron.
  await drenarCola(db).catch((e) => console.error('propietarios anteriores', (e as Error).message));
  return c.json({ ok: true, reasignado_a: to, ...uso });
});

// «Conectar con Claude» (conectar.ts): las conexiones hechas desde Claude de quien pregunta, y desconectarlas. Cada uno ve
// y desconecta solo las suyas. Los tokens de integración (Cowork, scripts), que crea un administrador, no aparecen acá:
// siguen en Configuración → Integraciones, así nadie corta una integración sin querer.
api.get('/claude/conexiones', async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT id, name, client_id, created_at, last_used_at, expires_at, refresh_expira FROM api_tokens
    WHERE user_id = ? AND source = 'mcp' AND client_id IS NOT NULL AND revoked = 0 AND refresh_expira > ? ORDER BY id DESC`)
    .bind(c.get('ctx').user.id, new Date().toISOString()).all();
  return c.json({ conexiones: results.map((r) => ({ ...r, tipo: 'oauth' })), mcp: `${new URL(c.req.url).origin}/mcp` });
});
api.delete('/claude/conexiones/:id', async (c) => {
  await c.env.DB.prepare("UPDATE api_tokens SET revoked = 1 WHERE id = ? AND user_id = ? AND source = 'mcp' AND client_id IS NOT NULL").bind(Number(c.req.param('id')), c.get('ctx').user.id).run();
  return c.json({ ok: true });
});

api.get('/tokens', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const { results } = await c.env.DB.prepare(
    'SELECT t.id, t.name, t.source, t.created_at, t.last_used_at, t.revoked, t.user_id, u.name AS user_name, u.email AS user_email FROM api_tokens t JOIN users u ON u.id = t.user_id ORDER BY t.revoked, t.created_at DESC',
  ).all();
  return c.json(results);
});

api.post('/tokens', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin');
  const b = await c.req.json<{ name: string; source: string; user_id?: number }>();
  const token = newToken();
  await c.env.DB.prepare('INSERT INTO api_tokens (name, token_hash, user_id, source) VALUES (?, ?, ?, ?)')
    .bind(b.name, await sha256(token), b.user_id ?? ctx.user.id, b.source || 'api').run();
  // El token se muestra una sola vez; en la base queda solo el hash.
  return c.json({ token }, 201);
});

api.delete('/tokens/:id', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  await c.env.DB.prepare('UPDATE api_tokens SET revoked = 1, chofer_token = NULL WHERE id = ?').bind(Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

api.get('/inbound', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const { results } = await c.env.DB.prepare('SELECT * FROM inbound_log ORDER BY id DESC LIMIT 200').all();
  return c.json(results);
});

// ---------- Gmail ----------

api.get('/gmail', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const db = c.env.DB;
  const { results } = await db.prepare("SELECT key, json_remove(value, '$.cola') AS value FROM settings WHERE key LIKE 'gmail_state:%' OR key = 'gmail_last_run'").all<{ key: string; value: string }>();
  const config = await gmailConfig(db);
  // Todo el equipo que se podría leer (para ver en Configuración qué bandejas quedan afuera si `users` no es 'all').
  const team = await mailboxesToRead(db, { ...config, users: 'all' });
  return c.json({
    config,
    defaults: DEFAULT_GMAIL,
    has_credentials: !!c.env.GOOGLE_SA_JSON,
    team: team.map((u) => ({ email: u.email, name: u.name })),
    state: Object.fromEntries(results.map((r) => [r.key.replace('gmail_state:', ''), JSON.parse(r.value)])),
  });
});

api.put('/gmail', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const cfg = { ...(await gmailConfig(c.env.DB)), ...(await c.req.json()) };
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('gmail', ?)").bind(JSON.stringify(cfg)).run();
  return c.json(cfg);
});

api.post('/gmail/sync', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await syncAll(c.env));
});

// ---------- Google Calendar (calendar.ts) ----------

api.get('/calendar', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const db = c.env.DB;
  const { results } = await db.prepare("SELECT key, json_remove(value, '$.pagina') AS value FROM settings WHERE key LIKE 'calendar_state:%' OR key = 'calendar_last_run'").all<{ key: string; value: string }>();
  return c.json({
    config: await calendarConfig(db), defaults: DEFAULT_CALENDAR, has_credentials: !!c.env.GOOGLE_SA_JSON,
    state: Object.fromEntries(results.map((r) => [r.key.replace('calendar_state:', ''), JSON.parse(r.value)])),
  });
});

api.put('/calendar', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const cfg = { ...(await calendarConfig(c.env.DB)), ...(await c.req.json()) };
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('calendar', ?)").bind(JSON.stringify(cfg)).run();
  return c.json(cfg);
});

api.post('/calendar/sync', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  return c.json(await syncCalendars(c.env));
});

// Para la ficha: si se puede agendar en Google Calendar.
api.get('/calendar/estado', async (c) => c.json({ agendar: !!c.env.GOOGLE_SA_JSON }));

api.post('/calendar/reunion', async (c) => {
  const ctx = c.get('ctx');
  requireRole(ctx, 'admin', 'manager', 'member');
  return c.json(await agendarReunion(c.env, ctx, await c.req.json<NuevaReunion>()));
});

// ---------- Avisos a otros sistemas ----------

api.get('/webhooks', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const row = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'webhooks'").first<{ value: string }>();
  return c.json(row ? JSON.parse(row.value) : []);
});

api.put('/webhooks', async (c) => {
  requireRole(c.get('ctx'), 'admin');
  const hooks = await c.req.json<Array<{ event: string; url: string; secret?: string; name?: string }>>();
  for (const h of hooks) {
    if (!['deal.won', 'deal.stage_changed'].includes(h.event)) throw new HttpError(400, `Evento desconocido: ${h.event}`);
    if (!/^https?:\/\//.test(h.url)) throw new HttpError(400, `URL inválida: ${h.url}`);
  }
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('webhooks', ?)").bind(JSON.stringify(hooks)).run();
  return c.json(hooks);
});
