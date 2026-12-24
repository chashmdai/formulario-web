import { useEffect, useState } from 'react';
import { getCsrf, getSession } from '../api';
import type { Csrf, Session } from '../api';
import { Cabecera } from '../app/Cabecera';
import { Pie } from '../app/Pie';
import { Aviso } from '../ui/Aviso';
import { ClaveUnicaButton } from '../ui/ClaveUnicaButton';
import '../estilos/formulario.css';

/** Sitio exclusivo de la certificación oficial de ClaveÚnica: sin formularios ni recorridos ciudadanos. */
export default function CertificationPage() {
  const [session, setSession] = useState<Session | null>(null), [csrf, setCsrf] = useState<Csrf | null>(null), [error, setError] = useState(false);
  useEffect(() => {
    document.title = 'Certificación ClaveÚnica | Defensoría de la Niñez';
    let active = true;
    void getSession().then(async value => { const token = value.authenticated ? await getCsrf() : null; if (active) { setSession(value); setCsrf(token); } }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);
  const parametros = new URLSearchParams(window.location.search);
  return <>
    <a className="saltar" href="#contenido">Saltar al contenido</a>
    <Cabecera />
    <main id="contenido" className="ancho" tabIndex={-1}><div className="ingreso">
      <h1>Certificación de ClaveÚnica</h1>
      <Aviso><h2>Recepción de comunicaciones suspendida</h2><p>Este sitio está habilitado exclusivamente para la certificación oficial de ClaveÚnica. La recepción de comunicaciones ciudadanas se encuentra suspendida.</p></Aviso>
      {error ? <p role="alert">No pudimos comprobar la sesión. Recarga la página para volver a intentarlo.</p> : !session ? <p role="status">Comprobando sesión…</p> : session.authenticated ? <section className="grupo" aria-label="Resultado de autenticación">
        <h2 role="status">Autenticación realizada correctamente</h2><p>La sesión de ClaveÚnica está activa.</p>
        {csrf && <form method="post" action="/auth/logout"><input type="hidden" name={csrf.parameterName} value={csrf.token} /><button className="boton boton-secundario" type="submit">Cerrar sesión</button></form>}
      </section> : <section className="grupo" aria-label="Acceso ClaveÚnica">
        {parametros.get('auth') === 'failed' && <p role="alert">No se pudo completar la autenticación. Vuelve a iniciar sesión.</p>}
        {parametros.get('session') === 'closed' && <p role="status">Sesión cerrada.</p>}
        <div>{session.loginAvailable ? <ClaveUnicaButton /> : <p role="status">El acceso a ClaveÚnica está pendiente de configuración.</p>}</div>
      </section>}
    </div></main>
    <Pie nota="Sitio destinado exclusivamente a la certificación de ClaveÚnica. Recepción ciudadana suspendida." />
  </>;
}
