import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, getCsrf, getSession } from '../api';
import type { Session } from '../api';
import { Cabecera } from '../app/Cabecera';
import { Pie } from '../app/Pie';
import { cerrarPasos, direccionActual, llegoNavegando } from '../app/rutas';
import { useSalidaProtegida, useSesionViva } from '../app/useSalidaProtegida';
import { downloadEvidence } from '../comprobante/evidence';
import { Abriendo } from '../ui/Abriendo';
import { Aviso } from '../ui/Aviso';
import { ReceiptPanel } from '../ui/ReceiptPanel';
import type { Journey } from './api';
import { isAdultDerivation, redirectToAdult } from './derivation';
import { NnaFlow } from './NnaFlow';
import { attachmentPort, enterNna, getJourneySubmission, getReceptionCapabilities, listAttachments } from './submission';
import type { Attachment } from './submission';
import { useEnvio } from './useEnvio';

interface Apertura { journey: Journey; session: Session; disponible: boolean; multimedia: boolean; archivos: Attachment[] }
const SIN_ARCHIVOS: Attachment[] = [];

/**
 * Página para niños, niñas y adolescentes. El recorrido se abre en segundo plano: al llegar desde la portada se puede
 * escribir de inmediato; una carga directa espera, porque podría corresponder a una comunicación ya recibida.
 */
export default function NnaPage() {
  const [apertura, setApertura] = useState<Apertura | null>(null), [fallo, setFallo] = useState(''), [intento, setIntento] = useState(0), [escrito, setEscrito] = useState(false), [derivando, setDerivando] = useState(false);
  const [adelantar] = useState(llegoNavegando), derivado = useRef(false);
  /** Edad registral adulta: directo al aviso de privacidad adulto, sin advertencias ni datos del recorrido NNA. */
  const derivar = useCallback(() => { if (derivado.current) return; derivado.current = true; setEscrito(false); setDerivando(true); redirectToAdult(); }, []);
  const envio = useEnvio(apertura?.journey.id ?? null, apertura?.disponible ?? false, { onDerivado: error => { if (!isAdultDerivation(error)) return false; derivar(); return true; } });
  const { comprobante, restaurar } = envio, puerto = useMemo(() => apertura ? attachmentPort(apertura.journey.id) : null, [apertura]);
  // En `change`, no en `input`: un render entre ambos eventos desharía la selección de un desplegable.
  const marcarEscrito = () => setEscrito(true);
  const salida = useSalidaProtegida(escrito && !comprobante && !derivando);
  useSesionViva(!comprobante);
  useEffect(() => {
    let vigente = true;
    document.title = 'Para niños, niñas y adolescentes | Defensoría de la Niñez';
    void getCsrf().catch(() => { /* Se vuelve a pedir en la primera operación. */ });
    void Promise.all([enterNna(), getSession(), getReceptionCapabilities()]).then(async ([journey, session, capacidades]) => {
      const recibido = journey.estado === 'RECIBIDO' ? await getJourneySubmission(journey.id) : null;
      const archivos = recibido ? SIN_ARCHIVOS : await listAttachments(journey.id);
      if (!vigente) return;
      if (recibido) restaurar(recibido);
      setApertura({ journey, session, archivos, disponible: capacidades.nna, multimedia: capacidades.multimedia === true }); setFallo('');
    }).catch(error => {
      if (isAdultDerivation(error)) { derivar(); return; }
      if (vigente) setFallo(error instanceof ApiError && error.status === 429 ? 'Se iniciaron muchos formularios desde esta conexión en la última hora. Espera unos minutos e inténtalo nuevamente.' : 'No pudimos abrir tu formulario. Inténtalo nuevamente.');
    });
    return () => { vigente = false; };
  }, [intento, derivar, restaurar]);
  // Enviada la comunicación, sus etapas salen del historial: «Atrás» vuelve a la portada, no a un formulario cerrado.
  const recibida = !!comprobante;
  useEffect(() => { if (recibida) cerrarPasos(direccionActual()); }, [recibida]);

  const visible = !derivando && !comprobante && (adelantar || !!apertura || escrito);
  const problema = fallo && <Aviso tono="error"><p>{fallo}</p>{escrito && <p>Lo que escribiste sigue en esta página.</p>}<div className="aviso-acciones"><button type="button" className="boton boton-secundario boton-chico" onClick={() => { setFallo(''); setIntento(n => n + 1); }}>Reintentar</button></div></Aviso>;
  return <>
    <a className="saltar" href="#contenido">Saltar al formulario</a>
    <Cabecera />
    {visible ? <div onChange={marcarEscrito} onDrop={marcarEscrito}>
      <NnaFlow journey={apertura?.journey ?? null} session={apertura?.session ?? null} multimedia={apertura?.multimedia ?? false} port={puerto} archivosIniciales={apertura?.archivos ?? SIN_ARCHIVOS} envio={envio} onDerived={derivar}
        previo={problema || (apertura && !apertura.disponible ? <Aviso anunciar><p>La recepción está temporalmente cerrada. Puedes revisar el formulario, pero no enviarlo.</p></Aviso> : undefined)} />
    </div> : <main id="contenido" className="ancho" tabIndex={-1}>
      {comprobante ? <ReceiptPanel receipt={comprobante} busy={envio.ocupado} error={envio.error} onDownload={downloadEvidence} onCheck={envio.comprobar} /> : problema || <Abriendo>Estamos abriendo tu formulario…</Abriendo>}
    </main>}
    {salida}
    <Pie />
  </>;
}
