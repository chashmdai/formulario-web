import { useSyncExternalStore } from 'react';

/**
 * Navegación de la aplicación sobre la History API. Las direcciones son las mismas que ya usan el backend y
 * ClaveÚnica (`/`, `/?vista=…`, `/antecedentes`): cambiar de vista ya no recarga la página ni vuelve a descargarla.
 * Cada entrada guarda su posición (`i`) y, dentro de un formulario, el paso; nunca datos de la persona.
 */
export type Vista = 'raiz' | 'inicio' | 'nna' | 'adulto' | 'antecedentes' | 'provisional';
export interface Ruta { vista: Vista; modo?: 'cu' | 'manual'; parametros: URLSearchParams }

export const RUTA_INICIO = '/?vista=inicio';
export const RUTA_NNA = '/?vista=formulario-nna';
export const RUTA_ADULTO = '/?vista=formulario-adulto';
export const rutaAdulto = (modo: 'cu' | 'manual') => `${RUTA_ADULTO}&modo=${modo}`;

export function interpretar(pathname: string, search: string): Ruta {
  const parametros = new URLSearchParams(search), vista = parametros.get('vista'), modo = parametros.get('modo');
  if (pathname === '/antecedentes') return { vista: 'antecedentes', parametros };
  if (vista === 'inicio') return { vista: 'inicio', parametros };
  if (vista === 'formulario-nna') return { vista: 'nna', parametros };
  if (vista === 'formulario-adulto') return { vista: 'adulto', parametros, ...(modo === 'cu' || modo === 'manual' ? { modo } : {}) };
  if (vista === 'provisional' || parametros.has('formulario')) return { vista: 'provisional', parametros };
  return { vista: 'raiz', parametros };
}

interface Entrada { i: number; paso?: string }
const entrada = (): Entrada => {
  const state = window.history.state as Partial<Entrada> | null;
  return { i: typeof state?.i === 'number' ? state.i : 0, ...(typeof state?.paso === 'string' ? { paso: state.paso } : {}) };
};
const oyentes = new Set<() => void>();
const direccion = () => window.location.pathname + window.location.search;
function aceptar() { const { i, paso: registrado } = entrada(); posicion = i; paso = registrado; actual = direccion(); oyentes.forEach(oyente => oyente()); }

/** Un formulario con cambios puede retener la salida; decide él mismo cómo preguntar. */
type Retencion = (continuar: () => void) => boolean;
let retener: Retencion | null = null;
// Última entrada aceptada. No se lee `location` al renderizar: mientras se retiene una salida, el navegador ya cambió
// la dirección y el formulario debe seguir en pie.
let posicion = 0, actual = '', paso: string | undefined, omitir = 0, escuchando = false, navegada = false;
const pasosVistos = new Map<number, string>();
/**
 * Formulario que se está cerrando. `history.go` es asíncrono y su llegada es ineludible: al producirse se muestra `url`,
 * que es la última dirección pedida; lo que la persona haya abierto entre tanto prevalece.
 */
let cierre: { primera: number; url: string } | null = null;

function alRetroceder() {
  if (omitir > 0) { omitir--; posicion = entrada().i; return; }
  if (cierre?.primera === entrada().i) { const { primera, url } = cierre; cierre = null; posicion = primera; navegar(url, { reemplazar: true }); return; }
  const destino = direccion(), siguiente = entrada().i, salto = siguiente - posicion;
  if (destino !== actual && retener && salto !== 0) {
    const guardia = retener;
    if (guardia(() => { retener = null; window.history.go(salto); })) {
      // Se restituye la entrada del formulario: la dirección y lo escrito quedan como estaban.
      omitir++; window.history.go(-salto); return;
    }
  }
  aceptar();
}
function escuchar() {
  if (escuchando) return;
  escuchando = true; aceptar();
  // Cada vista decide su posición de lectura; la restauración del navegador competiría con ella.
  window.history.scrollRestoration = 'manual';
  window.addEventListener('popstate', alRetroceder);
}
function suscribir(oyente: () => void) {
  escuchar(); oyentes.add(oyente);
  return () => { oyentes.delete(oyente); };
}

/** Cambia de vista. `reemplazar` quita la entrada actual del historial (derivaciones y retornos). */
export function navegar(url: string, { reemplazar = false }: { reemplazar?: boolean } = {}) {
  escuchar(); navegada = true;
  if (cierre) cierre.url = url;
  if (!reemplazar) posicion++;
  pasosVistos.delete(posicion);
  window.history[reemplazar ? 'replaceState' : 'pushState']({ i: posicion }, '', url);
  aceptar();
  window.scrollTo?.({ top: 0, behavior: 'instant' });
}
/** Registra el paso visible: «Atrás» del navegador vuelve al paso anterior en vez de abandonar el formulario. */
export function registrarPaso(nombre: string, { reemplazar = false }: { reemplazar?: boolean } = {}) {
  escuchar();
  if (paso === nombre) return;
  if (!reemplazar) posicion++;
  pasosVistos.set(posicion, nombre);
  window.history[reemplazar ? 'replaceState' : 'pushState']({ i: posicion, paso: nombre }, '', actual);
  aceptar();
}
export function usePasoRegistrado(): string | undefined { return useSyncExternalStore(suscribir, () => { escuchar(); return paso; }, () => undefined); }
export function useDireccion(): string { return useSyncExternalStore(suscribir, () => { escuchar(); return actual; }, () => '/'); }
export function retenerSalida(guardia: Retencion | null) { retener = guardia; }
/** Navegación iniciada dentro de la página: un formulario con cambios puede pedir confirmación primero. */
export function salirHacia(url: string) {
  const continuar = () => { retener = null; navegar(url); };
  if (!retener?.(continuar)) continuar();
}
/** Vuelve a un paso: si es la entrada anterior del historial la usa, para no acumular idas y vueltas. */
export function volverAlPaso(nombre: string) {
  if (pasosVistos.get(posicion - 1) === nombre) window.history.back(); else registrarPaso(nombre);
}
/** Cierra un formulario ya enviado o invalidado: retrocede a su primera entrada y la reemplaza, para que «Atrás» no lo reabra. */
export function cerrarPasos(url: string) {
  escuchar();
  let primera = posicion;
  while (pasosVistos.has(primera - 1)) primera--;
  const salto = primera - posicion;
  pasosVistos.clear(); retener = null;
  if (!salto) { navegar(url, { reemplazar: true }); return; }
  cierre = { primera, url }; window.history.go(salto);
}
export const direccionActual = () => actual;
/** La vista se abrió desde otra de la misma página, no por una carga directa. */
export const llegoNavegando = () => navegada;
/** Descarta el estado de la página anterior (pruebas: cada una equivale a una carga nueva). */
export function reiniciarRutas() { retener = null; cierre = null; omitir = 0; navegada = false; pasosVistos.clear(); aceptar(); }
