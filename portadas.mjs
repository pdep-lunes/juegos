// Abre cada juego de dist/ en Chrome, lo arranca, anota los errores que tira y guarda
// una captura en portadas/<id>.jpg (la portada de la tarjeta). Sirve también como prueba
// de humo: termina con error si algún juego no arranca.
// Uso: node portadas.mjs [grupo-03 grupo-08 ...]   (sin argumentos, todos)
// Requiere Google Chrome instalado (Playwright lo usa con channel: 'chrome').

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(root, 'dist')
const salida = path.join(root, 'portadas')
const ESPERA_MS = 3000

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav' }

const servidor = http.createServer((req, res) => {
  let file = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (!file.startsWith(dist)) return res.writeHead(403).end()
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html')
  if (!fs.existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
})
await new Promise(resolve => servidor.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${servidor.address().port}`

const todos = JSON.parse(fs.readFileSync(path.join(dist, 'juegos.json'), 'utf8'))
const pedidos = process.argv.slice(2)
const juegos = pedidos.length ? todos.filter(j => pedidos.includes(j.id)) : todos
fs.mkdirSync(salida, { recursive: true })

const browser = await chromium.launch({ channel: 'chrome' })
const resultados = []
for (const { id, titulo } of juegos) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errores = []
  page.on('pageerror', error => errores.push(error.message))
  page.on('console', msg => { if (msg.type() === 'error') errores.push(msg.text()) })
  page.on('requestfailed', req => errores.push(`no cargó ${req.url().replace(base, '')}`))
  page.on('response', res => { if (res.status() >= 400) errores.push(`${res.status()} ${res.url().replace(base, '')}`) })
  let estado = 'sin abrir'
  try {
    await page.goto(`${base}/${id}/`)
    await page.waitForSelector('.escenario[data-estado="listo"]', { timeout: 15000 })
    await page.click('#jugar')
    await page.waitForSelector('#game canvas', { timeout: 15000 })
    await page.waitForTimeout(ESPERA_MS)
    estado = await page.$eval('.escenario', el => el.dataset.estado)
    if (estado === 'jugando') await page.locator('#game canvas').screenshot({ path: path.join(salida, `${id}.jpg`), type: 'jpeg', quality: 85 })
  } catch (error) {
    errores.push(error.message.split('\n')[0])
    estado = await page.$eval('.escenario', el => el.dataset.estado).catch(() => estado)
  }
  const ok = estado === 'jugando' && errores.length === 0
  resultados.push({ id, ok })
  console.log(`${ok ? '✔' : '✘'} ${id} "${titulo}": ${estado}${errores.length ? `\n    ${[...new Set(errores)].slice(0, 5).join('\n    ')}` : ''}`)
  await page.close()
}
await browser.close()
servidor.close()

const fallidos = resultados.filter(r => !r.ok).map(r => r.id)
console.log(`\n${resultados.length - fallidos.length}/${resultados.length} juegos arrancan sin errores. Portadas en ${path.relative(process.cwd(), salida)}/`)
if (fallidos.length) {
  console.error(`Revisar: ${fallidos.join(', ')}`)
  process.exitCode = 1
}
