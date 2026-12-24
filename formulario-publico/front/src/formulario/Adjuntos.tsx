import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { MediaAttachments } from '../ui/MediaAttachments';
import { fileSize } from '../ui/archivos';
import { MensajeError, Opcional } from '../ui/Campo';
import { Icono } from '../ui/Icono';
import type { Attachment, AttachmentPort } from './submission';

const EXTENSIONES = '.pdf,.png,.jpg,.jpeg,.webp,.txt', MB = 1024 * 1024;
function rechazo(files: File[]): string {
  if (files.length > 5) return 'Puedes adjuntar hasta 5 archivos.';
  if (files.some(f => !f.size || f.size > 10 * MB)) return 'Cada archivo debe tener contenido y admite hasta 10 MB.';
  if (files.reduce((suma, f) => suma + f.size, 0) > 25 * MB) return 'Los archivos admiten hasta 25 MB en total.';
  if (files.some(f => !/\.(pdf|png|jpe?g|webp|txt)$/i.test(f.name))) return 'Selecciona PDF, imágenes PNG, JPG o WebP, o TXT.';
  return '';
}
export interface PropsAdjuntos {
  id: string; multimedia: boolean; recorrido: string; port: AttachmentPort; archivos: Attachment[]; error: string; disabled: boolean;
  onArchivos: (archivos: Attachment[]) => void; onError: (mensaje: string) => void; onOcupado: (ocupado: boolean) => void;
}
/** Canal multimedia por bloques cuando el servidor lo ofrece; si no, la carga clásica en una sola solicitud. */
export function Adjuntos({ id, multimedia, recorrido, port, archivos, error, disabled, onArchivos, onError, onOcupado }: PropsAdjuntos) {
  const [cargando, setCargando] = useState(false);
  if (multimedia) return <div className="campo" id={id} tabIndex={-1}><MediaAttachments id={`${id}-multimedia`} control={{ journey: recorrido, files: archivos, disabled, onChange: onArchivos, onBusy: onOcupado }} /><MensajeError id={`${id}-error`}>{error}</MensajeError></div>;
  async function operar(accion: () => Promise<Attachment[]>, fallo: string) {
    setCargando(true); onOcupado(true);
    try { onArchivos(await accion()); onError(''); } catch { onError(fallo); } finally { setCargando(false); onOcupado(false); }
  }
  function elegir(evento: ChangeEvent<HTMLInputElement>) {
    const elegidos = Array.from(evento.target.files || []), problema = rechazo(elegidos);
    evento.target.value = '';
    if (problema) { onError(problema); return; }
    void operar(() => port.replace(elegidos), 'No pudimos recibir estos archivos. Revisa su formato o vuelve a intentarlo.');
  }
  return <div className="campo">
    <label className="etiqueta" htmlFor={id}>Fotos o documentos<Opcional /></label>
    <p className="ayuda" id={`${id}-ayuda`}>PDF, PNG, JPG, WebP o TXT. Hasta 5 archivos de 10 MB, 25 MB en total.</p>
    <div className="zona-archivos">
      <input className="zona-entrada" id={id} name={id} type="file" multiple accept={EXTENSIONES} disabled={disabled || cargando} aria-describedby={`${id}-ayuda ${id}-error`} aria-invalid={!!error} onChange={elegir} />
      <span className="boton boton-secundario boton-chico" aria-hidden="true"><Icono nombre="adjuntar" />Elegir archivos</span>
    </div>
    <p className="estado" role="status" hidden={!cargando}>{cargando && <><span className="girando" aria-hidden="true" />Estamos recibiendo tus archivos…</>}</p>
    <MensajeError id={`${id}-error`}>{error}</MensajeError>
    {error && archivos.length > 0 && <p className="ayuda">Los archivos recibidos anteriormente se conservan.</p>}
    {archivos.length > 0 && <ul className="archivos" aria-label="Archivos recibidos">{archivos.map(archivo => <li key={archivo.id}><Icono nombre="hoja" /><div><strong>{archivo.nombre}</strong><small>{fileSize(archivo.tamanio)}</small></div><Icono nombre="bien" className="archivo-listo" /></li>)}</ul>}
    {(archivos.length > 0 || error) && <div><button type="button" className="boton boton-texto" disabled={disabled || cargando} onClick={() => void operar(async () => { await port.clear(); return []; }, 'No pudimos quitar los archivos. Inténtalo nuevamente.')}>Quitar archivos seleccionados</button></div>}
  </div>;
}
