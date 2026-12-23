# Un mismo Hub para más de una empresa

El código es uno solo. Cada empresa publica el suyo, con su Worker, su base, sus archivos y sus secretos. Lo que cambia de una
a otra está en dos archivos:

- `src/empresa.ts`: nombre, razón social, dominios, colores, logo e ícono. Lo usan el Worker, la pantalla y el visor de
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

## Hasta dónde llega

Cubre Marketing, Documentos y Secuencias. Siguen con el nombre de Formas el ingreso, los avisos internos, el menú, las reglas de
seguimiento de Documentos y la publicación (`deploy.yml`, respaldo, vigía). Hay que resolverlos antes de publicar otra empresa.

Lo que un administrador guarda en Plantillas (marca y pie legal) le gana a la ficha.

Prueba: `test/empresas.test.mjs`.
