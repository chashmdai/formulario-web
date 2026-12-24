import { useEffect, useRef, useState } from 'react';
import { ApiError, getCsrf } from '../api';
import type { Csrf, Session } from '../api';
import { Cabecera } from '../app/Cabecera';
import { Pie } from '../app/Pie';
import { useSalidaProtegida, useSesionViva } from '../app/useSalidaProtegida';
import { CerrarSesion } from '../formulario/AdultPage';
import type { Attachment } from '../formulario/submission';
import { DecisionCanal, OtrosCanales, TextoAviso } from '../inicio/AvisoPrivacidad';
import type { Decision } from '../inicio/AvisoPrivacidad';
import { Abriendo } from '../ui/Abriendo';
import { Aviso } from '../ui/Aviso';
import { Campo } from '../ui/Campo';
import { ClaveUnicaButton } from '../ui/ClaveUnicaButton';
import { Icono } from '../ui/Icono';
import { MediaAttachments } from '../ui/MediaAttachments';
import { Ronda } from '../ui/Ronda';
import '../estilos/formulario.css';
import '../ui/recibo.css';
import './antecedentes.css';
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
  const [token] = useState(() => leerToken(window.location.hash));
  const [vista, setVista] = useState<VistaAntecedentes | null>(null);
  const [fallo, setFallo] = useState('');
  const [texto, setTexto] = useState('');
  const [archivos, setArchivos] = useState<Attachment[]>([]);
  const [cargando, setCargando] = useState(false);
  const [aviso, setAviso] = useState(false);
  const [decision, setDecision] = useState<Decision>(null);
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
  useEffect(() => { document.title = 'Aportar antecedentes | Defensoría de la Niñez'; }, []);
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
  const caracteres = contarCaracteres(texto), excedido = caracteres > MAX_TEXTO;
  const salida = useSalidaProtegida(vista?.estado === 'LISTA' && !!texto.trim());
  useSesionViva(vista?.estado === 'LISTA');

  return <>
    <a className="saltar" href="#contenido">Saltar al contenido</a>
    <Cabecera>{initialSession.authenticated && csrf && <CerrarSesion csrf={csrf}>Cerrar sesión</CerrarSesion>}</Cabecera>
    <main className="ancho antecedentes" id="contenido" tabIndex={-1}>
      {vista?.estado === 'ENTREGADA' && vista.comprobante ? <section className="recibo" aria-labelledby="comprobante-titulo">
        <Ronda className="recibo-ronda" />
        <div className="recibo-cuerpo">
          <h1 id="comprobante-titulo">Recibimos tus antecedentes</h1>
          <p className="recibo-bajada">La Defensoría de la Niñez los incorporará a la gestión de tu presentación. Guarda este comprobante.</p>
          <dl className="recibo-datos">
            <div><dt>Número de operación</dt><dd>{vista.comprobante.id}</dd></div>
            <div><dt>Fecha y hora de recepción</dt><dd>{fechaHoraChile(vista.comprobante.recibidaEn)}</dd></div>
            <div><dt>Estado</dt><dd>{vista.comprobante.estado === 'REGISTRADA_SIGER' ? 'Registrado por la Defensoría' : 'Recibido; pendiente de registro por la Defensoría'}</dd></div>
            {vista.comprobante.adjuntos !== null && <div><dt>Archivos</dt><dd>{vista.comprobante.adjuntos}</dd></div>}
            {vista.comprobante.conTexto !== null && <div><dt>Texto</dt><dd>{vista.comprobante.conTexto ? 'Incluido' : 'Sin texto'}</dd></div>}
          </dl>
          <div><button type="button" className="boton boton-secundario" onClick={() => window.print()}>Imprimir comprobante</button></div>
        </div>
      </section> : <div className="etapa">
        <div className="etapa-titulo"><h1>Aportar antecedentes</h1><p>Envía la información o los documentos que te solicitó la Defensoría para continuar con la gestión de tu presentación.</p></div>
        {!vista && !fallo && <Abriendo>Estamos revisando tu enlace…</Abriendo>}
        {fallo && <Aviso tono="error"><p>{fallo}</p><div className="aviso-acciones"><button type="button" className="boton boton-secundario boton-chico" onClick={() => { setFallo(''); setReintento(n => n + 1); }}>Reintentar</button></div></Aviso>}
        {vista?.estado === 'SIN_ENLACE' && <section className="grupo"><div className="grupo-titulo"><h2>Abre el enlace de tu correo</h2><p>Para aportar antecedentes, abre el enlace que recibiste por correo electrónico de la Defensoría de la Niñez.</p></div></section>}
        {vista?.estado === 'REQUIERE_CLAVEUNICA' && <section className="grupo antecedentes-ingreso"><div className="grupo-titulo"><h2>Ingresa con tu ClaveÚnica</h2><p>Para proteger tu información, debes ingresar con la ClaveÚnica de la persona que realizó la presentación. Después verás lo que te solicitamos.</p></div>
          {initialSession.loginAvailable ? <div><ClaveUnicaButton /></div> : <p role="status">El ingreso con ClaveÚnica no está disponible en este momento. Inténtalo más tarde.</p>}</section>}
        {vista?.estado === 'NO_DISPONIBLE' && <section className="grupo"><div className="grupo-titulo"><h2>Enlace no disponible</h2><p role="status">{NO_DISPONIBLE_TEXTO}</p></div></section>}
        {vista?.estado === 'LISTA' && vista.recorrido && <>
          <section className="grupo" aria-labelledby="solicitud-titulo" hidden={aviso}>
            <div className="grupo-titulo"><h2 id="solicitud-titulo">Lo que te solicitamos</h2></div>
            <blockquote className="antecedentes-solicitado">{vista.textoSolicitado}</blockquote>
            <dl className="recibo-datos"><div><dt>Presentación</dt><dd>{vista.folioSiger}</dd></div>{vista.venceEn && <div><dt>Disponible hasta</dt><dd>{fechaChile(vista.venceEn)} a las 23:59 horas</dd></div>}</dl>
            <p>Puedes enviar una sola vez. Escribe los antecedentes, adjunta archivos o ambas cosas.</p>
            <Campo id="antecedentes-texto" etiqueta="Tus antecedentes" opcional error={excedido ? problema : ''}>{accesibles => <>
              <textarea {...accesibles} className="hoja" rows={8} value={texto} disabled={enviando} onChange={evento => setTexto(evento.target.value)} />
              <p className="contador" aria-live="polite" hidden={caracteres <= MAX_TEXTO * .8}>{caracteres.toLocaleString('es-CL')} de {MAX_TEXTO.toLocaleString('es-CL')} caracteres</p></>}</Campo>
            <MediaAttachments id="antecedentes-archivos" control={{ journey: vista.recorrido, files: archivos, disabled: enviando, onChange: setArchivos, onBusy: setCargando }} />
            {problema && !excedido && (texto || archivos.length > 0) && <p className="error">{problema}</p>}
            {error && <Aviso tono="error"><p>{error}</p></Aviso>}
            <div className="acciones"><button type="button" className="boton boton-principal" disabled={!!problema || cargando || enviando} onClick={() => { setError(''); setDecision(null); setAviso(true); window.scrollTo?.({ top: 0, behavior: 'instant' }); }}>Enviar antecedentes</button>
              {cargando && <span className="ayuda" role="status">Espera a que terminen las cargas de archivos.</span>}</div>
          </section>
          {aviso && <section className="grupo" aria-labelledby="aviso-titulo">
            <div className="grupo-titulo"><h2 id="aviso-titulo" tabIndex={-1} ref={elemento => elemento?.focus({ preventScroll: true })}>Antes de continuar, conoce cómo cuidaremos tus datos</h2></div>
            <TextoAviso />
            <DecisionCanal decision={decision} onDecision={setDecision} disabled={enviando} />
            {decision === 'no' && <OtrosCanales />}
            <div className="pasos-acciones"><button type="button" className="boton boton-texto" disabled={enviando} onClick={() => setAviso(false)}><Icono nombre="volver" />Volver</button>
              <button type="button" className="boton boton-principal" disabled={decision !== 'yes' || enviando} aria-busy={enviando || undefined} onClick={() => { void enviar(); }}>{enviando && <span className="girando" aria-hidden="true" />}Aceptar y enviar</button></div>
          </section>}
        </>}
      </div>}
    </main>
    {salida}
    <Pie nota="Tu información se utiliza para gestionar la presentación que realizaste ante la Defensoría de la Niñez." />
  </>;
}
