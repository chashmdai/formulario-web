const CLAVE = 'ddn:ingreso-cu';
/** Marca (sin datos) de que se espera el retorno desde ClaveÚnica: a la vuelta se abre el formulario sin mostrar la portada. */
export function recordarIngreso() { try { sessionStorage.setItem(CLAVE, '1'); } catch { /* A la vuelta se resuelve igual con la sesión. */ } }
export function esperaIngreso(): boolean { try { return sessionStorage.getItem(CLAVE) === '1'; } catch { return false; } }
export function olvidarIngreso() { try { sessionStorage.removeItem(CLAVE); } catch { /* Sin almacenamiento no hay marca. */ } }
