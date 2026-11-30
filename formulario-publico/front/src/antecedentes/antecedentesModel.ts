/** Reglas puras de la página de antecedentes complementarios (sin red ni almacenamiento). */
export const MAX_TEXTO = 4000;
const TOKEN = /^#([A-Za-z0-9_-]{43})$/;

/** Token del fragmento del enlace del correo; cualquier otro fragmento se ignora. */
export function leerToken(hash: string): string | null {
  const match = TOKEN.exec(hash);
  return match ? match[1] : null;
}
/** Largo en puntos de código, como lo cuenta el servidor. */
export function contarCaracteres(texto: string): number {
  return Array.from(texto).length;
}
/** Texto que se envía: sin espacios al inicio ni al final; vacío equivale a no enviar texto. */
export function textoParaEnviar(texto: string): string | null {
  const limpio = texto.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
  return limpio ? limpio : null;
}
/** Mensaje de validación para la persona, o vacío si se puede enviar. */
export function problemaDelAporte(texto: string, archivos: number): string {
  const limpio = textoParaEnviar(texto);
  if (!limpio && archivos === 0) return 'Escribe los antecedentes o adjunta al menos un archivo.';
  if (limpio && contarCaracteres(limpio) > MAX_TEXTO) return `El texto admite hasta ${MAX_TEXTO.toLocaleString('es-CL')} caracteres.`;
  if (limpio && /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/.test(limpio)) return 'El texto contiene caracteres que no podemos recibir.';
  return '';
}
const FECHA = new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' });
const FECHA_HORA = new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
/** Fecha en hora de Chile, como en el correo de invitación. */
export function fechaChile(instante: string): string { return FECHA.format(new Date(instante)); }
export function fechaHoraChile(instante: string): string { return FECHA_HORA.format(new Date(instante)); }
