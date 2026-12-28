# Nadie trabaja con una versión vieja

Pedido del 28/12/2026: si hay una versión nueva del Hub, que se note bien y que obligue a actualizar. Lo más importante es que
nadie pierda lo que estaba escribiendo.

## La regla

| Cómo está la pestaña | Qué pasa |
|---|---|
| En segundo plano, 5 minutos sin tocar | Se recarga sola, dentro de los 3 minutos siguientes (al azar, para que no vayan todas juntas) |
| Se vuelve a ella después de 5 minutos o más | Se recarga en el momento, antes de empezar nada |
| Alguien la está usando | Un aviso chico abajo, con «Actualizar ahora». A los 10 minutos, una pantalla completa que no se puede cerrar |
| Puede haber algo sin guardar | Nunca se recarga sola. La pantalla completa ofrece «Volver a guardar»: 5 minutos más, y lo vuelve a pedir |
| Se está guardando o subiendo algo, o hay una charla en curso | Se espera a que termine |

Una publicación que no cambia la pantalla (solo el servidor) no le pide nada a nadie. Si salen varias seguidas, los 10 minutos corren
desde la primera.

**Si no alcanza.** Cuando al recargar sigue la vieja, se prueba una vez más pidiéndole al navegador que no use lo guardado. Si tampoco,
se deja trabajar, con un aviso para cerrar y volver a abrir, y queda anotado en Salud del Hub. No insiste por una hora.

## Qué cuenta como «algo sin guardar»

`web/src/sinGuardar.ts`. Ante la duda, cuenta.

- Un campo escrito que sigue en la pantalla y no quedó como estaba. Los buscadores no cuentan.
- Una ventana (`.modal`) abierta, un formulario de alta con cambios (`useCierreAlta`) y lo que lleve `data-sin-guardar`.
- Lo que ya pregunta antes de cerrar la pestaña (Email marketing).
- Los envíos: `http()` los cuenta solo; un `fetch` o `XMLHttpRequest` directo va con `contarEnvio`. Lo que quedó en la fila de
  «Guardando…» no frena, porque sigue solo al volver a abrir.

`data-no-interrumpir` es para lo que no se corta en el medio, como la charla semanal.

## Cómo se entera

Al compilar, `vite.version.ts` deja la misma marca en el `index.html` y en `version.json`. La pestaña mira ese archivo al abrir, al volver
a ella, cada 5 minutos y cuando se corta la conexión de [Presencia](PRESENCIA.md), que pasa en cada publicación. Es un archivo suelto: no
pasa por el Worker ni por la base.

## Dónde y quién

Todos los perfiles, en la compu, el celular, la app instalada, el Depósito, Prioridades y el Rotulador. No va en la app de los choferes: tiene que andar
sin señal y no se la puede tapar en la calle; ya busca la versión nueva cada vez que se abre.

Desde Claude: `quien_esta_en_el_hub` marca `version_vieja` a quien tiene abierta una pestaña anterior.

Las pestañas abiertas desde antes de publicar esto no lo tienen: hay que recargarlas una vez a mano. Mientras tanto salen con `version_vieja`.
