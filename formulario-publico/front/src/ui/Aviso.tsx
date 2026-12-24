import type { ReactNode } from 'react';
import { Icono } from './Icono';
import type { NombreIcono } from './Icono';

type Tono = 'informa' | 'urgente' | 'error';
const ICONOS: Record<Tono, NombreIcono> = { informa: 'info', urgente: 'alerta', error: 'alerta' };
/** Mensaje destacado. Un error se anuncia de inmediato; lo demás, sin interrumpir. */
export function Aviso({ tono = 'informa', icono = ICONOS[tono], anunciar, children, ...resto }: { tono?: Tono; icono?: NombreIcono; anunciar?: boolean; children: ReactNode; id?: string; hidden?: boolean }) {
  return <div className={`aviso${tono === 'informa' ? '' : ` aviso-${tono}`}`} role={tono === 'error' ? 'alert' : anunciar ? 'status' : undefined} {...resto}><Icono nombre={icono} /><div>{children}</div></div>;
}
