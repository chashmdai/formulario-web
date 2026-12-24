/* Antes de pintar: aplica el tema y el tamaño de texto elegidos, y evita mostrar la portada si se abre otra vista. */
(function (raiz, busqueda) {
  try {
    var tema = localStorage.getItem('siger:theme'), escala = Number(localStorage.getItem('siger:font-scale'));
    if (tema === 'dark' || tema === 'contrast') raiz.dataset.theme = tema;
    if (escala >= 1 && escala <= 1.3) raiz.style.setProperty('--escala', String(escala));
    if (sessionStorage.getItem('ddn:ingreso-cu')) raiz.dataset.ruta = 'interior';
  } catch { /* Valores por defecto. */ }
  if (location.pathname !== '/' || /[?&](vista=(?!inicio)|formulario)/.test(busqueda)) raiz.dataset.ruta = 'interior';
})(document.documentElement, location.search);
