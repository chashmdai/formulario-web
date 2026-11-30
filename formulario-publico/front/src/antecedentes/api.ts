import { ApiError, csrfFetch, json } from '../api';

/** Estados de la página de antecedentes complementarios (contrato antecedentes-complementarios-v1.0, 3). */
export type EstadoAntecedentes = 'SIN_ENLACE' | 'REQUIERE_CLAVEUNICA' | 'NO_DISPONIBLE' | 'LISTA' | 'ENTREGADA';
export interface ComprobanteAntecedente { id: string; estado: 'PENDIENTE_REGISTRO_SIGER' | 'REGISTRADA_SIGER'; recibidaEn: string; adjuntos: number | null; conTexto: boolean | null }
export interface VistaAntecedentes {
  estado: EstadoAntecedentes;
  textoSolicitado: string | null;
  folioSiger: string | null;
  venceEn: string | null;
  recorrido: string | null;
  avisoVersion: string | null;
  comprobante: ComprobanteAntecedente | null;
}

/** El token viaja solo en el cuerpo del canje, nunca en una URL. El servidor responde siempre 204. */
export async function canjear(token: string): Promise<void> {
  const response = await csrfFetch('/api/antecedentes/canje', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
  if (!response.ok) throw new ApiError(response.status);
}
export const consultarEstado = () => json<VistaAntecedentes>('/api/antecedentes/estado');
export async function aportar(texto: string | null, avisoVersion: string): Promise<VistaAntecedentes> {
  const response = await csrfFetch('/api/antecedentes/aporte', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto, avisoVersion }) });
  if (!response.ok) throw new ApiError(response.status);
  return response.json() as Promise<VistaAntecedentes>;
}
