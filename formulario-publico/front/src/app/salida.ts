import { conClaveUnica, csrfEnMemoria, forgetCsrf, getCsrf } from '../api';
import { anotarSalida, invalidarSesion, salidaConfirmada } from './cierre';

/** Sitio neutro y habitual al que lleva «Salir rápido» (también en `public/assets/arranque.js`). */
export const SITIO_NEUTRO = 'https://www.google.com/';
let permitida = false;
/** Una salida ya decidida no vuelve a preguntar por cambios sin enviar. */
export const salidaPermitida = () => permitida;
export function permitirSalida(valor = true) { permitida = valor; }

/**
 * Cierra la sesión del sitio: el borrador y el comprobante dejan de abrirse desde este dispositivo. El cierre oficial
 * de ClaveÚnica sigue siendo «Cerrar sesión». Si no se confirma, se completa antes de la próxima solicitud.
 */
export async function terminarSesion(): Promise<void> {
  try { await invalidarSesion(await getCsrf()); } catch { anotarSalida('sitio'); }
  forgetCsrf();
}

let desmontar: (() => void) | null = null;
/** La aplicación registra cómo retirarse: al hacerlo se interrumpen las cargas y se descarta lo escrito. */
export function alSalir(retirar: (() => void) | null) { desmontar = retirar; }

/**
 * Para quien necesita dejar de mostrar la página ya. Nada aquí espera a la red:
 * 1. la página queda en blanco y vacía, así que ni una conexión lenta ni la memoria de «Atrás» conservan lo escrito;
 * 2. se pide cerrar la sesión y se deja la marca que lo completa si no hubo respuesta;
 * 3. el sitio neutro reemplaza esta entrada del historial.
 */
export function salirRapido(ubicacion: Pick<Location, 'replace'> = window.location) {
  document.documentElement.classList.add('saliendo'); document.title = 'Nueva pestaña';
  permitirSalida();
  const csrf = csrfEnMemoria(), cu = conClaveUnica();
  anotarSalida(cu ? 'claveunica' : 'sitio');
  if (csrf) void invalidarSesion(csrf).then(() => { if (!cu) salidaConfirmada(); }, () => { /* Queda la marca. */ });
  try { desmontar?.(); } finally {
    document.body.replaceChildren();
    const irse = () => ubicacion.replace(SITIO_NEUTRO);
    // «Atrás» mientras el sitio neutro aún carga cancelaría la salida; y si el navegador repone esta página, está vacía.
    window.addEventListener('popstate', irse);
    window.addEventListener('pageshow', evento => { if (evento.persisted) ubicacion.replace('/'); });
    irse();
  }
}
