import '@fontsource/cabin/400.css';
import '@fontsource/cabin/500.css';
import '@fontsource/cabin/600.css';
import '@fontsource/cabin/700.css';
import '../prototipo/prototipo.css';
import '../prototipo/inicio.css';
import '../ui/experience.css';
import '../ui/adult-polish.css';
import '../ui/flow-polish.css';
import './antecedentes.css';
import { useEffect, useRef, useState } from 'react';
import { ApiError, getCsrf } from '../api';
import type { Csrf, Session } from '../api';
import { ClaveUnicaButton } from '../ClaveUnicaButton';
import { InstitutionalHeader } from '../prototipo/InstitutionalHeader';
import { InstitutionalFooter } from '../prototipo/InstitutionalFooter';
import { PrivacyDialog } from '../prototipo/PrivacyDialog';
import { usePreferences } from '../formulario/preferences';
import { LoadingState, Icon } from '../ui/FormChrome';
import { MediaAttachments } from '../ui/MediaAttachments';
import type { Attachment } from '../formulario/NnaFlow';
import { aportar, canjear, consultarEstado } from './api';
import type { VistaAntecedentes } from './api';
import { MAX_TEXTO, contarCaracteres, fechaChile, fechaHoraChile, leerToken, problemaDelAporte, textoParaEnviar } from './antecedentesModel';

/** Un solo mensaje para cualquier enlace que no se puede usar: no revela si existe, venció, fue revocado o ya se usó (D60). */
export const NO_DISPONIBLE_TEXTO = 'Este enlace no está disponible. Puede haber vencido o ya haberse usado, o la cuenta con la que ingresaste no corresponde a la persona invitada. Si necesitas ayuda, comunícate con la Defensoría de la Niñez.';

/**
 * Aporte de antecedentes complementarios. El token del correo se lee del fragmento, se quita de la barra de
 * direcciones antes de cualquier solicitud y viaja solo en el cuerpo del canje. Lo solicitado y el folio aparecen
 * únicamente después de ingresar con ClaveÚnica, si el servidor confirma que el RUN corresponde.
 */
export default function AntecedentesPage({ initialSession }: { initialSession: Session }) {
  const preferences = usePreferences(false);
  const [token] = useState(() => leerToken(window.location.hash));
  const [vista, setVista] = useState<VistaAntecedentes | null>(null);
  const [fallo, setFallo] = useState('');
  const [texto, setTexto] = useState('');
  const [archivos, setArchivos] = useState<Attachment[]>([]);
  const [cargando, setCargando] = useState(false);
  const [aviso, setAviso] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const [csrf, setCsrf] = useState<Csrf | null>(null);
  const [reintento, setReintento] = useState(0);
  const canjeado = useRef(false);

  useEffect(() => {
    // Antes de cualquier solicitud: el token no queda en la barra de direcciones, el historial ni el Referer.
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    let activo = true;
    void (async () => {
      try {
        if (token && !canjeado.current) { canjeado.current = true; await canjear(token); }
        const actual = await consultarEstado();
        if (activo) { setVista(actual); setFallo(''); }
      } catch {
        if (activo) setFallo('No pudimos abrir la página. Revisa tu conexión e inténtalo nuevamente.');
      }
    })();
    return () => { activo = false; };
  }, [token, reintento]);
  useEffect(() => { if (initialSession.authenticated) void getCsrf().then(setCsrf).catch(() => setCsrf(null)); }, [initialSession.authenticated]);

  async function enviar() {
    if (!vista?.avisoVersion) return;
    setEnviando(true); setError('');
    try {
      const resultado = await aportar(textoParaEnviar(texto), vista.avisoVersion);
      setAviso(false); setVista(resultado);
    } catch (e) {
      setAviso(false);
      if (e instanceof ApiError && e.status === 401) setError('Tu sesión expiró. Vuelve a ingresar con ClaveÚnica.');
      else if (e instanceof ApiError && e.status === 409) { setVista(await consultarEstado().catch(() => vista)); setError('No pudimos enviar tus antecedentes. Revisa la información y vuelve a intentarlo.'); }
      else setError('No pudimos enviar tus antecedentes. Tus respuestas siguen en esta pantalla; inténtalo nuevamente.');
    } finally { setEnviando(false); }
  }
  const problema = vista?.estado === 'LISTA' ? problemaDelAporte(texto, archivos.length) : '';
  const caracteres = contarCaracteres(texto);
  const sesion = initialSession.authenticated && csrf
    ? <form action="/auth/logout" method="post" className="session-action"><input type="hidden" name={csrf.parameterName} value={csrf.token} /><button className="btn btn-secondary" type="submit">Cerrar sesión</button></form>
    : null;

  return <>
    <a className="skip" href="#principal">Saltar al contenido</a>
    <InstitutionalHeader {...preferences} title="Antecedentes complementarios" sessionAction={sesion} onHome={() => window.location.assign('/?vista=inicio')} />
    <div className="shell antecedentes">
      <section className="hero" aria-labelledby="titulo"><div className="hero-text"><p className="eyebrow"><span className="accent-line" aria-hidden="true" /> Defensoría de la Niñez</p>
        <h1 id="titulo">Aportar antecedentes</h1><p>Envía la información o los documentos que te solicitó la Defensoría para continuar con la gestión de tu presentación.</p></div></section>
      <main className="form-area antecedentes-main" id="principal" tabIndex={-1}>
        {!vista && !fallo && <LoadingState label="Estamos revisando tu enlace…" />}
        {fallo && <section className="paper"><div className="paper-body"><p role="alert">{fallo}</p><button type="button" className="btn btn-primary" onClick={() => { setFallo(''); setReintento(n => n + 1); }}>Reintentar</button></div></section>}
        {vista?.estado === 'SIN_ENLACE' && <section className="paper"><div className="paper-body"><h2>Abre el enlace de tu correo</h2><p>Para aportar antecedentes, abre el enlace que recibiste por correo electrónico de la Defensoría de la Niñez.</p></div></section>}
        {vista?.estado === 'REQUIERE_CLAVEUNICA' && <section className="paper"><div className="paper-body"><h2>Ingresa con tu ClaveÚnica</h2>
          <p>Para proteger tu información, debes ingresar con la ClaveÚnica de la persona que realizó la presentación. Después verás lo que te solicitamos.</p>
          {initialSession.loginAvailable ? <ClaveUnicaButton /> : <p role="status">El ingreso con ClaveÚnica no está disponible en este momento. Inténtalo más tarde.</p>}</div></section>}
        {vista?.estado === 'NO_DISPONIBLE' && <section className="paper"><div className="paper-body"><h2>Enlace no disponible</h2><p role="status">{NO_DISPONIBLE_TEXTO}</p></div></section>}
        {vista?.estado === 'LISTA' && vista.recorrido && <section className="paper" aria-labelledby="solicitud-titulo"><div className="paper-body">
          <h2 id="solicitud-titulo">Lo que te solicitamos</h2>
          <dl className="antecedentes-datos"><div><dt>Presentación</dt><dd>{vista.folioSiger}</dd></div>{vista.venceEn && <div><dt>Disponible hasta</dt><dd>{fechaChile(vista.venceEn)} a las 23:59 horas</dd></div>}</dl>
          <p className="antecedentes-solicitado">{vista.textoSolicitado}</p>
          <p className="field-help">Puedes enviar una sola vez. Escribe los antecedentes, adjunta archivos o ambas cosas.</p>
          <div className="field"><label htmlFor="antecedentes-texto">Tus antecedentes <span className="muted-label">(opcional)</span></label>
            <textarea id="antecedentes-texto" rows={8} value={texto} disabled={enviando} aria-describedby="antecedentes-contador" onChange={e => setTexto(e.target.value)} />
            <p id="antecedentes-contador" className={caracteres > MAX_TEXTO ? 'field-error' : 'field-help'} aria-live="polite">{caracteres.toLocaleString('es-CL')} de {MAX_TEXTO.toLocaleString('es-CL')} caracteres</p></div>
          <MediaAttachments id="antecedentes-archivos" control={{ journey: vista.recorrido, files: archivos, disabled: enviando, onChange: setArchivos, onBusy: setCargando }} />
          {problema && (texto || archivos.length > 0) && <p className="field-error">{problema}</p>}
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="antecedentes-acciones"><button type="button" className="btn btn-primary" disabled={!!problema || cargando || enviando} onClick={() => { setError(''); setAviso(true); }}>Enviar antecedentes</button>
            {cargando && <span className="field-help" role="status">Espera a que terminen las cargas de archivos.</span>}</div>
        </div></section>}
        {vista?.estado === 'ENTREGADA' && vista.comprobante && <section className="paper antecedentes-comprobante" aria-labelledby="comprobante-titulo" tabIndex={-1}><div className="paper-body">
          <h2 id="comprobante-titulo"><Icon name="check" /> Recibimos tus antecedentes</h2>
          <p>La Defensoría de la Niñez los incorporará a la gestión de tu presentación. Guarda este comprobante.</p>
          <dl className="antecedentes-datos">
            <div><dt>Número de operación</dt><dd>{vista.comprobante.id}</dd></div>
            <div><dt>Fecha y hora de recepción</dt><dd>{fechaHoraChile(vista.comprobante.recibidaEn)}</dd></div>
            <div><dt>Estado</dt><dd>{vista.comprobante.estado === 'REGISTRADA_SIGER' ? 'Registrado por la Defensoría' : 'Recibido; pendiente de registro por la Defensoría'}</dd></div>
            {vista.comprobante.adjuntos !== null && <div><dt>Archivos</dt><dd>{vista.comprobante.adjuntos}</dd></div>}
            {vista.comprobante.conTexto !== null && <div><dt>Texto</dt><dd>{vista.comprobante.conTexto ? 'Incluido' : 'Sin texto'}</dd></div>}
          </dl>
          <button type="button" className="btn btn-secondary" onClick={() => window.print()}>Imprimir comprobante</button>
        </div></section>}
      </main>
    </div>
    {aviso && <PrivacyDialog busy={enviando} error={error} onClose={() => setAviso(false)} onAccept={() => { void enviar(); }} />}
    <InstitutionalFooter note="Tu información se utiliza para gestionar la presentación que realizaste ante la Defensoría de la Niñez." />
  </>;
}
