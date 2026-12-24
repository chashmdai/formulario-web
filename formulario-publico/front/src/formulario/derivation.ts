import { ApiError } from '../api';
import { cerrarPasos, rutaAdulto } from '../app/rutas';

/** Autorización y aviso de privacidad del formulario adulto: el recorrido adulto se crea solo al aceptar. */
export const ADULT_PRIVACY_ROUTE = rutaAdulto('manual');

/**
 * Señal del servidor, sin datos personales: la fuente registral acredita mayoría de edad y el recorrido NNA quedó
 * invalidado. El navegador no calcula edades ni decide la derivación; solo reacciona a esta respuesta.
 */
export const isAdultDerivation = (error: unknown): boolean => error instanceof ApiError && error.status === 410;

/** Reemplaza las entradas del recorrido invalidado para que «Atrás» no regrese a él. No traslada datos. */
export function redirectToAdult() { cerrarPasos(ADULT_PRIVACY_ROUTE); }
