import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { Icono } from './Icono';
import { useDialogFocus } from './useDialogFocus';
import './dialogo.css';

/** Diálogo modal nativo: foco contenido, Escape y retorno del foco a cargo del navegador. */
export function Dialogo({ titulo, cerrar, onCerrar, children, acciones, ancho = false }: { titulo: string; cerrar: string; onCerrar: () => void; children: ReactNode; acciones?: ReactNode; ancho?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null); useDialogFocus(ref);
  useEffect(() => { const dialogo = ref.current; dialogo?.showModal(); return () => dialogo?.close(); }, []);
  return <dialog ref={ref} className={`dialogo${ancho ? ' dialogo-ancho' : ''}`} aria-labelledby="dialogo-titulo" onCancel={evento => { evento.preventDefault(); onCerrar(); }}>
    <div className="dialogo-cabeza"><h2 id="dialogo-titulo">{titulo}</h2><button type="button" className="dialogo-cerrar" aria-label={cerrar} onClick={onCerrar}><Icono nombre="cerrar" /></button></div>
    <div className="dialogo-cuerpo">{children}</div>
    {acciones && <div className="dialogo-acciones">{acciones}</div>}
  </dialog>;
}
