import { formatRunNumber } from './run';

/**
 * Cómo se muestran los datos ya capturados (revisión y comprobante PDF). Solo presentación: el contrato de recepción
 * sigue recibiendo la forma canónica. Un valor que no calza se muestra tal cual; nunca se oculta ni se corrige.
 */
export const SEXO_REGISTRAL: Readonly<Record<string, string>> = { F: 'Femenino', M: 'Masculino', I: 'Indeterminado', U: 'No hay información' };
/** `2027-01-15` → `15-01-2027`. Sin pasar por `Date`: una fecha sin hora no debe moverse de día según la zona. */
export const fechaChilena = (valor: string) => valor.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3-$2-$1');
/** `+56912345678` → `+56 9 1234 5678`. */
export const celularLegible = (valor: string) => valor.replace(/^\+569(\d{4})(\d{4})$/, '+56 9 $1 $2');
/** `12345678-5` → `12.345.678-5`. */
export const runLegible = (valor: string) => valor.replace(/^(\d{1,8})-([\dkK])$/, (_, numero: string, dv: string) => `${formatRunNumber(numero)}-${dv.toUpperCase()}`);
