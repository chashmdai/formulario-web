import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { RUTA_INICIO, navegar } from '../app/rutas';
import { terminarSesion } from '../app/salida';
import { downloadReceiptPdf } from '../comprobante/download';
import { custodyFilename, registrationStatus, registryFilename } from '../comprobante/evidence';
import type { SubmissionState } from '../formulario/submission';
import { Aviso } from './Aviso';
import { Icono } from './Icono';
import { Ronda } from './Ronda';
import '../estilos/formulario.css';
import './recibo.css';

const CHECK_INTERVAL_MS = 4000, DEMORA_MS = 60000;
interface Props {
  receipt: SubmissionState; busy: boolean; error?: string; onDownload: (value: unknown, name: string) => void; onCheck: () => void | Promise<void>;
  onPdf?: (receipt: SubmissionState, current: () => SubmissionState) => Promise<unknown>;
  /** Cierre propio del recorrido (ClaveÚnica); por defecto se termina la sesión del sitio y se vuelve a la portada. */
  cierre?: ReactNode;
}
/** Confirmación de la recepción. El folio, el PDF y el JSON institucional solo existen con un ACK de SIGER validado contra esta referencia. */
export function ReceiptPanel({ receipt, busy, error, onDownload, onCheck, onPdf = downloadReceiptPdf, cierre }: Props) {
  const titulo = useRef<HTMLHeadingElement>(null), latest = useRef(receipt);
  const [copia, setCopia] = useState<'idle' | 'done' | 'failed'>('idle'), [demorada, setDemorada] = useState<string | null>(null), [pdf, setPdf] = useState<'idle' | 'busy' | 'failed'>('idle');
  const status = registrationStatus(receipt), registrada = status.kind === 'CONFIRMADO', incoherente = status.kind === 'INCOHERENTE', folio = registrada ? status.registration.folio : null;
  // Estado vigente para revalidar una descarga en curso si llegan nuevas props.
  useEffect(() => { latest.current = receipt; }, [receipt]);
  useEffect(() => { window.scrollTo?.({ top: 0, behavior: 'instant' }); titulo.current?.focus({ preventScroll: true }); }, []);
  const consultar = () => { void Promise.resolve(onCheck()).catch(() => {}); };
  const ocupado = useRef(busy); ocupado.current = busy;
  // Ciclo propio, no atado a los cambios de `busy`: una consulta que falla al instante (sin red) no debe detenerlo.
  useEffect(() => {
    if (registrada) return;
    let timer = 0, vigente = true;
    const programar = () => { if (vigente) timer = window.setTimeout(ciclo, CHECK_INTERVAL_MS); };
    const ciclo = () => { if (ocupado.current) programar(); else void Promise.resolve(onCheck()).catch(() => {}).then(programar); };
    programar();
    return () => { vigente = false; window.clearTimeout(timer); };
  }, [receipt.id, registrada, onCheck]);
  useEffect(() => {
    if (registrada) return;
    const timer = window.setTimeout(() => setDemorada(receipt.id), DEMORA_MS);
    return () => window.clearTimeout(timer);
  }, [receipt.id, registrada]);
  async function copiar() {
    try { if (!navigator.clipboard) throw new Error(); await navigator.clipboard.writeText(folio ?? receipt.id); setCopia('done'); } catch { setCopia('failed'); }
  }
  async function descargar() {
    if (pdf === 'busy' || registrationStatus(receipt).kind !== 'CONFIRMADO') return;
    setPdf('busy');
    try { await onPdf(receipt, () => latest.current); setPdf('idle'); } catch { setPdf('failed'); }
  }
  return <section className="recibo" id="communication-receipt" aria-labelledby="receipt-title">
    <Ronda className="recibo-ronda" total={6} listas={registrada ? 6 : 5} />
    <div className="recibo-cuerpo">
      <h1 id="receipt-title" tabIndex={-1} ref={titulo}>{registrada ? 'Comunicación registrada' : 'Recibimos tu comunicación'}</h1>
      <div aria-live="polite">
        <p className="recibo-bajada">{registrada ? 'Tu comunicación cuenta con un registro institucional. Guarda tu comprobante.' : incoherente ? 'Tu comunicación quedó guardada. No pudimos validar su registro institucional, por lo que aún no podemos mostrar un folio ni emitir el comprobante.' : 'Gracias por contarnos. Lo que enviaste quedó guardado y no necesitas volver a enviarlo.'}</p>
        <div className="trazo recibo-numero">
          <p>{folio ? 'Tu folio' : 'Tu referencia de recepción'}</p>
          <strong className={folio ? undefined : 'recibo-referencia'}>{folio ?? receipt.id}</strong>
          <button type="button" className="boton" onClick={() => { void copiar(); }}>{copia === 'done' ? <><Icono nombre="bien" />{folio ? 'Folio copiado' : 'Referencia copiada'}</> : folio ? 'Copiar folio' : 'Copiar referencia'}</button>
        </div>
        {copia === 'failed' && <p className="ayuda">Puedes seleccionar el texto y copiarlo manualmente.</p>}
        <ol className="recibo-estado" aria-label="Estado de tu comunicación">
          <li data-lista="true"><Icono nombre="bien" /><div><strong>Comunicación recibida</strong><p>Tu información quedó guardada en la Defensoría.</p></div></li>
          <li data-lista={registrada}>{registrada ? <Icono nombre="bien" /> : <span className="girando" aria-hidden="true" />}<div><strong>{registrada ? 'Registro institucional confirmado' : incoherente ? 'Registro institucional en verificación' : 'Registro institucional pendiente'}</strong>
            <p>{registrada ? 'El comprobante institucional está disponible.' : demorada === receipt.id ? 'El registro está tardando más de lo habitual. Tu comunicación sigue recibida; guarda tu referencia de recepción.' : 'Estamos esperando tu folio institucional. Esta pantalla se actualizará automáticamente.'}</p></div></li>
        </ol>
      </div>
      {error && <Aviso tono="error"><p>{error}</p></Aviso>}
      {registrada ? <div className="recibo-guardar"><h2>Guarda tu comprobante</h2>
        <p><strong>Anota y guarda el folio en un lugar seguro.</strong> Es importante para consultar el estado y dar seguimiento a tu gestión.</p>
        <p>El PDF resume lo que enviaste. Es una representación legible y no está firmado digitalmente: las evidencias firmadas se incluyen al final y también puedes descargarlas por separado.</p>
        <div><button type="button" className="boton boton-principal" disabled={pdf === 'busy'} aria-busy={pdf === 'busy' || undefined} onClick={() => { void descargar(); }}>{pdf === 'busy' ? <span className="girando" aria-hidden="true" /> : <Icono nombre="descargar" />}{pdf === 'busy' ? 'Preparando comprobante…' : 'Descargar comprobante PDF'}</button></div>
        {pdf === 'failed' && <p className="error" role="alert">No pudimos preparar el comprobante PDF. Inténtalo nuevamente. Tu comunicación sigue recibida y las evidencias técnicas continúan disponibles.</p>}
      </div> : <div className="recibo-guardar"><h2>Guarda tu referencia</h2>
        <p>Identifica tu envío, pero no es un folio institucional. El comprobante PDF estará disponible cuando se confirme el registro.</p>
        <div><button type="button" className="boton boton-secundario" disabled={busy} aria-busy={busy} onClick={consultar}>{busy ? 'Consultando estado…' : error ? 'Reintentar consulta' : 'Actualizar estado'}</button></div>
      </div>}
      <details className="desplegable"><summary><Icono nombre="mas" />Evidencias técnicas originales (JSON)</summary>
        <p>Son los comprobantes firmados digitalmente con Ed25519, sin modificaciones. Permiten verificar técnicamente la integridad de la recepción{registrada ? ' y del registro institucional' : ''}.{folio && <> Referencia de recepción: <code>{receipt.id}</code>.</>}</p>
        <div className="acciones"><button type="button" className="boton boton-secundario boton-chico" onClick={() => onDownload(receipt.custodia, custodyFilename(receipt.id))}>Descargar evidencia de custodia (JSON)</button>
          {registrada && <button type="button" className="boton boton-secundario boton-chico" onClick={() => onDownload(receipt.registro, registryFilename(receipt.id))}>Descargar registro institucional (JSON)</button>}</div>
      </details>
      <div className="recibo-cierre"><div><strong>¿Compartes este dispositivo?</strong><p>Al terminar, este comprobante ya no podrá abrirse desde aquí. Guárdalo antes.</p></div>
        {cierre ?? <button type="button" className="boton boton-secundario" onClick={() => { void terminarSesion().finally(() => navegar(RUTA_INICIO)); }}>Terminar</button>}</div>
    </div>
  </section>;
}
