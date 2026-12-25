import type { ReactNode } from 'react';
import { Icono } from './Icono';
import type { NombreIcono } from './Icono';

/** Texto junto a lo que se puede omitir. Lo obligatorio no se marca: es la mayoría y así se anuncia una sola vez. */
export const Opcional = ({ children = 'opcional' }: { children?: ReactNode }) => <span className="opcional"> ({children})</span>;
/** `alerta` interrumpe al lector de pantalla: solo para avisos sobre lo que la persona acaba de escribir. */
export function MensajeError({ id, alerta, children }: { id: string; alerta?: boolean; children?: ReactNode }) {
  return <p className="error" id={id} hidden={!children} {...(alerta ? { role: 'alert' } : { 'aria-live': 'polite' })}>{children && <Icono nombre="alerta" />}<span>{children}</span></p>;
}
export interface Accesibles { id: string; required: boolean; 'aria-invalid': boolean; 'aria-describedby'?: string }
interface PropsCampo {
  id: string; etiqueta: ReactNode; opcional?: boolean | string; ayuda?: ReactNode; error?: string | null; obligatorio?: boolean; className?: string; nota?: ReactNode;
  children: (accesibles: Accesibles) => ReactNode;
}
/** Etiqueta, ayuda (antes del control, donde se necesita) y error, enlazados entre sí. */
export function Campo({ id, etiqueta, opcional, ayuda, error, obligatorio = false, className = '', nota, children }: PropsCampo) {
  const descripcion = [ayuda ? `${id}-ayuda` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ');
  return <div className={`campo ${className}`.trim()} data-error={error ? true : undefined}>
    <label className="etiqueta" htmlFor={id}>{etiqueta}{opcional && <Opcional>{opcional === true ? undefined : opcional}</Opcional>}</label>
    {ayuda && <p className="ayuda" id={`${id}-ayuda`}>{ayuda}</p>}
    {children({ id, required: obligatorio, 'aria-invalid': !!error, 'aria-describedby': descripcion || undefined })}
    <MensajeError id={`${id}-error`}>{error}</MensajeError>
    {nota && <p className="ayuda nota" role="status">{nota}</p>}
  </div>;
}
export interface Alternativa { valor: string; titulo: ReactNode; detalle?: ReactNode; icono?: NombreIcono }
interface PropsOpciones {
  id: string; nombre?: string; leyenda: ReactNode; opcional?: boolean; ayuda?: ReactNode; error?: string | null; obligatorio?: boolean; disabled?: boolean;
  valor: string; alternativas: readonly Alternativa[]; onElegir: (valor: string) => void; enLinea?: boolean; grande?: boolean;
}
/** Pregunta de selección única con todas sus alternativas a la vista. */
export function Opciones({ id, nombre = id, leyenda, opcional, ayuda, error, obligatorio, disabled, valor, alternativas, onElegir, enLinea, grande }: PropsOpciones) {
  const descripcion = [ayuda ? `${id}-ayuda` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ');
  // Respuestas de una palabra («Sí», «No»): en el teléfono caben lado a lado.
  const breve = enLinea && alternativas.every(({ titulo }) => typeof titulo === 'string' && titulo.length < 5);
  return <fieldset className={`opciones${enLinea ? ' opciones-en-linea' : ''}${grande ? ' opciones-grandes' : ''}`} id={id} tabIndex={-1} disabled={disabled} aria-describedby={descripcion || undefined} data-error={error ? true : undefined} data-breve={breve || undefined}>
    <legend>{leyenda}{opcional && <Opcional />}</legend>
    {ayuda && <p className="ayuda" id={`${id}-ayuda`}>{ayuda}</p>}
    <div className="opciones-lista">{alternativas.map(({ valor: v, titulo, detalle, icono }) => <label className="opcion" key={v}>
      <input type="radio" name={nombre} id={`${id}-${v}`} value={v} checked={valor === v} required={obligatorio} aria-invalid={!!error} onChange={() => onElegir(v)} />
      <span><strong>{titulo}</strong>{detalle && <small>{detalle}</small>}</span>{icono && <Icono nombre={icono} />}
    </label>)}</div>
    <MensajeError id={`${id}-error`}>{error}</MensajeError>
  </fieldset>;
}
export function Casilla({ id, children, marcada, disabled, error, onCambio }: { id: string; children: ReactNode; marcada: boolean; disabled?: boolean; error?: string | null; onCambio: (marcada: boolean) => void }) {
  return <div className="casilla"><label className="opcion" data-error={error ? true : undefined}>
    <input type="checkbox" id={id} checked={marcada} disabled={disabled} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} onChange={evento => onCambio(evento.target.checked)} />
    <span>{children}</span>
  </label><MensajeError id={`${id}-error`}>{error}</MensajeError></div>;
}
