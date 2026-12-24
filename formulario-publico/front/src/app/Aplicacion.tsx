import { Suspense, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { getSession } from '../api';
import type { Session } from '../api';
import { getCurrentJourney } from '../formulario/api';
import type { Journey } from '../formulario/api';
import { Inicio } from '../inicio/Inicio';
import { Abriendo } from '../ui/Abriendo';
import { Aviso } from '../ui/Aviso';
import { Cabecera } from './Cabecera';
import { esperaIngreso, olvidarIngreso } from './ingreso';
import { interpretar, navegar, rutaAdulto, useDireccion } from './rutas';
import type { Ruta } from './rutas';
import { AdultPage, AntecedentesPage, CertificationPage, NnaPage, Provisional, precargar } from './vistas';

/** Espera de una vista: conserva la cabecera, así la página no parpadea entre una y otra. */
const Espera = ({ children }: { children?: string }) => <><Cabecera /><main className="ancho"><Abriendo>{children}</Abriendo></main></>;
const modoDe = (journey: Journey) => journey.tipo === 'ADULTO_CU' ? 'cu' : 'manual';

/** Portada y retorno desde ClaveÚnica (`/`), que retoma el recorrido autenticado que quedó en curso. */
function Portada({ ruta, session }: { ruta: Ruta; session: Session | null }) {
  const [pendiente, setPendiente] = useState<Journey | null>(null), [retomando, setRetomando] = useState(() => ruta.vista === 'raiz' && esperaIngreso());
  const raiz = ruta.vista === 'raiz', autenticada = session?.authenticated === true;
  useEffect(olvidarIngreso, []);
  useEffect(() => {
    if (!session) return;
    let vigente = true;
    void getCurrentJourney().catch(() => null).then(journey => {
      if (!vigente) return;
      const adulto = journey && journey.tipo !== 'NNA' && journey.aceptaCanal ? journey : null;
      if (adulto && raiz && autenticada) { navegar(rutaAdulto(modoDe(adulto)), { reemplazar: true }); return; }
      // Solo recorridos adultos: anunciar uno de NNA revelaría a otra persona del mismo dispositivo que alguien escribió.
      setPendiente(adulto); setRetomando(false);
    });
    return () => { vigente = false; };
  }, [session, raiz, autenticada]);
  useEffect(() => {
    const libre = window.requestIdleCallback ?? ((tarea: () => void) => window.setTimeout(tarea, 1200)), cancelar = window.cancelIdleCallback ?? window.clearTimeout;
    // Con ahorro de datos no se adelanta nada: la descarga espera a la intención de la persona.
    const ahorra = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (ahorra) return;
    const tarea = libre(() => { precargar('nna'); precargar('adulto'); });
    return () => cancelar(tarea);
  }, []);
  if (retomando) return <Espera>Estamos abriendo tu formulario…</Espera>;
  let aviso: ReactNode;
  if (ruta.parametros.get('auth') === 'failed') aviso = <Aviso tono="error"><p><strong>No pudimos completar el ingreso con ClaveÚnica.</strong> Puedes intentarlo otra vez desde «Soy una persona adulta», o continuar sin ClaveÚnica.</p></Aviso>;
  else if (pendiente) aviso = <Aviso anunciar icono="hoja"><p><strong>{pendiente.estado === 'RECIBIDO' ? 'Ya recibimos tu comunicación.' : 'Tienes un formulario abierto.'}</strong> {pendiente.estado === 'RECIBIDO' ? 'Puedes volver a ver su comprobante.' : 'Conservamos tus datos de identificación; el resto tendrás que escribirlo de nuevo.'}</p>
    <div className="aviso-acciones"><button type="button" className="boton boton-secundario boton-chico" onClick={() => navegar(rutaAdulto(modoDe(pendiente)))}>{pendiente.estado === 'RECIBIDO' ? 'Ver comprobante' : 'Continuar'}</button></div></Aviso>;
  else if (ruta.parametros.get('session') === 'closed') aviso = <Aviso anunciar icono="bien"><p>Tu sesión se cerró.</p></Aviso>;
  return <Inicio aviso={aviso} />;
}

export function Aplicacion() {
  const direccion = useDireccion(), ruta = useMemo(() => { const url = new URL(direccion, 'https://sitio.local'); return interpretar(url.pathname, url.search); }, [direccion]);
  const [session, setSession] = useState<Session | null>(null), [caida, setCaida] = useState(false);
  const enPortada = ruta.vista === 'raiz' || ruta.vista === 'inicio';
  // La portada vuelve a consultar la sesión en cada visita: puede haberse cerrado o vencido entre tanto.
  useEffect(() => {
    let vigente = true;
    void getSession().then(valor => { if (vigente) { setSession(valor); setCaida(false); } }).catch(() => { if (vigente) setCaida(true); });
    return () => { vigente = false; };
  }, [enPortada]);
  let vista: ReactNode;
  if (session?.certificationMode === true) vista = <CertificationPage />;
  else if (ruta.vista === 'nna') vista = <NnaPage />;
  else if (ruta.vista === 'adulto') vista = <AdultPage modo={ruta.modo} />;
  else if (ruta.vista === 'provisional') vista = <Provisional />;
  else if (ruta.vista === 'antecedentes') vista = session ? <AntecedentesPage initialSession={session} /> : caida ? <><Cabecera /><main className="ancho"><Aviso tono="error"><p>El servicio está temporalmente no disponible. Recarga la página para volver a intentarlo.</p></Aviso></main></> : <Espera />;
  else vista = <Portada ruta={ruta} session={session} />;
  return <Suspense fallback={<Espera />}>{vista}</Suspense>;
}
