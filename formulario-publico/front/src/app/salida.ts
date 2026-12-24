import { csrfEnMemoria, forgetCsrf, getCsrf } from '../api';
import type { Csrf } from '../api';

/** Sitio neutro y habitual al que lleva «Salir rápido». */
export const SITIO_NEUTRO = 'https://www.google.com/';
let permitida = false;
/** Una salida ya decidida no vuelve a preguntar por cambios sin enviar. */
export const salidaPermitida = () => permitida;
export function permitirSalida(valor = true) { permitida = valor; }

/**
 * Invalida la sesión en el servidor: el borrador y el comprobante dejan de abrirse desde este dispositivo.
 * La respuesta redirige al cierre de ClaveÚnica; aquí no se sigue (`manual`) y `keepalive` permite terminar la
 * solicitud aunque la página ya se haya ido. El cierre oficial de ClaveÚnica sigue siendo «Cerrar sesión».
 */
const invalidar = (csrf: Csrf) => fetch('/auth/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'manual', keepalive: true, headers: { [csrf.headerName]: csrf.token } });
export async function terminarSesion(): Promise<void> {
  try { await invalidar(await getCsrf()); } catch { /* Sin conexión, la sesión vence sola por inactividad. */ }
  forgetCsrf();
}
/** Para quien necesita dejar de mostrar la página ya: la oculta, cierra la sesión y reemplaza esta entrada del historial. */
export function salirRapido(ubicacion: Pick<Location, 'replace'> = window.location) {
  document.documentElement.classList.add('saliendo');
  document.title = 'Nueva pestaña';
  permitirSalida();
  const csrf = csrfEnMemoria();
  if (csrf) void invalidar(csrf).catch(() => {});
  ubicacion.replace(SITIO_NEUTRO);
}
