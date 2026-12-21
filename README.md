# 💣 Michibum

Juego de cartas para jugar desde el móvil con amigos. Roba cartas por turnos: si te sale una Michi Bomba y no tienes Antibombas, explotas. Gana el último que queda.

De 2 a 5 jugadores. Uno crea la sala, comparte el código (o el enlace) y los demás entran desde su móvil.

## Publicarlo gratis en Vercel

Necesitas una cuenta de Vercel y otra de GitHub (las dos gratis).

1. **Sube esta carpeta a GitHub.** Crea un repositorio nuevo y sube todos los archivos (puedes arrastrarlos en la web de GitHub con «Add file → Upload files»).
2. **Importa el proyecto en Vercel.** En vercel.com pulsa *Add New → Project*, elige el repositorio y pulsa *Deploy*. No hace falta tocar ninguna opción.
3. **Conecta la base de datos.** Las partidas se guardan en Upstash Redis, que tiene plan gratuito:
   - En tu proyecto de Vercel ve a la pestaña **Storage**.
   - Elige **Upstash** (Redis) en el Marketplace y créala con el plan **Free**.
   - Conéctala a tu proyecto marcando todos los entornos. Vercel añade solo las claves (`KV_REST_API_URL` y `KV_REST_API_TOKEN`).
4. **Vuelve a desplegar.** Pestaña *Deployments* → en el último, menú ⋯ → *Redeploy*. Las claves solo se cargan en un despliegue nuevo.
5. Abre la dirección de tu proyecto (algo como `michibum-tunombre.vercel.app`) en el móvil, crea una sala y pásale el enlace a tus amigos.

Consejo: en el móvil, usa «Añadir a pantalla de inicio» para tenerlo como una app.

Si al crear una sala sale «Falta conectar la base de datos», repasa los pasos 3 y 4.

## Probarlo en tu ordenador

```bash
npm install
npm run dev
```

Abre http://localhost:3000. En local no hace falta Redis: guarda las partidas en memoria. Para jugar desde el móvil en la misma wifi, usa la dirección que aparece en la terminal.

## Cómo está hecho

- `index.html`: todo lo que se ve en el móvil (pantallas, cartas, animaciones).
- `api/room.js`: la única función del servidor. Vercel la publica en `/api/room`.
- `lib/engine.js`: las reglas del juego. El servidor es el que manda: cada jugador solo recibe sus propias cartas, así nadie puede hacer trampas mirando el código.
- `lib/store.js`: guarda cada sala en Redis. Las salas se borran solas tras 8 horas sin actividad.
- Los móviles preguntan al servidor cada segundo si ha cambiado algo. Cuando alguien juega una carta, hay 3,5 segundos (la mecha) para responder con ¡Ni hablar!

## Ajustes fáciles

- **Tiempo para decir ¡Ni hablar!**: `WINDOW_MS` en `lib/engine.js`.
- **Tiempo para elegir** (soborno, esconder la bomba): `CHOICE_MS` en `lib/engine.js`.
- **Nombres, emojis y textos de las cartas**: el objeto `CARDS` al principio del `<script>` de `index.html` (y `NAMES` en `lib/engine.js` para los mensajes del registro).
- **Cuántas cartas de cada tipo**: `COUNTS` en `lib/engine.js`.

## Si alguien se queda colgado

El anfitrión puede abrir el menú (☰) y expulsar a quien no responda, para que la partida siga. Si alguien cierra el navegador, al volver a abrir el enlace recupera su sitio y sus cartas.
Creador: Serafín Roldán Esteban
