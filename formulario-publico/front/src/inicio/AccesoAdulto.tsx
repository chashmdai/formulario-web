import { useEffect, useRef, useState } from 'react';
import { ApiError, getSession } from '../api';
import type { Session } from '../api';
import { recordarIngreso } from '../app/ingreso';
import { getJourneyCapabilities, startJourney } from '../formulario/api';
import type { Journey } from '../formulario/api';
import { Aviso } from '../ui/Aviso';
import { ClaveUnicaButton } from '../ui/ClaveUnicaButton';
import { DecisionCanal, OtrosCanales, TextoAviso } from './AvisoPrivacidad';
import type { Decision } from './AvisoPrivacidad';
import '../estilos/formulario.css';

/** Aviso de privacidad, elección del canal y forma de identificarse, en una sola página en vez de tres diálogos. */
export function AccesoAdulto({ onAceptada, ir = url => window.location.assign(url) }: { onAceptada: (journey: Journey, session: Session) => void; ir?: (url: string) => void }) {
  const [decision, setDecision] = useState<Decision>(null), [ocupado, setOcupado] = useState<'cu' | 'manual' | null>(null), [error, setError] = useState('');
  const enCurso = useRef(false), titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => { titulo.current?.focus({ preventScroll: true }); }, []);
  async function comenzar(modo: 'cu' | 'manual') {
    if (enCurso.current) return;
    enCurso.current = true; setOcupado(modo); setError('');
    try {
      const [capacidades, session] = await Promise.all([getJourneyCapabilities(), getSession()]), cu = modo === 'cu';
      if (!capacidades.disponible || cu && !session.authenticated && !session.loginAvailable) throw new ApiError(503);
      const journey = await startJourney(cu ? 'ADULTO_CU' : 'ADULTO_DECLARADO', capacidades.avisoAdulto, true);
      if (cu && !session.authenticated) { recordarIngreso(); ir('/oauth2/authorization/claveunica'); return; }
      onAceptada(journey, session);
    } catch (e) {
      setOcupado(null);
      setError(e instanceof ApiError && e.status === 429 ? 'Se iniciaron muchos formularios desde esta conexión en la última hora. Espera unos minutos e inténtalo nuevamente.' : 'Este acceso está temporalmente cerrado. Inténtalo nuevamente más tarde.');
    } finally { enCurso.current = false; }
  }
  return <div className="acceso">
    <h1 className="acceso-titulo" tabIndex={-1} ref={titulo}>Antes de continuar, conoce cómo cuidaremos tus datos</h1>
    <TextoAviso />
    <div className="acceso-decision">
      <DecisionCanal decision={decision} onDecision={valor => { setDecision(valor); setError(''); }} disabled={!!ocupado} />
      {decision === 'no' && <div className="aparece"><OtrosCanales /></div>}
      {decision === 'yes' && <section className="identificarse aparece" aria-labelledby="identificarse-titulo">
        <h2 id="identificarse-titulo">¿Cómo quieres identificarte?</h2>
        {error && <Aviso tono="error"><p>{error}</p></Aviso>}
        <h3>Ingresa con tu ClaveÚnica</h3>
        <p>Es el mecanismo oficial del Estado de Chile. Continuarás al sitio oficial de ClaveÚnica, el único lugar donde se ingresa tu contraseña.</p>
        <div><ClaveUnicaButton onClick={evento => { evento.preventDefault(); void comenzar('cu'); }} /></div>
        <div className="otra-via"><h3>¿No puedes utilizar ClaveÚnica?</h3>
          <p>Podrás identificarte con RUN chileno o, si eres una persona extranjera sin RUN, con los antecedentes de tu documento.</p>
          <button type="button" className="boton boton-secundario" id="use-manual" aria-busy={ocupado === 'manual' || undefined} disabled={!!ocupado} onClick={() => { void comenzar('manual'); }}>{ocupado === 'manual' && <span className="girando" aria-hidden="true" />}No tengo ClaveÚnica</button></div>
      </section>}
    </div>
  </div>;
}
