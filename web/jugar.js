// Reproductor de un juego Wollok. El estado vive en data-estado del escenario
// (cargando → listo → jugando, o error) y el CSS muestra el cartel que corresponde.
(() => {
  const escenario = document.querySelector('.escenario')
  const contenedor = document.getElementById('game')
  const jugar = document.getElementById('jugar')
  const reiniciar = document.getElementById('reiniciar')
  const reintentar = document.getElementById('reintentar')
  const completa = document.getElementById('completa')
  const detalle = document.getElementById('error-detalle')

  let proyecto = null
  let sketch = null
  let resolucion = null

  const estado = () => escenario.dataset.estado
  const pasarA = nuevo => {
    escenario.dataset.estado = nuevo
    reiniciar.disabled = !['jugando', 'error'].includes(nuevo)
    if (nuevo === 'listo') jugar.focus({ preventScroll: true })
    if (nuevo === 'error') reintentar.focus({ preventScroll: true })
  }

  const fallar = error => {
    console.error(error)
    sketch?.noLoop()
    detalle.textContent = error?.message ?? String(error)
    pasarA('error')
  }

  // LocalGame dimensiona el canvas una sola vez al arrancar; esto lo reajusta al cambiar
  // el tamaño de la ventana o entrar en pantalla completa, sin deformar los píxeles.
  const ajustar = () => {
    const canvas = contenedor.querySelector('canvas')
    if (!canvas || !resolucion) return
    const escala = Math.min(contenedor.clientWidth / resolucion.width, contenedor.clientHeight / resolucion.height)
    canvas.style.width = `${Math.floor(resolucion.width * escala)}px`
    canvas.style.height = `${Math.floor(resolucion.height * escala)}px`
  }
  new ResizeObserver(ajustar).observe(contenedor)
  new MutationObserver(ajustar).observe(contenedor, { childList: true })

  const arrancar = () => {
    if (!proyecto) return
    sketch?.remove()
    contenedor.replaceChildren()
    try {
      const juego = new LocalGame(proyecto)
      sketch = juego.start(contenedor)
      resolucion = juego.canvasResolution
      pasarA('jugando')
      escenario.focus({ preventScroll: true })
    } catch (error) {
      fallar(error)
    }
  }

  // p5 escucha los clicks en window y LocalGame devuelve false, que p5 convierte en preventDefault:
  // con un juego corriendo, ningún link de la página navegaba. Los clicks fuera del juego no le llegan.
  for (const tipo of ['click', 'dblclick']) {
    document.addEventListener(tipo, event => { if (!contenedor.contains(event.target)) event.stopPropagation() })
  }

  window.addEventListener('error', event => { if (estado() === 'jugando') fallar(event.error ?? event.message) })
  window.addEventListener('unhandledrejection', event => { if (estado() === 'jugando') fallar(event.reason) })

  jugar.addEventListener('click', arrancar)
  reintentar.addEventListener('click', arrancar)
  reiniciar.addEventListener('click', () => { reiniciar.blur(); arrancar() })
  document.addEventListener('keydown', event => {
    if (event.key === 'Enter' && estado() === 'listo') {
      event.preventDefault()
      arrancar()
    }
  })

  if (document.fullscreenEnabled) {
    completa.hidden = false
    completa.addEventListener('click', () => {
      completa.blur()
      if (document.fullscreenElement) document.exitFullscreen()
      else escenario.requestFullscreen().catch(error => console.warn(error))
    })
    document.addEventListener('fullscreenchange', () => {
      const activa = document.fullscreenElement === escenario
      completa.setAttribute('aria-pressed', String(activa))
      completa.querySelector(':scope > span:last-child').textContent = activa ? 'Salir de pantalla completa' : 'Pantalla completa'
      escenario.focus({ preventScroll: true })
    })
  }

  fetch('game.json')
    .then(respuesta => {
      if (!respuesta.ok) throw new Error(`No se pudo cargar game.json (${respuesta.status})`)
      return respuesta.json()
    })
    .then(datos => { proyecto = datos; pasarA('listo') })
    .catch(fallar)
})()
