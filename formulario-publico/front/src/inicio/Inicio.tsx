import { useEffect } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { Cabecera } from '../app/Cabecera';
import { Pie } from '../app/Pie';
import { RUTA_ADULTO, RUTA_NNA, navegar } from '../app/rutas';
import { precargar } from '../app/vistas';
import { Aviso } from '../ui/Aviso';
import { Icono } from '../ui/Icono';
import { Ronda } from '../ui/Ronda';
import './inicio.css';

export const TITULO = 'Plataforma Digital de Comunicaciones | Defensoría de la Niñez';

/** Portada: una sola decisión. Se prerrenderiza en la compilación, por lo que no depende de la sesión. */
export function Inicio({ aviso }: { aviso?: ReactNode }) {
  useEffect(() => { document.title = TITULO; }, []);
  const ir = (url: string) => (evento: MouseEvent) => {
    if (evento.metaKey || evento.ctrlKey || evento.shiftKey) return;
    evento.preventDefault(); navegar(url);
  };
  const puerta = (url: string, vista: 'nna' | 'adulto') => ({ href: url, onClick: ir(url), onPointerEnter: () => precargar(vista), onFocus: () => precargar(vista) });
  return <>
    <a className="saltar" href="#contenido">Saltar al contenido</a>
    <Cabecera />
    <main id="contenido" className="ancho inicio" tabIndex={-1}>
      {aviso}
      <div className="inicio-saludo">
        <p className="inicio-nombre">Plataforma Digital de Comunicaciones</p>
        <h1>Estamos aquí para escucharte.</h1>
        <p>Cuéntanos qué pasa, pide orientación o solicita una actividad. Para comenzar, dinos quién nos escribe.</p>
      </div>
      <Ronda className="inicio-ronda" />
      <nav className="puertas" aria-label="Quién nos escribe">
        <a className="puerta puerta-nna trazo" {...puerta(RUTA_NNA, 'nna')}>
          <strong>Soy niño, niña o adolescente</strong>
          <span>Puedes contarnos lo que te pasa o pedir orientación. No necesitas ClaveÚnica ni conocer tu RUN.</span>
          <b>Quiero contarles algo <Icono nombre="flecha" /></b>
        </a>
        <a className="puerta puerta-adulto trazo" {...puerta(RUTA_ADULTO, 'adulto')}>
          <strong>Soy una persona adulta</strong>
          <span>Puedes hacer una consulta, informar una vulneración de derechos o solicitar una actividad.</span>
          <b>Comenzar <Icono nombre="flecha" /></b>
        </a>
      </nav>
      <section className="inicio-peligro" aria-labelledby="peligro-titulo">
        <div><h2 id="peligro-titulo">¿Alguien está en peligro ahora?</h2><p>No esperes una respuesta por aquí. Llama gratis, a cualquier hora:</p></div>
        <ul>
          <li><a href="tel:133"><b>133</b><span>Carabineros, emergencias</span></a></li>
          <li><a href="tel:147"><b>147</b><span>Fono Niños</span></a></li>
        </ul>
      </section>
      <section className="inicio-despues" aria-labelledby="despues-titulo">
        <h2 id="despues-titulo">Qué pasa cuando nos escribes</h2>
        <ol>
          <li><h3>Nos cuentas</h3><p>Con tus palabras y a tu ritmo. Pedimos solo los datos necesarios.</p></li>
          <li><h3>Revisas</h3><p>Ves todo lo que escribiste y puedes corregirlo antes de enviar.</p></li>
          <li><h3>Guardas tu comprobante</h3><p>Te damos una referencia para dar seguimiento a tu comunicación.</p></li>
        </ol>
        <Aviso icono="candado"><p><strong>Tu privacidad importa.</strong> Lo que escribes no queda guardado en este dispositivo. Si necesitas dejar de ver esta página, usa «Salir rápido»: cierra tu sesión y abre otro sitio, aunque la visita puede seguir en el historial del navegador.</p></Aviso>
      </section>
      <noscript><Aviso tono="urgente"><p>Para usar el formulario necesitas activar JavaScript. También puedes llamar a Atención de usuarios: <a href="tel:+56224979602">+56 2 2497 9602</a>.</p></Aviso></noscript>
    </main>
    <Pie />
  </>;
}
