/**
 * Cierre pendiente de «Salir rápido». Salir no puede esperar a la red: si el servidor no alcanzó a confirmar el cierre
 * (sin conexión, token aún sin cargar), queda una marca sin datos en este navegador y ninguna solicitud de la
 * plataforma se atiende antes de completarlo. Así, quien vuelva con «Atrás» o abra el sitio no encuentra la sesión.
 */
const CLAVE = 'ddn:salida';
/** `claveunica`: además hay que cerrar la sesión del proveedor, o bastaría un clic para volver a entrar con esa identidad. */
export type Alcance = 'sitio' | 'claveunica';
export interface Token { token: string; parameterName: string; headerName: string }

export function salidaPendiente(): Alcance | null {
  try { const valor = localStorage.getItem(CLAVE); return valor === 'claveunica' ? valor : valor ? 'sitio' : null; } catch { return null; }
}
export function anotarSalida(alcance: Alcance) { try { localStorage.setItem(CLAVE, alcance); } catch { /* Sin almacenamiento queda la solicitud inmediata y el vencimiento por inactividad. */ } }
export function salidaConfirmada() { try { localStorage.removeItem(CLAVE); } catch { /* No había marca. */ } }

/**
 * Invalida la sesión en el servidor. La respuesta redirige al cierre de ClaveÚnica y aquí no se sigue (`manual`);
 * `keepalive` permite terminar la solicitud aunque la página ya se haya ido.
 */
export async function invalidarSesion(csrf: Token): Promise<void> {
  const respuesta = await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'manual', keepalive: true, headers: { [csrf.headerName]: csrf.token } });
  if (!respuesta.ok && respuesta.type !== 'opaqueredirect') throw new Error('Cierre sin confirmar');
}
/** Mismo formulario que «Cerrar sesión»: termina la sesión del sitio y la de ClaveÚnica, y vuelve a la portada. */
function cerrarEnClaveUnica(csrf: Token) {
  const formulario = document.createElement('form'), campo = document.createElement('input');
  formulario.method = 'post'; formulario.action = '/auth/logout'; formulario.hidden = true;
  campo.type = 'hidden'; campo.name = csrf.parameterName; campo.value = csrf.token;
  formulario.append(campo); document.body.append(formulario); formulario.submit();
}
const leer = async <T>(ruta: string): Promise<T | null> => {
  const respuesta = await fetch(ruta, { credentials: 'same-origin', cache: 'no-store' });
  if (respuesta.status === 401) return null;
  if (!respuesta.ok) throw new Error('Cierre sin confirmar');
  return respuesta.json() as Promise<T>;
};
/** La página se va: nada de lo que esperaba debe continuar. */
const nunca = () => new Promise<never>(() => {});
async function concluir(): Promise<void> {
  const sesion = await leer<{ authenticated: boolean }>('/api/session'), csrf = sesion && await leer<Token>('/api/csrf');
  if (csrf && (sesion.authenticated || salidaPendiente() === 'claveunica')) {
    // Queda la marca simple: al volver se comprueba que la sesión del sitio terminó de verdad.
    anotarSalida('sitio'); cerrarEnClaveUnica(csrf); return nunca();
  }
  if (csrf) await invalidarSesion(csrf);
  salidaConfirmada();
  // Con acceso temporal, cerrar la sesión también retira ese permiso: recargar muestra su pantalla.
  if (!csrf || !await leer('/api/session')) { window.location.reload(); return nunca(); }
}
let enCurso: Promise<void> | null = null;
/** Una sola vez aunque varias solicitudes lo esperen; si falla, la próxima solicitud lo vuelve a intentar. */
export function concluirSalida(): Promise<void> {
  return enCurso ??= concluir().finally(() => { enCurso = null; });
}
