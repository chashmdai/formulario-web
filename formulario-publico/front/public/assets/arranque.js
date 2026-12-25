/* Antes de pintar: tema y tamaño de texto elegidos, portada oculta si se abre otra vista, y salida rápida disponible desde el comienzo. */
(function (raiz, busqueda) {
  try {
    var tema = localStorage.getItem('siger:theme'), escala = Number(localStorage.getItem('siger:font-scale'));
    if (tema === 'dark' || tema === 'contrast') raiz.dataset.theme = tema;
    if (escala >= 1 && escala <= 1.3) raiz.style.setProperty('--escala', String(escala));
    if (sessionStorage.getItem('ddn:ingreso-cu')) raiz.dataset.ruta = 'interior';
  } catch { /* Valores por defecto. */ }
  // «Salir rápido» responde aunque la aplicación aún no haya llegado (conexión lenta) o no llegue a cargar.
  document.addEventListener('click', function (evento) {
    if ('lista' in raiz.dataset || !evento.target.closest('.cabecera-salir')) return;
    try { localStorage.setItem('ddn:salida', 'sitio'); } catch { /* Sin almacenamiento no hay marca. */ }
    raiz.classList.add('saliendo'); location.replace('https://www.google.com/');
  });
  if (location.pathname !== '/' || /[?&](vista=(?!inicio)|formulario)/.test(busqueda)) raiz.dataset.ruta = 'interior';
})(document.documentElement, location.search);
