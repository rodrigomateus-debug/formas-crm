# Un mismo Hub para más de una empresa

El código es uno solo. Cada empresa publica el suyo, con su Worker, su base, sus archivos y sus secretos. Lo que cambia de una
a otra está en dos archivos:

- `src/empresa.ts`: nombre, razón social, dominios, colores, logo, ícono y qué partes del Hub usa. Lo usan el Worker, la pantalla y el visor de
  Documentos. El visor es público, así que ahí no va nada interno.
- `src/worker/textosEmpresa.ts`: qué vende, para la IA de plantillas y la galería, y los temas de fábrica.

## Cómo se elige

Al compilar, no en cada pedido: un Hub no puede mandar con el nombre de otra empresa por un filtro olvidado. Sin elegir nada, es
Formas. Un nombre que no existe corta la compilación de la pantalla y el arranque del Worker.

- Pantalla y visor: la variable `EMPRESA` (`EMPRESA=soutex npm run build`), que lee `vite.empresa.ts`.
- Worker: `"define": { "__EMPRESA__": "\"soutex\"" }` en su configuración de wrangler.

Las dos tienen que coincidir.

## Dos listas de dominios

| Lista | Para qué |
|---|---|
| `dominiosEnvian` | Quién puede mandar con el nombre de la empresa: Secuencias, pruebas de campaña y respuestas |
| `dominiosInternos` | Quién es de la casa: no recibe marketing, no cuenta como visita de un documento y puede ingresar |

Los internos son los de todas las empresas del grupo. En Formas las dos listas son iguales, como siempre.

## Qué no cambiar

`cabeceraEnvio` y `dominio` quedan escritos en los mails de Secuencias que ya salieron. Si se cambian, el Hub deja de reconocer
sus rebotes y sus copias en Gmail.

## Qué partes usa cada una

`secciones`, en la ficha. Formas usa todas. Soutex: Contactos, Empresas, Email marketing y Documentos (con Secuencias). Lo que no
está en la lista no aparece en el menú, las pantallas, el Inicio, Configuración ni el conector de Claude, y sus tareas programadas
no corren. Para prender algo se suma su clave. Los permisos de cada perfil son los mismos en los dos Hubs (docs/PERFILES.md).

Producción manda sobre el resto de Operaciones (`tieneOperaciones`): ClickUp, Finnegans, entregas, facturación y Darwin van juntos.

Una base nueva de Soutex arranca sin equipos, con un pipeline genérico y sin las unidades de negocio de Formas (`seed.ts`).

## Pantalla

Los colores salen de `web/src/styles.css`; otra empresa los pisa con `web/temas/<empresa>.css`. Logo, ícono y manifiesto de la app
instalada están en `web/public/soutex/`.

## Pasar de un Hub al otro

Un link en el menú («Ir a Formas Hub»), solo para administradores. Son dos sitios: cada uno pide su ingreso y muestra su base.
Sale de la variable `OTROS_HUBS` de cada configuración de wrangler (`soutex=https://…`). En `wrangler.jsonc` todavía no está: se
suma cuando Soutex Hub esté publicado, para no mostrar un link que no abre.

## Publicar Soutex Hub

Configuración: `wrangler.soutex.jsonc`. Lo que no es propio de la empresa tiene que ser igual a `wrangler.jsonc`; la prueba falla si
se agrega un enlace o un cron en uno solo.

1. En el cliente OAuth de Google, sumar `https://soutex-hub.rodrigo-mateus.workers.dev/auth/google/callback` a los URI de
   redirección. Si el cliente es «Interno», solo entran cuentas del Workspace de Formas. Para las de Soutex hace falta uno
   propio, en los secretos `SOUTEX_GOOGLE_OAUTH_CLIENT_ID` y `SOUTEX_GOOGLE_OAUTH_CLIENT_SECRET`.
2. Actions → «Publicar Soutex Hub» → Run workflow, desde `main`. Crea la base, el bucket y la clave de las sesiones. Un merge a
   `main` no lo publica: hay que volver a correrlo.
3. Poner la variable del repo `SOUTEX_HUB` en `1`: prende el respaldo diario (`respaldo-soutex.yml`).

**Los envíos están apagados** porque la publicación no le pasa la cuenta de servicio de Google ni las claves de Amazon SES. Sin ellas
no salen campañas, secuencias ni avisos por mail.

En local: `EMPRESA=soutex npm run build` y `npx wrangler dev -c wrangler.soutex.jsonc --env-file <archivo>`, con un archivo propio
(si no, toma `.dev.vars`, que tiene las claves simuladas de Formas).

## Qué falta

El padrón común, la carga de la base, las líneas de atención en Documentos y Secuencias, el dominio propio y sumar Soutex Hub a la
vigía. Siguen diciendo Formas las pantallas y los mensajes de lo que Soutex no usa.

Lo que un administrador guarda en Plantillas (marca y pie legal) le gana a la ficha.

Prueba: `test/empresas.test.mjs`.
