# Documentos con tracking

Pedido de Rodrigo del 01/12/2026: reemplazar Documentos de HubSpot dentro del Hub, sabiendo **quién** abrió cada catálogo o
propuesta, **hasta dónde leyó** y, más adelante, **derivárselo al comercial** con una tarea y un aviso. El diseño completo
está en el doc «Formas Hub — Módulo de Documentos con tracking». Esta es la **fase 1**.

## Para el equipo

Menú **CRM → Documentos**:

1. **Subir PDF**: nombre y tipo (catálogo, propuesta, otro).
2. Abrir el documento → **Crear enlace**: uno por persona. Con el mail de un contacto del Hub, la visita queda atada a ese
   contacto. Sin mail, el enlace le pide el mail a quien lo abra. Opciones: pedir el mail, permitir la descarga y una fecha
   de vencimiento (si no se pone, no vence). El enlace se copia solo para pegarlo en el mail o en WhatsApp.
3. En el mismo documento, **Visitas**: quién, cuándo, última página, hasta qué página llegó, % leído y tiempo total. Un clic
   en la fila muestra el tiempo en cada página. «Leyendo» = la visita sigue abierta.

### Perfiles y permisos

| Quién | Ve Documentos | Biblioteca | Sube PDFs y crea enlaces | Enlaces y visitas que ve | Quitar documento / desactivar enlace |
|---|---|---|---|---|---|
| Administrador | Sí | Toda | Sí | Todos | Cualquiera |
| Comercial y Back office | Sí | Toda | Sí | Los suyos y los de quienes ve («Qué ve», `alcance.ts`) | Lo que subió / creó |
| «Solo mira» (del lado comercial) | Sí | Toda | No | Según su «Qué ve» | No |
| Producción y Logística | No (ni menú ni API) | — | — | — | — |

Implicancias: la biblioteca es compartida (un catálogo lo usan todas), pero quién abrió qué queda para el comercial que
mandó el enlace y quienes ven su trabajo. El visor público no tiene perfiles: lo abre cualquiera con el enlace, y por eso
cada enlace se puede desactivar o hacer vencer.

## Qué ve el cliente

`https://<hub>/d/<token>`: un visor propio con la marca de Formas y el nombre y mail del comercial arriba (nunca un PDF
suelto). Se ve bien en el celular.

## Cómo se mide

- Página actual: la que ocupa más lugar en la pantalla, si cubre más de la mitad de la pantalla o de sí misma.
- Solo cuenta con la pestaña visible y alguien del otro lado (se pausa a los 3 minutos sin mover nada).
- El visor manda lo acumulado cada 5 s y, al ocultar o cerrar la pestaña, un último envío con `sendBeacon`.
- Una página cuenta como **vista** con 2 s o más. **% leído** = páginas vistas / total.
- La visita termina a los 30 minutos sin señales (el cron la cierra); si vuelve a abrir, es otra visita.
- La descarga queda registrada; lo que pase con el archivo descargado ya no se puede medir.

## Cada visita va a un comercial (fase 2, `documentosDerivar.ts`)

- **Quién**: el dueño del contacto que abrió; si no tiene, el de su empresa; si no, quien creó el enlace (si sigue activo).
- **Primera vez**: tarea «Seguimiento: <quién> abrió «<documento>»» para el próximo día hábil (sin feriados), prioridad
  media, ligada al contacto, y aviso en la campanita y en el mail de avisos («Abrieron lo que mandaste»).
- **Vuelve a abrirlo**: aviso «volvió a abrir», sin tarea nueva mientras la anterior siga abierta.
- **Señal fuerte** (🔥): más de 3 minutos de lectura, más del 50 % leído o la 3ª visita. Un aviso por visita con el
  resumen (hasta qué página llegó, dónde se detuvo más, si descargó) y la tarea pasa a prioridad alta.
- **En la ficha**: al terminar la visita, una nota «Vio «<documento>»» con el resumen, a nombre del comercial, en el
  contacto, su empresa y hasta 5 negocios abiertos.
- **No se derivan**: las visitas de gente de Formas (mails `formas.ar`, `formaspublicitarias.com`, `soutex.com.ar` o
  usuarios del Hub) ni las que no tienen mail ni comercial. En la tabla de visitas se ven como «Interna».

Permisos: la tarea, el aviso y la nota son del comercial derivado y se ven con las reglas de siempre (tareas propias,
«Qué ve», `alcance.ts`). Otro comercial no ve esas visitas ni sus avisos. Producción y Logística no reciben nada.

## Cómo está hecho

| Pieza | Qué es |
|---|---|
| `migrations/0110_documentos.sql` | `documents`, `document_links`, `document_sessions` (cada visita) y `document_page_views` (ms por página). |
| `src/worker/documentos.ts` | `/api/documentos` (con sesión) y el visor público `/d/<token>` (`/info`, `/visita`, `/senal`, `/pdf`). `cerrarVisitas` en el cron. |
| `src/worker/documentosDerivar.ts` | Fase 2: comercial, tarea, avisos (`documento`, `documento_volvio`, `documento_fuerte`) y la nota en la ficha (migración 0112). |
| `web/visor/` | El visor: PDF.js sin React, compilado aparte a `dist/d/` (`vite.visor.config.ts`). |
| `web/src/pages/Documentos.tsx` | La biblioteca en el Hub. |
| R2 `formas-hub-documentos` | Los PDFs (binding `DOCUMENTOS`). El workflow de publicación lo crea si no existe (`scripts/ensure-r2.mjs`). |
| `test/documentos.test.mjs` | Prueba de punta a punta. |

## Una sola vez (antes de publicar)

1. **R2 activado** en la cuenta de Cloudflare (Cloudflare → R2 → la primera vez pide aceptar; el plan gratis alcanza).
2. **Token del repo** (`CLOUDFLARE_API_TOKEN`) con el permiso **Workers R2 Storage → Edit**, para que la publicación cree el
   bucket. Sin eso, la publicación falla en el paso «Bucket R2 de Documentos».
3. **Cloudflare Access** (mientras siga delante del Hub): sumar `/d/*` a las rutas **sin** Access (Bypass), como `/hooks/*`.
   Si no, el cliente ve la pantalla de login de Formas en lugar del documento.

## Lo que viene

- **Fase 3**: herramientas MCP (`crear_enlace_documento`, `quien_vio`, `documento_vistas`, `vistas_sin_comercial`) y un
  panel por documento con mapa de calor por página.
