import { useEffect, useState } from 'react';
import { mediaUrl, mediaView } from '../formulario/mediaApi';
import type { MediaView } from '../formulario/mediaApi';
import type { Attachment } from '../formulario/submission';
import { Dialogo } from './Dialogo';

function Representacion({ view, url, nombre, onFallo }: { view: MediaView; url: string; nombre: string; onFallo: () => void }) {
  if (view.representacion === 'IMAGEN_DERIVADA') return <figure className="vista-previa"><img src={url} alt={'Vista previa de ' + nombre} onError={onFallo} /><figcaption className="ayuda">{view.original.tipo === 'application/pdf' ? 'Primera página del documento.' : 'Representación de la imagen.'} El archivo original se conserva completo.</figcaption></figure>;
  if (view.representacion === 'AUDIO') return <div className="vista-previa"><audio controls preload="metadata" src={url} onError={onFallo} aria-label={'Escuchar ' + nombre} /></div>;
  if (view.representacion === 'VIDEO') return <div className="vista-previa"><video controls preload="metadata" src={url} onError={onFallo} aria-label={'Reproducir ' + nombre} /></div>;
  return <p>Este formato no tiene una vista previa disponible. Puedes descargar el original para revisarlo en tu dispositivo.</p>;
}
export function MediaPreview({ journey, file, onClose }: { journey: string; file: Attachment; onClose: () => void }) {
  const [view, setView] = useState<MediaView | null>(null), [fallo, setFallo] = useState(false);
  useEffect(() => {
    let vigente = true;
    void mediaView(journey, file.id).then(v => { if (vigente) setView(v); }).catch(() => { if (vigente) setFallo(true); });
    return () => { vigente = false; };
  }, [journey, file.id]);
  return <Dialogo ancho titulo={file.nombre} cerrar="Cerrar previsualización" onCerrar={onClose} acciones={<><a className="boton boton-secundario" href={mediaUrl(journey, file.id)} download>Descargar original</a><button type="button" className="boton boton-principal" onClick={onClose}>Volver al formulario</button></>}>
    {!view && !fallo && <p className="estado" role="status"><span className="girando" aria-hidden="true" />Estamos abriendo tu archivo…</p>}
    {fallo && <p role="alert" className="error">La vista previa no está disponible. Puedes descargar el archivo para revisarlo en tu dispositivo.</p>}
    {view && !fallo && <Representacion view={view} url={mediaUrl(journey, file.id, true)} nombre={file.nombre} onFallo={() => setFallo(true)} />}
  </Dialogo>;
}
