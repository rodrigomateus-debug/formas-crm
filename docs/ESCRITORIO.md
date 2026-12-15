# El Hub como app de la compu

Pedido de Rodrigo del 15/12/2026: una versión de escritorio del Hub que se pueda bajar y usar en paralelo con la web,
en vivo. Se eligió instalar **el mismo Hub** como app (PWA) en lugar de un programa aparte (Tauri, Electron): mismos
datos, mismo login con Google, se actualiza sola con cada publicación y no hay instaladores que firmar. El relevamiento
con las opciones y el plan está en el hilo del proyecto.

## Qué hace (PR 1)

- **Instalar**: en el menú que se abre tocando el nombre, **Instalar en la compu** (`web/src/instalar.tsx`).
  - Chrome y Edge (Windows, Mac, Linux): abre la ventana del navegador para instalar. La opción aparece cuando el
    navegador avisa que se puede (`beforeinstallprompt`) y desaparece una vez instalada.
  - Safari de Mac (macOS 14 o más nuevo): muestra los pasos (Archivo → Agregar al Dock). Ahí la app tiene sus propias
    cookies: se ingresa con Google una vez.
  - Firefox no instala apps web: la opción no aparece.
- **La app**: ventana propia sin pestañas ni barra de direcciones, ícono en la barra de tareas o el Dock, Alt+Tab, y con
  clic derecho en el ícono, accesos directos a Tareas, Conversaciones, Pedidos y Cronograma (`web/public/hub.webmanifest`).
  Un link al Hub que se abre con la app ya abierta va a esa misma ventana (`launch_handler`).
- **Ventana angosta**: instalada en una compu (con mouse), sigue la versión de escritorio aunque la ventana se achique
  (`web/src/movil/modo.ts`). En el navegador, y en el celular, nada cambia.
- **Sin internet**: el service worker (`web/public/sw.js`) muestra «Sin conexión con el Hub» y reintenta solo. No guarda
  nada a propósito: todo es en vivo y cada publicación se ve al instante. Nunca toca `/api`, el login, el conector, los
  links públicos ni la app del Chofer (que tiene su propio service worker en `/hooks/chofer/`).

## Barra de título propia y menú fijo (15/12/2026)

- Con `display_override: ["window-controls-overlay", …]` en el manifest, Chrome y Edge dejan que el Hub ocupe la barra
  de título: el logo y la barra de arriba (56 px, como Chrome, Codex o Claude) quedan arriba de todo, sin la barra fina
  del sistema ni el «Formas Hub» repetido. Ahí se arrastra la ventana; buscador y botones se tocan igual. A la barra de
  arriba se le deja el lugar de los botones de la ventana (derecha en Windows, izquierda en Mac) y esos botones toman el
  color de lo que tienen debajo (`instalar.tsx`, theme-color). Si el navegador muestra la barra de siempre, la flechita
  ˄ de arriba a la derecha alterna entre las dos.
- En el menú lateral, el logo y el nombre del perfil quedan fijos y se scrollea solo lo del medio (`.sidebar-nav`).
  Vale también en el navegador.

## Perfiles

Todos los perfiles ven la opción de instalar. La app es el mismo Hub: cada uno ve y hace exactamente lo que su perfil
permite en la web. Los accesos directos del ícono son links comunes: si un perfil no tiene ese módulo, el Hub hace lo
mismo que con cualquier link a un módulo que no tiene.

**Perfil Depósito** (15/12/2026, Rodrigo: «que también se puedan descargar la app a desktop los del depo de la mesa»):
en «Hoy en el depósito» el botón **Instalar en la compu** está en la barra azul de arriba (no tienen el menú del nombre).
Instalada, abre directo en su pantalla; la primera vez entran con su código de 8 números. La barra azul hace de barra de
título de la ventana ([DEPOSITO.md](DEPOSITO.md)).

## Conector de Claude

No aplica: no hay datos ni acciones nuevas, es otra forma de abrir el mismo Hub.

## Lo que sigue

- PR 2: número de no leídos en el ícono y avisos del sistema con la app abierta.
- PR 3: avisos con la app cerrada (Web Push), con preferencias por tipo de aviso y su herramienta en el conector.
- Para instalarla a todos de una vez: si las compus usan Chrome administrado con Google Workspace, se fuerza desde la
  consola de administración (Apps web forzadas, `https://hub.formas.ar/`).
