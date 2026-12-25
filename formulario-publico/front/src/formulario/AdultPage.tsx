import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiError, getCsrf, getSession } from '../api';
import type { Csrf, Session } from '../api';
import { Cabecera } from '../app/Cabecera';
import { Pie } from '../app/Pie';
import { cerrarPasos, direccionActual, llegoNavegando, navegar, rutaAdulto } from '../app/rutas';
import { useSalidaProtegida, useSesionViva } from '../app/useSalidaProtegida';
import { downloadEvidence } from '../comprobante/evidence';
import { AccesoAdulto } from '../inicio/AccesoAdulto';
import { Abriendo } from '../ui/Abriendo';
import { Aviso } from '../ui/Aviso';
import { ClaveUnicaButton } from '../ui/ClaveUnicaButton';
import { ReceiptPanel } from '../ui/ReceiptPanel';
import { AdultFlow } from './AdultFlow';
import { getCurrentJourney } from './api';
import type { Journey } from './api';
import { attachmentPort, getJourneySubmission, getReceptionCapabilities, listAttachments } from './submission';
import type { Attachment } from './submission';
import { useEnvio } from './useEnvio';

interface Apertura { journey: Journey | null; session: Session; disponible: boolean; multimedia: boolean; archivos: Attachment[] }
const tipoDe = (modo?: 'cu' | 'manual') => modo === 'cu' ? 'ADULTO_CU' : modo === 'manual' ? 'ADULTO_DECLARADO' : null;
/** Cierre oficial: termina la sesión del sitio y la de ClaveÚnica. */
export function CerrarSesion({ csrf, children }: { csrf: Csrf | null; children: ReactNode }) {
  return <form action="/auth/logout" method="post">{csrf && <input type="hidden" name={csrf.parameterName} value={csrf.token} />}<button className="cabecera-boton" type="submit" disabled={!csrf}>{children}</button></form>;
}

export default function AdultPage({ modo }: { modo?: 'cu' | 'manual' }) {
  const [apertura, setApertura] = useState<Apertura | null>(null), [fallo, setFallo] = useState(''), [intento, setIntento] = useState(0), [escrito, setEscrito] = useState(false), [csrf, setCsrf] = useState<Csrf | null>(null);
  // Desde la portada se adelanta el aviso. Con `modo` hay un recorrido ya aceptado que retomar (retorno de ClaveÚnica,
  // «Continuar»): se espera, porque mostrarlo otra vez permitiría aceptar de nuevo y reemplazar ese recorrido.
  const [adelantar] = useState(() => llegoNavegando() && !modo), journey = apertura?.journey ?? null, session = apertura?.session ?? null, cu = journey?.tipo === 'ADULTO_CU';
  const envio = useEnvio(journey?.id ?? null, apertura?.disponible ?? false), { comprobante, restaurar } = envio;
  const puerto = useMemo(() => journey ? attachmentPort(journey.id) : null, [journey]);
  // En `change`, no en `input`: un render entre ambos eventos desharía la selección de un desplegable.
  const marcarEscrito = () => setEscrito(true);
  const salida = useSalidaProtegida(escrito && !comprobante);
  useSesionViva(!!journey && !comprobante);
  useEffect(() => {
    let vigente = true; const tipo = tipoDe(modo);
    document.title = 'Para personas adultas | Defensoría de la Niñez';
    void getCsrf().then(valor => { if (vigente) setCsrf(valor); }).catch(() => { /* Se vuelve a pedir en la primera operación. */ });
    const vigenteAhora = getCurrentJourney().catch(error => { if (!(error instanceof ApiError) || error.status !== 404 && error.status !== 410) throw error; return null; });
    void Promise.all([getSession(), getReceptionCapabilities(), vigenteAhora]).then(async ([sesion, capacidades, actual]) => {
      const propio = actual && actual.tipo !== 'NNA' && (!tipo || actual.tipo === tipo) ? actual : null;
      if (propio && !propio.aceptaCanal) throw new ApiError(409);
      const recibido = propio?.estado === 'RECIBIDO' ? await getJourneySubmission(propio.id) : null, archivos = propio && !recibido ? await listAttachments(propio.id) : [];
      if (!vigente) return;
      if (recibido) restaurar(recibido);
      const abierta = { journey: propio, session: sesion, archivos, disponible: capacidades.adultos, multimedia: capacidades.multimedia === true };
      // Si el aviso se aceptó antes de esta respuesta, prevalece el recorrido recién creado.
      setApertura(previa => previa?.journey ? { ...abierta, journey: previa.journey, session: previa.session, archivos: [] } : abierta); setFallo('');
    }).catch(() => { if (vigente) setFallo('No pudimos abrir tu formulario. Inténtalo nuevamente.'); });
    return () => { vigente = false; };
    // `modo` solo distingue enlaces directos; al aceptar el aviso cambia la dirección, no el recorrido abierto.
  }, [intento, restaurar]);
  const autenticada = !!session?.authenticated;
  useEffect(() => {
    if (!cu || !autenticada) return;
    const refrescar = () => { void getSession().then(sesion => setApertura(actual => actual && { ...actual, session: sesion })).catch(() => { /* Se comprobará al guardar o enviar. */ }); };
    window.addEventListener('focus', refrescar);
    return () => window.removeEventListener('focus', refrescar);
  }, [cu, autenticada]);
  const recibida = !!comprobante;
  useEffect(() => { if (recibida) cerrarPasos(direccionActual()); }, [recibida]);

  function aceptada(nuevo: Journey, sesion: Session) {
    navegar(rutaAdulto(nuevo.tipo === 'ADULTO_CU' ? 'cu' : 'manual'), { reemplazar: true });
    setApertura(actual => ({ disponible: true, multimedia: false, ...actual, journey: nuevo, session: sesion, archivos: [] }));
  }
  const formulario = journey && puerto && session && !comprobante && (!cu || autenticada);
  return <>
    <a className="saltar" href="#contenido">Saltar al contenido</a>
    <Cabecera>{cu && autenticada && <CerrarSesion csrf={csrf}>Cerrar sesión</CerrarSesion>}</Cabecera>
    {formulario ? <div onChange={marcarEscrito} onDrop={marcarEscrito}>
      <AdultFlow key={journey.id} journey={journey} session={session} multimedia={apertura!.multimedia} port={puerto} archivosIniciales={apertura!.archivos} envio={envio}
        previo={!apertura!.disponible ? <Aviso anunciar><p>La recepción está temporalmente cerrada. Puedes revisar el formulario, pero no enviarlo.</p></Aviso> : undefined} />
    </div> : <main id="contenido" className="ancho" tabIndex={-1}>
      {comprobante ? <ReceiptPanel receipt={comprobante} busy={envio.ocupado} error={envio.error} onDownload={downloadEvidence} onCheck={envio.comprobar} cierre={cu ? <CerrarSesion csrf={csrf}>Cerrar sesión</CerrarSesion> : undefined} />
        : fallo ? <Aviso tono="error"><p>{fallo}</p><div className="aviso-acciones"><button type="button" className="boton boton-secundario boton-chico" onClick={() => { setFallo(''); setIntento(n => n + 1); }}>Reintentar</button></div></Aviso>
        : cu ? <section className="ingreso"><h1>Ingresa con tu ClaveÚnica</h1><p>Necesitas verificar tu identidad para continuar por este acceso.</p>{session?.loginAvailable ? <div><ClaveUnicaButton /></div> : <p role="status">El inicio con ClaveÚnica está temporalmente cerrado.</p>}</section>
        : apertura || adelantar ? <AccesoAdulto onAceptada={aceptada} /> : <Abriendo>Estamos abriendo tu formulario…</Abriendo>}
    </main>}
    {salida}
    <Pie />
  </>;
}
