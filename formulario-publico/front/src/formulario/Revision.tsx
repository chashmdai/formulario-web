import { useEffect, useRef } from 'react';
import { Aviso } from '../ui/Aviso';
import { Icono } from '../ui/Icono';
import type { SummarySection } from './reviewModel';

interface Props {
  secciones: SummarySection[]; /** Etapas donde se corrige una sección, con el nombre de lo que se cambia si son varias. */
  correcciones: (seccion: SummarySection) => [string, string?][]; onCambiar: (etapa: string) => void;
  ocupado: boolean; retenido: boolean; error: string; onVolver: () => void; onEnviar: () => void; onComprobar: () => void;
}
/** Resumen previo al envío, con las mismas secciones que después reproduce el comprobante PDF. */
export function Revision({ secciones, correcciones, onCambiar, ocupado, retenido, error, onVolver, onEnviar, onComprobar }: Props) {
  const aviso = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) aviso.current?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' }); }, [error]);
  return <div className="revision" id="revision">
    {secciones.map((seccion, indice) => <section className="revision-seccion" key={seccion.title + indice} aria-label={seccion.title}>
      <div className="revision-titulo"><h3>{seccion.title}</h3>{!retenido && <span className="revision-cambios">{correcciones(seccion).map(([etapa, que]) => <button key={etapa} type="button" className="boton boton-texto" disabled={ocupado} onClick={() => onCambiar(etapa)}>Cambiar{' '}{que ?? <span className="solo-lectores">{seccion.title.toLocaleLowerCase('es')}</span>}</button>)}</span>}</div>
      {seccion.description && <p className="ayuda">{seccion.description}</p>}
      {seccion.rows.length || !seccion.empty ? <dl>{seccion.rows.map(fila => <div className={fila.long ? 'larga' : undefined} key={fila.key}><dt className={fila.label === seccion.title ? 'solo-lectores' : undefined}>{fila.label}</dt><dd>{fila.value}</dd></div>)}</dl> : <p className="ayuda">{seccion.empty}</p>}
      {seccion.note && <p className="ayuda">{seccion.note}</p>}
    </section>)}
    <div className="revision-envio">
      <p>Al enviar, tu comunicación se conserva para su gestión por la Defensoría.</p>
      <div ref={aviso}>{error && <Aviso tono="error"><p>{error}</p></Aviso>}</div>
      <button type="button" className="boton boton-principal" aria-busy={ocupado || undefined} disabled={ocupado} onClick={onEnviar}>{ocupado && <span className="girando" aria-hidden="true" />}{ocupado ? 'Enviando…' : retenido ? 'Reintentar el mismo envío' : 'Enviar comunicación'}</button>
      {retenido && error && <button type="button" className="boton boton-secundario" disabled={ocupado} onClick={onComprobar}>Comprobar recepción</button>}
      {!retenido && <button type="button" className="boton boton-texto" disabled={ocupado} onClick={onVolver}><Icono nombre="volver" />Volver al formulario</button>}
    </div>
  </div>;
}
