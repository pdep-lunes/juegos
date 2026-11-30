# Juegos de PdeP Lunes

Los juegos en Wollok de los TPs de objetos, jugables en el navegador en
**https://pdep-lunes.github.io/juegos/**.

## Cómo funciona

`wollok run` levanta un servidor Node que corre el intérprete y le manda el estado del
tablero a la página por socket.io, así que no se puede publicar tal cual en un hosting estático.
Pero la librería del cliente (`game-index.js`, que viene con `wollok-ts-cli`) también trae
`LocalGame`, que corre el intérprete **en el navegador**. El build arma, por cada grupo:

```
dist/
  index.html            ← galería de juegos
  lib/                  ← p5 + wollok-ts + LocalGame, y web/ (juegos.css, jugar.js)
  grupo-NN/
    index.html          ← reproductor: cartel de inicio, reiniciar, pantalla completa, controles
    game.json           ← fuentes .wlk/.wpgm + lista de imágenes/sonidos
    portada.jpg         ← copia de portadas/grupo-NN.jpg, si existe
    assets/             ← la carpeta resourceFolder del proyecto
```

Las fuentes se toman de lo **commiteado en `origin/main`** de cada repo de grupo (con
`git archive`), no de la copia local, para no publicar cambios sin commitear.

Cada grupo armó el proyecto Wollok en una carpeta distinta (`wollok/`, `tp-objetos/`,
`TP - RappiGame/`, `wollok/Sokoban/`…). El build la encuentra solo: busca el único `.wpgm`
del repo y sube hasta la carpeta con `package.json` más cercana. Si un grupo falla, el resto se
arma igual y al final se lista qué grupos no se pudieron armar (y el comando sale con error).

## Requisitos

- Node y `wollok-ts-cli` instalado globalmente (`npm i -g wollok-ts-cli`)
- Los repos de los grupos clonados al lado de este (`../grupo-NN-2026`)
- Para las portadas: `npm install` y Google Chrome instalado

## Uso

```sh
npm run build      # genera dist/
npm run portadas   # build + abre cada juego en Chrome, guarda portadas/*.jpg y reporta errores
npm run serve      # http://localhost:8765 para probar
npm run deploy     # build + push de dist/ a la rama gh-pages
```

`npm run portadas` también es la prueba de humo: arranca cada juego y falla si alguno tira
errores en la consola o no carga un archivo. Con `node portadas.mjs grupo-03 grupo-08` corre
solo esos. Las portadas son archivos comunes: se pueden reemplazar a mano por una captura mejor.

## Agregar o editar un juego

Cada entrada de `juegos.json`:

```json
{
  "id": "grupo-NN",
  "repo": "../grupo-NN-2026",
  "titulo": "Opcional, pisa el game.title() del código",
  "descripcion": "Una o dos oraciones para la tarjeta y la página del juego.",
  "controles": [["← ↑ → ↓", "Moverse"], ["Espacio", "Disparar"]]
}
```

En `controles`, cada palabra se muestra como tecla salvo las que van en minúscula (`o`, `a`),
que quedan como texto: `"← ↑ → ↓ o W A S D"`. Opcionales: `"path"` si el repo tiene más de un
`.wpgm`, `"ref"` para publicar otra rama o commit (por defecto `origin/main`) y `"excluir"`, una lista
de assets (relativos a la carpeta de assets) que el juego no usa y no hace falta publicar ni precargar,
como un GIF de demo para el README: `"excluir": ["demo.gif"]`.
