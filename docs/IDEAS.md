# Chispín, buzón de ideas y Mi día

Pedido de Rodrigo del 19/11/2026: un personaje divertido, siempre abajo a la derecha del Hub, donde cualquiera propone
mejoras, las demás personas proponen otras o votan las que les sirven, quedan rankeadas, y los administradores las van
haciendo y marcando como completadas.

## Para el equipo

**Chispín** es una «forma» que cambia de forma (es de Formas): pasa de gota a casi cuadrado, a huevo y a círculo. Tiene una
lamparita arriba que se prende cuando hay ideas nuevas, con un número rojo de cuántas son. Se llama así por la chispa de una idea, que
es lo que se prende en esa lamparita.

- **Un clic en Chispín** abre el buzón. Arriba se escribe la idea y **Proponer** (o Ctrl + Enter). Mientras se escribe, si
  ya hay una parecida, la muestra: «¿Es alguna de estas? Sumale tu voto en vez de repetirla». La misma idea dos veces no
  entra: el Hub lleva a la que ya está.
- En **Mi día** ves tareas abiertas que tenés a cargo o en las que colaborás. **Hasta hoy** incluye las vencidas.
  También podés consultar las próximas y las que siguen sin fecha. Desde un contacto, empresa, negocio o pedido,
  **Esta ficha** muestra primero las tareas de ese registro. Tocá una para abrirla en Tareas.
  Al volver al buzón seguís con tu borrador.
- **Ranking**: arriba lo que está **en marcha**; abajo, **para votar**, de más votos a menos (la primera con 👑, después
  #2 y #3). Cada idea tiene su botón **Votar** con el número grande: al tocarlo queda lleno y dice **Votaste**; otro toque
  saca el voto. Se pueden votar todas las que se quiera (una vez cada una) y quien propone ya la vota. Arriba del ranking,
  una línea lo recuerda y dice cuántas te quedan por votar.
  Se ve quién la propuso, quiénes la votaron y si es nueva (menos de 3 días).
- **Hechas**: lo que ya se hizo, con la respuesta de quien la hizo («Listo: está en Pedidos → Filtros»), el **Salón de
  la fama** (cuántas ideas de cada uno se hicieron) y, al final, las que **no van** (por ahora).
- **Mías**: las que propuso cada uno. Mientras está pendiente se puede **corregir** o **borrar**.

Chispín conserva su rincón abajo a la derecha. Sigue el puntero, saluda y mira el texto mientras escribís.
Al guardar una idea le llega un avión de papel. Chispín levanta la mirada, se sonroja y junta las manitos para pedir votos.
También hace ese gesto en el aviso de ideas nuevas. Se pone los anteojos con el moño de Formas al confirmar
tu voto o al tocar su retrato. Cuando una idea se concreta, salta entre papelitos.

Al pasar un negocio a **Cierre ganado**, Chispín festeja según el importe confirmado. Los cortes incluyen
el valor indicado. Para negocios en dólares, la escala de festejos usa la equivalencia de la tabla de Formas
de $1.465 por US$1. Esto solo elige la animación. El negocio conserva su importe y su moneda.

| Desde (ARS) | Desde (USD) | Festejo | Steamboat Willie |
| ---: | ---: | --- | --- |
| Sin monto o por debajo del primer corte | — | Saltito con unos papelitos | Silbido y boya |
| $293.000 | 200 | Doble saltito | Bandada de gaviotas |
| $439.500 | 300 | Da una vuelta en el aire | Peces saltando |
| $732.500 | 500 | Atrapa una estrella dorada | Faro en la costa |
| $1.465.000 | 1.000 | Se acomoda los anteojos | Regata |
| $2.197.500 | 1.500 | Posa para la foto con los anteojos | Tren a vapor |
| $2.930.000 | 2.000 | Sale a bailar con reflectores | Ballena y chorro de agua |
| $4.395.000 | 3.000 | Baila con auriculares bajo la bola de espejos | Avioneta con bandera |
| $8.790.000 | 6.000 | Salta de un regalo con el moño de Formas | Tormenta eléctrica |
| $14.650.000 | 10.000 | Pasea en globo entre las nubes | Globos aerostáticos, silbido y chimeneas |
| $43.950.000 | 30.000 | Un ovni lo sube a bordo y se lo lleva | Saturno y cometas |
| $87.900.000 | 60.000 | Despega en un cohete, pasa la Luna y sigue hasta un planeta con anillos | Luna y fuegos artificiales |

Para Mili Formosa, el cierre de un negocio propio o sin responsable activa la película de *Steamboat Willie*.
Usa el apodo configurado en el Hub. Al cerrar negocios de otra persona sigue apareciendo Chispín.
La película se carga solo en la sesión de Mili con movimiento habilitado y fuera de «Ver como».
Desde $14.650.000 (US$10.000) se ve el tirón de la cuerda y contestan las tres chimeneas. Se puede silenciar el audio durante el festejo.

### Cierres de Mili desde el conector

Cuando Mili pasa un negocio propio o sin responsable a «Cierre ganado» desde el conector, el Hub guarda el festejo.
Se conserva el nombre, el monto y la moneda del cierre. Editar después una propiedad no genera otro festejo.
Los cierres hechos en la pantalla se festejan en el momento y quedan fuera de la cola.

Al volver al Hub, el mini Willie junto a Chispín indica cuántos le quedan. Con un clic arranca la tanda, del más antiguo
al más reciente. Al terminar cada película o elegir «Siguiente» o «Listo», se borra ese pendiente. «Después», Esc, tocar
el escenario o cambiar de pestaña conservan el que estaba en curso y los siguientes. Cuando se vacía la cola desaparece el botón.
Con movimiento reducido, se muestran tarjetas sin audio y se avanza a mano.

La migración `0166_festejos_cierres.sql` guarda los pendientes a partir de su instalación. El Hub comprueba si hay novedades
al abrirse, al recuperar el foco y cada 45 segundos mientras está visible. Solo la sesión personal puede reservar el primer
cierre y confirmar que se vio. Si la pestaña se cierra de golpe, la reserva caduca a los 45 segundos.

### Presentación de los festejos

Desde $2.930.000 el festejo ocupa la pantalla unos segundos. Podés tocar el escenario para volver a la ficha.
El aviso muestra el negocio y el importe en su moneda original.
La paleta, los degradados y la tipografía de Formas — Your Brand Loved se aplican solo a Chispín en `web/src/chispin-marca.css`.

Cuando entra el anticipo se pone los anteojos y reparte billetes.
Al quedar listo un pedido recibe la caja y aplaude. Cuando se entrega despide al camión y muestra la tilde.
Podés cortar el festejo con **Saltear**, con **Escape** o tocando el personaje. Si activás la opción de reducir
movimiento del sistema, siguen apareciendo los mensajes y se omiten las animaciones.

Con la ✕ junto al personaje o la luna del panel se esconde en el borde. Tocá a Chispín para que vuelva.

En una notebook (menos de 1440 px de ancho o 820 px de alto o menos) está siempre asomado al borde, salvo en Inicio, para no tapar
datos. No cambia lo que eligió cada uno: en un monitor grande aparece como siempre.
En Conversaciones se corre solo para dejar libre el botón de mandar. En celular se mantiene sobre la barra
inferior y el panel se abre desde abajo.

## Para los administradores

Desde los tres puntos en cada idea podés cambiar su estado y responderle al equipo. Los avisos llegan por la campanita.

| Qué pasa | A quién |
|---|---|
| Alguien propone una idea | A los administradores (`idea_nueva`) |
| Pasa a «en marcha» | A quien la propuso (`idea_en_curso`) |
| Se hizo | A quien la propuso (`idea_hecha`) y a todos los que la votaron (`idea_votada_hecha`) |
| No va | A quien la propuso (`idea_descartada`) |

Un clic en el aviso abre el buzón en esa idea, sin cambiar de pantalla. Un administrador también puede corregir o borrar
cualquier idea.

**Desde Claude** (conector del Hub): `ideas_del_hub` lista el buzón en el orden del ranking (filtra por `abiertas`,
`pendiente`, `en_curso`, `hecha` o `descartada`), y `marcar_idea` (solo administradores) la pasa de estado con la
respuesta. Así, al terminar una mejora en una sesión con Claude, se le puede pedir «marcá la idea 12 como hecha y
contales dónde está». El link de cada idea es `https://<hub>/?idea=<id>`: abre el buzón en esa idea.

## Cómo está hecho

- `migrations/0094_ideas.sql`: `ideas` (texto, quién, estado `pendiente` / `en_curso` / `hecha` / `descartada`,
  respuesta, cuándo y quién la marcó, borrado lógico) e `idea_votos` (un voto por persona e idea). `avisos.idea_id`.
- `src/worker/ideas.ts`: listar (todas, en el orden del ranking), crear (vota sola y avisa a los administradores; la
  misma idea abierta no se repite), corregir y borrar (autor mientras está pendiente, o administrador), votar (solo
  abiertas) y cambiar de estado (administradores, con los avisos). Rutas en `api.ts` (`/api/ideas…`); los de solo lectura
  también proponen y votan; mirando «Ver como», no.
- `web/src/Chispin.tsx` reúne el personaje, el buzón y los festejos. El navegador recuerda qué se vio, si está
  escondido, el borrador y qué festejó en `localStorage` con el prefijo `chispin.`.
- `web/src/ChispinDia.tsx` consulta `/api/tasks` al entrar a Mi día. Respeta los permisos y los límites del día
  en Argentina que devuelve el servidor.
- Los estilos están en `web/src/chispin.css` y `web/src/styles.css`.
- `test/ideas.test.mjs` prueba la API. Para probar la interfaz, con una sesión local de desarrollo y Playwright
  disponible, ejecutá `node --test test/chispin.cjs`. Acepta `CRM_URL` local y `CHROMIUM_PATH`. Las pruebas
  interceptan las escrituras en el navegador.
