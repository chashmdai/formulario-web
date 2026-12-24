import { useEffect, useId, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import logo from '../assets/logo.svg';
import { Icono } from '../ui/Icono';
import { ESCALA, usePreferencias } from './preferencias';
import type { Tema } from './preferencias';
import { RUTA_INICIO, salirHacia } from './rutas';
import { salirRapido } from './salida';

const TEMAS: [Tema, string][] = [['light', 'Claro'], ['dark', 'Oscuro'], ['contrast', 'Alto contraste']];

/** Apariencia y tamaño del texto. Se abre a pedido para no competir con el contenido en pantallas pequeñas. */
function AjustesDeLectura() {
  const { tema, escala, elegirTema, ajustarEscala } = usePreferencias();
  const [abierto, setAbierto] = useState(false), contenedor = useRef<HTMLDivElement>(null), boton = useRef<HTMLButtonElement>(null), id = useId();
  useEffect(() => {
    if (!abierto) return;
    const fuera = (evento: Event) => { if (!contenedor.current?.contains(evento.target as Node)) setAbierto(false); };
    const tecla = (evento: KeyboardEvent) => { if (evento.key === 'Escape') { setAbierto(false); boton.current?.focus(); } };
    document.addEventListener('pointerdown', fuera); document.addEventListener('focusin', fuera); document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('pointerdown', fuera); document.removeEventListener('focusin', fuera); document.removeEventListener('keydown', tecla); };
  }, [abierto]);
  return <div className="cabecera-lectura" ref={contenedor}>
    <button ref={boton} type="button" className="cabecera-boton" aria-expanded={abierto} aria-controls={id} onClick={() => setAbierto(!abierto)}>
      <span aria-hidden="true">Aa</span><span className="prescindible">Lectura</span><span className="solo-lectores">: apariencia y tamaño del texto</span>
    </button>
    {abierto && <div className="lectura-panel" id={id}>
      <fieldset><legend>Apariencia</legend><div className="lectura-temas">
        {TEMAS.map(([valor, nombre]) => <label className="lectura-tema" key={valor}>
          <input type="radio" name="apariencia" value={valor} checked={tema === valor} onChange={() => elegirTema(valor)} /><span><b aria-hidden="true">Aa</b>{nombre}</span>
        </label>)}
      </div></fieldset>
      <p className="lectura-titulo" id={`${id}-escala`}>Tamaño del texto</p>
      <div className="lectura-escala" role="group" aria-labelledby={`${id}-escala`}>
        <button type="button" className="boton boton-secundario boton-chico" disabled={escala <= ESCALA.minima} onClick={() => ajustarEscala(-ESCALA.paso)}><span aria-hidden="true">A−</span><span className="solo-lectores">Reducir tamaño de texto</span></button>
        <output aria-label="Escala del texto" aria-live="polite">{escala}%</output>
        <button type="button" className="boton boton-secundario boton-chico" disabled={escala >= ESCALA.maxima} onClick={() => ajustarEscala(ESCALA.paso)}><span aria-hidden="true">A+</span><span className="solo-lectores">Aumentar tamaño de texto</span></button>
      </div>
    </div>}
  </div>;
}

/** Identidad institucional, ajustes de lectura y salida rápida: lo mismo, en el mismo lugar, en todas las vistas. */
export function Cabecera({ children }: { children?: ReactNode }) {
  function inicio(evento: MouseEvent) {
    if (evento.metaKey || evento.ctrlKey || evento.shiftKey) return;
    evento.preventDefault(); salirHacia(RUTA_INICIO);
  }
  return <header className="cabecera"><div className="ancho cabecera-fila">
    <a className="cabecera-marca" href={RUTA_INICIO} onClick={inicio}><img src={logo} alt="Defensoría de la Niñez, ir al inicio" width="164" height="72" /></a>
    <span className="cabecera-nombre">Plataforma Digital de Comunicaciones</span>
    {children}
    <AjustesDeLectura />
    <button type="button" className="cabecera-boton cabecera-salir" onClick={() => salirRapido()}>Salir rápido<Icono nombre="cerrar" />{' '}<span className="solo-lectores">y abrir otro sitio</span></button>
  </div></header>;
}
