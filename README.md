# X Unfollowers

Descubre qué cuentas que sigues en X (Twitter) no te siguen de vuelta y elige a cuáles dejar de seguir, con una interfaz que se abre dentro de x.com. Sin instalar nada y sin dar tu contraseña.

**➜ [jaimebg.github.io/x-unfollowers](https://jaimebg.github.io/x-unfollowers/)** (botón para copiar el código y demo interactiva)

## Cómo se usa

1. Copia el código desde la [web](https://jaimebg.github.io/x-unfollowers/) o desde [`xunfollowers.js`](xunfollowers.js).
2. Abre [x.com](https://x.com) con tu sesión iniciada y abre la consola: `⌘ ⌥ J` en Mac, `Ctrl Shift J` en Windows y Linux.
3. Pega el código y pulsa Enter. Si el navegador pide confirmar el pegado, escribe `allow pasting` y pulsa Enter.

La web también ofrece un marcador (bookmarklet) para no tener que abrir la consola.

## Qué hace

- **Escaneo en vivo** de tu lista de seguidos, guardado en tu navegador para la próxima vez.
- **Pestañas**: No te siguen, Lista blanca y Mutuos.
- **Lista blanca**: marca con ☆ las cuentas que quieres conservar. Se exporta e importa en JSON.
- **Filtros**: búsqueda por nombre, usuario o bio; ocultar verificados o privados; orden por antigüedad, seguidores o nombre.
- **Dejar de seguir por selección**, una a una, con pausas aleatorias (6–10 s por defecto) y botón para detener.
- **Protecciones**: si X limita las acciones (429) espera y reintenta con pausas crecientes; si las rechaza (401/403) se detiene.
- **Modo simulación** para probar la cola sin dejar de seguir a nadie.

## Cómo funciona

Es un único archivo JavaScript sin dependencias ni paso de compilación. Se ejecuta en la página de x.com, con tu sesión, y dibuja la interfaz en un Shadow DOM encima de la página. No hay servidor: nada sale de tu navegador.

Usa dos endpoints internos del cliente web de X:

- `GET /i/api/1.1/friends/list.json` — tus seguidos, 200 por petición. Cada cuenta trae el campo `followed_by`, así que no hace falta descargar tus seguidores.
- `POST /i/api/1.1/friendships/destroy.json` — dejar de seguir.

Son endpoints no documentados y pueden cambiar sin aviso.

## Desarrollo

`demo.html` carga la interfaz real con una API simulada, sin tocar X:

```bash
python3 -m http.server 8765 --bind 127.0.0.1
# http://127.0.0.1:8765/demo.html
# ?n=2000 cambia el número de cuentas; ?fail=429 y ?fail=403 simulan errores al dejar de seguir
```

La web (`index.html`) se publica con GitHub Pages desde la raíz de `main`.

## Créditos

Este proyecto se basa en las ideas de dos proyectos:

- **[InstagramUnfollowers](https://github.com/davidarroyo1234/InstagramUnfollowers)** de davidarroyo1234: la experiencia de pegar un script en la consola y obtener una interfaz completa (escaneo, lista blanca, selección), además de la idea de una web con botón de copiar.
- **[XCleanse](https://github.com/yashk1998/XCleanse)** de yashk1998: el enfoque para X, usando los endpoints internos con la sesión del navegador y pausas ante los límites.

El código de X Unfollowers está escrito desde cero.

## Aviso

Automatizar acciones va contra las reglas de X y puede acabar en límites o restricciones de tu cuenta. Úsalo en tandas pequeñas y bajo tu responsabilidad. Proyecto independiente, no afiliado a X Corp.

## Licencia

[MIT](LICENSE)
