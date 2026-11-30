// Genera un sitio estático (dist/) con cada juego Wollok corriendo 100% en el navegador.
// Uso: node build.mjs
// Requiere wollok-ts-cli instalado globalmente (de ahí se toma el runtime web: p5 + wollok-ts + LocalGame).

import { execFileSync, execSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(root, 'dist')
const SITE_URL = 'https://pdep-lunes.github.io/juegos/'
const juegos = JSON.parse(fs.readFileSync(path.join(root, 'juegos.json'), 'utf8'))

const SOURCE_EXT = ['.wlk', '.wpgm']
const ASSET_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.mp3', '.ogg', '.wav']
const SOUND_EXT = ['.mp3', '.ogg', '.wav']
const IGNORED_DIRS = new Set(['node_modules', '.git', 'log', '.vscode'])

const git = (cwd, args, options = {}) => execFileSync('git', args, { cwd, maxBuffer: 1 << 30, ...options })

const findRuntime = () => {
  const globalModules = execSync('npm root -g').toString().trim()
  const lib = path.join(globalModules, 'wollok-ts-cli', 'dist', 'public', 'game', 'lib')
  if (!fs.existsSync(path.join(lib, 'game-index.js'))) throw new Error(`No encontré el runtime de Wollok Game en ${lib}`)
  return lib
}

const walk = (dir, base = dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return IGNORED_DIRS.has(entry.name) ? [] : walk(full, base)
    return [path.relative(base, full).split(path.sep).join('/')]
  })

const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

const gameTitle = sources => {
  for (const { content } of sources) {
    const match = content.match(/game\.title\(\s*"([^"]*)"\s*\)/)
    if (match) return match[1]
  }
  return null
}

// Cada grupo armó el proyecto Wollok en una carpeta distinta. El proyecto es la carpeta con
// package.json más cercana al único .wpgm del repo; `path` en juegos.json pisa la búsqueda.
const locateProject = files => {
  const programs = files.filter(f => f.endsWith('.wpgm') && !f.split('/').some(part => IGNORED_DIRS.has(part)))
  if (programs.length !== 1) throw new Error(`se esperaba 1 .wpgm y hay ${programs.length} (${programs.join(', ')}); indicá "path" en juegos.json`)
  const manifests = new Set(files.filter(f => path.posix.basename(f) === 'package.json').map(f => path.posix.dirname(f)))
  for (let dir = path.posix.dirname(programs[0]); ; dir = path.posix.dirname(dir)) {
    if (manifests.has(dir)) return dir
    if (dir === '.') return path.posix.dirname(programs[0])
  }
}

const githubUrl = remote => remote.replace(/^git@github\.com:/, 'https://github.com/').replace(/\.git$/, '')

// Exporta el proyecto tal como está commiteado en `ref` (por defecto origin/main),
// así cambios locales sin commitear no se cuelan en lo publicado.
const exportProject = ({ id, repo, path: override, ref = 'origin/main' }) => {
  const repoDir = path.resolve(root, repo)
  if (!fs.existsSync(repoDir)) throw new Error(`no está clonado en ${repoDir}`)
  git(repoDir, ['fetch', '--quiet', 'origin'])
  const sha = git(repoDir, ['rev-parse', '--short', ref]).toString().trim()
  const files = git(repoDir, ['ls-tree', '-r', '-z', '--name-only', ref]).toString().split('\0').filter(Boolean)
  const subPath = override ?? locateProject(files)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `juego-${id}-`))
  const tar = git(repoDir, ['archive', '--format=tar', ref, ...(subPath === '.' ? [] : ['--', subPath])])
  execFileSync('tar', ['-x', '-C', tmp], { input: tar, maxBuffer: 1 << 30 })
  const repoUrl = githubUrl(git(repoDir, ['remote', 'get-url', 'origin']).toString().trim())
  return {
    projectDir: path.join(tmp, subPath),
    sha,
    codeUrl: `${repoUrl}/tree/${sha}/${subPath === '.' ? '' : subPath.split('/').map(encodeURIComponent).join('/')}`,
    cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }),
  }
}

const buildGame = juego => {
  const { projectDir, cleanup, ...origin } = exportProject(juego)
  try { return buildFrom(juego, projectDir, origin) } finally { cleanup() }
}

const buildFrom = (juego, projectDir, { sha, codeUrl }) => {
  const { id } = juego
  const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8'))
  const assetsFolder = pkg.resourceFolder ?? 'assets'
  const outDir = path.join(dist, id)
  fs.mkdirSync(outDir, { recursive: true })

  const sources = walk(projectDir)
    .filter(f => SOURCE_EXT.includes(path.extname(f)))
    .map(name => ({ name, content: fs.readFileSync(path.join(projectDir, name), 'utf8') }))
  const main = sources.find(s => s.name.endsWith('.wpgm')).name.replace(/\.wpgm$/, '').replace(/\//g, '.')

  const assetsDir = path.join(projectDir, assetsFolder)
  // `excluir` en juegos.json saca assets que el juego no usa (p. ej. un GIF de demo para el README),
  // porque LocalGame precarga todas las imágenes de game.json.
  const excluir = new Set(juego.excluir ?? [])
  const assets = fs.existsSync(assetsDir)
    ? walk(assetsDir).filter(f => ASSET_EXT.includes(path.extname(f).toLowerCase()) && !excluir.has(f))
    : []
  for (const asset of assets) {
    const target = path.join(outDir, 'assets', asset)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(path.join(assetsDir, asset), target)
  }

  // En Mac y Windows "puerta.png" encuentra "Puerta.png", así que con `wollok run` anda; LocalGame busca el
  // nombre exacto. Cada nombre que el código usa y solo coincide ignorando mayúsculas se suma como alias.
  const literales = new Set(sources.flatMap(s => [...s.content.matchAll(/"([^"\n]+\.(?:png|jpe?g|gif|webp|mp3|ogg|wav))"/gi)].map(m => m[1])))
  const alias = new Map(assets.map(f => [f, [f]]))
  for (const nombre of literales) {
    if (alias.has(nombre)) continue
    const real = assets.find(f => f.toLowerCase() === nombre.toLowerCase())
    if (!real) continue
    alias.get(real).push(nombre)
    console.warn(`  ⚠ ${id}: el código pide "${nombre}" pero el archivo es "${real}" (anda en Mac/Windows, no en la web ni en Linux)`)
  }

  const isSound = f => SOUND_EXT.includes(path.extname(f).toLowerCase())
  const media = f => ({ possiblePaths: alias.get(f), url: `assets/${f.split('/').map(encodeURIComponent).join('/')}` })
  const project = {
    main,
    sources,
    description: '',
    images: assets.filter(f => !isSound(f)).map(media),
    sounds: assets.filter(isSound).map(media),
  }
  fs.writeFileSync(path.join(outDir, 'game.json'), JSON.stringify(project))

  const portadaSrc = path.join(root, 'portadas', `${id}.jpg`)
  const portada = fs.existsSync(portadaSrc)
  if (portada) fs.copyFileSync(portadaSrc, path.join(outDir, 'portada.jpg'))

  const ficha = {
    id,
    numero: id.match(/\d+/)?.[0] ?? id,
    titulo: juego.titulo ?? gameTitle(sources) ?? id,
    descripcion: juego.descripcion ?? '',
    controles: juego.controles ?? [],
    sha,
    codeUrl,
    portada,
  }
  fs.writeFileSync(path.join(outDir, 'index.html'), gameHtml(ficha))
  console.log(`✔ ${id}@${sha}: "${ficha.titulo}" (${sources.length} fuentes, ${assets.length} assets, programa ${main}${portada ? '' : ', sin portada'})`)
  return ficha
}

// "← ↑ → ↓ o W A S D" → teclas en <kbd>, las palabras en minúscula ("o", "a") quedan como texto.
// Los grupos de hasta 4 teclas no se cortan, así "W A S D" no queda partido en dos renglones.
const teclasHtml = teclas =>
  teclas.split(/ ([a-zñ]+) /).map((parte, i) => {
    if (i % 2) return `<span>${escapeHtml(parte)}</span>`
    const keys = parte.split(' ')
    return `<span class="teclas${keys.length <= 4 ? ' juntas' : ''}">${keys.map(k => `<kbd>${escapeHtml(k)}</kbd>`).join('')}</span>`
  }).join('')

const icon = paths => `<svg class="icono" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">${paths}</svg>`
const ICONOS = {
  volver: icon('<path d="M15 18l-6-6 6-6"/>'),
  reiniciar: icon('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  expandir: icon('<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>'),
  contraer: icon('<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>'),
  codigo: icon('<path d="M16 18l6-6-6-6M8 6l-6 6 6 6"/>'),
}
const PLAY = '<svg class="triangulo" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/></svg>'
const FAVICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🎮</text></svg>')}`

// La Bitácora guarda el tema elegido en localStorage.theme (mismo origen), así que lo respetamos.
const THEME = `<script>try{const t=localStorage.getItem('theme');if(t==='dark'||t==='light')document.documentElement.classList.add(t)}catch{}</script>`

const head = ({ title, description, image, url, css }) => `<meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${THEME}
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${url}" />${image ? `
  <meta property="og:image" content="${image}" />
  <meta name="twitter:card" content="summary_large_image" />` : ''}
  <link rel="icon" href="${FAVICON}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fira+Code&family=Lora:wght@600&family=Work+Sans:wght@400;500;600&display=swap" />
  <link rel="stylesheet" href="${css}" />`

const gameHtml = f => `<!doctype html>
<html lang="es">
<head>
  ${head({
    title: `${f.titulo} · Grupo ${f.numero} · Juegos de PdeP`,
    description: f.descripcion,
    image: f.portada && `${SITE_URL}${f.id}/portada.jpg`,
    url: `${SITE_URL}${f.id}/`,
    css: '../lib/juegos.css',
  })}
  <script src="../lib/p5.min.js" defer></script>
  <script src="../lib/p5.sound.min.js" defer></script>
  <script src="../lib/game-index.js" defer></script>
  <script src="../lib/jugar.js" defer></script>
</head>
<body class="juego">
  <header class="barra">
    <a class="boton boton-fantasma" href="../">${ICONOS.volver}<span>Juegos</span></a>
    <div class="barra-titulo">
      <h1>${escapeHtml(f.titulo)}</h1>
      <span class="grupo">Grupo ${f.numero}</span>
    </div>
    <div class="barra-acciones">
      <button class="boton boton-fantasma" id="reiniciar" type="button" disabled>${ICONOS.reiniciar}<span>Reiniciar</span></button>
      <button class="boton boton-fantasma" id="completa" type="button" aria-pressed="false" hidden>
        <span class="icono-cruzado"><span data-icono="expandir">${ICONOS.expandir}</span><span data-icono="contraer">${ICONOS.contraer}</span></span>
        <span>Pantalla completa</span>
      </button>
    </div>
  </header>
  <main class="sala">
    <section class="escenario" data-estado="cargando" aria-label="Juego" tabindex="-1">
      <div id="game"></div>
      <div class="cartel">${f.portada ? `
        <img class="cartel-fondo" src="portada.jpg" alt="" />` : ''}
        <div class="cartel-contenido" aria-live="polite">
          <p class="cartel-cargando">Cargando el juego…</p>
          <button class="boton-jugar" id="jugar" type="button">${PLAY}<span>Jugar</span></button>
          <p class="cartel-pista">o apretá <kbd>Enter</kbd></p>
          <div class="cartel-error">
            <p><strong>El juego tuvo un error</strong></p>
            <p class="cartel-error-detalle" id="error-detalle"></p>
            <button class="boton boton-claro" id="reintentar" type="button">${ICONOS.reiniciar}<span>Reintentar</span></button>
          </div>
        </div>
      </div>
    </section>
    <aside class="ficha">
      <p class="ficha-descripcion">${escapeHtml(f.descripcion)}</p>${f.controles.length ? `
      <h2>Controles</h2>
      <dl class="controles">
${f.controles.map(([teclas, accion]) => `        <div><dt>${teclasHtml(teclas)}</dt><dd>${escapeHtml(accion)}</dd></div>`).join('\n')}
      </dl>` : ''}
      <p class="aviso-tactil">Este juego se juega con teclado. Abrilo desde una computadora.</p>
      <a class="ficha-codigo" href="${f.codeUrl}">${ICONOS.codigo}<span>Ver el código en GitHub</span><code>${f.sha}</code></a>
    </aside>
  </main>
</body>
</html>
`

const tarjeta = f => `      <li>
        <a class="cuadro" href="${f.id}/">
          <div class="cuadro-imagen">${f.portada
            ? `<img src="${f.id}/portada.jpg" alt="" loading="lazy" width="640" height="400" />`
            : `<span class="cuadro-numero" aria-hidden="true">${f.numero}</span>`}</div>
          <div class="cuadro-cabeza"><h2>${escapeHtml(f.titulo)}</h2><span class="grupo">Grupo ${f.numero}</span></div>
          <p>${escapeHtml(f.descripcion)}</p>
        </a>
      </li>`

const anio = new Date().getFullYear()

const indexHtml = fichas => `<!doctype html>
<html lang="es">
<head>
  ${head({
    title: `Juegos ${anio} · PdeP Lunes Mañana`,
    description: `Los juegos de los ${fichas.length} grupos de Paradigmas de Programación, para jugar en el navegador.`,
    image: fichas.find(f => f.portada) && `${SITE_URL}${fichas.find(f => f.portada).id}/portada.jpg`,
    url: SITE_URL,
    css: 'lib/juegos.css',
  })}
</head>
<body class="indice" id="arriba">
  <header class="sitio-header">
    <div class="columna">
      <a class="marca" href="/">PdeP Lunes Mañana</a>
      <nav class="nav" aria-label="Secciones">
        <a href="/bitacora">bitácora</a><span aria-hidden="true">/</span><a href="./" aria-current="page">juegos</a>
      </nav>
    </div>
  </header>
  <section class="columna intro">
    <h1>Juegos ${anio}</h1>
    <p>Los TPs de objetos de los ${fichas.length} grupos, hechos en Wollok Game. Elegí uno y jugalo en el navegador, sin instalar nada.</p>
  </section>
  <main class="columna">
    <ul class="grilla">
${fichas.map(tarjeta).join('\n')}
    </ul>
  </main>
  <footer class="columna pie">
    <a href="#arriba">Ir arriba</a>
    <span>PdeP Lunes Mañana</span>
  </footer>
</body>
</html>
`

fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(path.join(dist, 'lib'), { recursive: true })
const runtime = findRuntime()
for (const f of ['p5.min.js', 'p5.sound.min.js', 'game-index.js']) fs.copyFileSync(path.join(runtime, f), path.join(dist, 'lib', f))
for (const f of fs.readdirSync(path.join(root, 'web'))) fs.copyFileSync(path.join(root, 'web', f), path.join(dist, 'lib', f))
fs.writeFileSync(path.join(dist, '.nojekyll'), '')

const fichas = []
const fallas = []
for (const juego of juegos) {
  try { fichas.push(buildGame(juego)) } catch (error) {
    fallas.push(juego.id)
    console.error(`✘ ${juego.id}: ${error.message}`)
  }
}
fs.writeFileSync(path.join(dist, 'index.html'), indexHtml(fichas))
fs.writeFileSync(path.join(dist, 'juegos.json'), JSON.stringify(fichas.map(({ id, titulo }) => ({ id, titulo }))))
console.log(`\n${fichas.length} juegos en ${path.relative(process.cwd(), dist) || '.'}/`)
if (fallas.length) {
  console.error(`No se pudieron armar: ${fallas.join(', ')}`)
  process.exitCode = 1
}
