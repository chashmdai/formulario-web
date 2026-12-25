import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, ReactNode } from 'react';
import { RUTA_INICIO, registrarPaso, salirHacia, usePasoRegistrado, volverAlPaso } from '../app/rutas';
import { Icono } from '../ui/Icono';
import { Ronda } from '../ui/Ronda';
import type { FormErrors } from './nnaRules';
import '../estilos/formulario.css';

export interface Etapa { id: string; corto: string; titulo: string; bajada?: ReactNode; contenido: ReactNode }
export const REVISION = 'revision';

/**
 * Paso visible, respaldado por el historial: «Atrás» del teléfono vuelve una etapa en vez de perder lo escrito.
 * La revisión solo existe junto a la captura que resume: al salir de ella la captura se descarta, de modo que nunca
 * se envía un resumen anterior a una corrección. `fija` la mantiene mientras hay un envío sin confirmar.
 */
export function usePasos<Captura>(etapas: readonly string[], fija: boolean) {
  const captura = useRef<Captura | null>(null), propio = useRef(false), historial = usePasoRegistrado();
  // Un paso heredado de una carga anterior no vale: tras recargar no queda nada escrito y se parte por el comienzo.
  const registrado = propio.current ? historial : undefined;
  const enRevision = captura.current !== null && (fija || registrado === REVISION);
  const actual = enRevision ? REVISION : registrado === REVISION ? etapas[etapas.length - 1] : registrado && etapas.includes(registrado) ? registrado : etapas[0];
  useEffect(() => { propio.current = true; if (historial !== actual) registrarPaso(actual, { reemplazar: true }); }, [historial, actual]);
  useEffect(() => { if (actual !== REVISION) captura.current = null; }, [actual]);
  const indice = enRevision ? etapas.length : etapas.indexOf(actual);
  return {
    actual, indice, captura: enRevision ? captura.current : null,
    ir: (id: string) => { if (id !== actual) registrarPaso(id); },
    presentar: (resumen: Captura) => { captura.current = resumen; registrarPaso(REVISION); },
    volver: () => { if (indice > 0) volverAlPaso(etapas[indice - 1]); else salirHacia(RUTA_INICIO); },
  };
}
/** Lleva la lectura al comienzo de la etapa y anuncia su título, sin animar el desplazamiento. */
function mostrar(elemento: HTMLElement | null, desdeArriba: boolean) {
  if (!elemento) return;
  if (desdeArriba) window.scrollTo?.({ top: 0, behavior: 'instant' }); else elemento.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  elemento.focus({ preventScroll: true });
}
/** Enfoca un campo por su identificador; en un grupo, el primero. */
export function enfocarCampo(id: string) {
  const elemento = document.getElementById(id);
  elemento?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
  (elemento?.matches('fieldset, [role=group]') ? elemento.querySelector<HTMLElement>('input:checked, input') : elemento)?.focus({ preventScroll: true });
}
/** `intento` cambia cada vez que se pide continuar: solo entonces toma el foco; corregir un campo no interrumpe la escritura. */
export function ResumenErrores({ errores, intento, alElegir }: { errores: FormErrors; intento: number; alElegir: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null), lista = Object.entries(errores);
  useLayoutEffect(() => { if (intento) { ref.current?.scrollIntoView?.({ block: 'center', behavior: 'instant' }); ref.current?.focus({ preventScroll: true }); } }, [intento]);
  if (!lista.length) return null;
  return <div className="resumen-errores" id="resumen-errores" role="alert" tabIndex={-1} ref={ref}>
    <strong>{lista.length === 1 ? 'Falta un detalle para continuar:' : `Faltan ${lista.length} detalles para continuar:`}</strong>
    <ul>{lista.map(([id, mensaje]) => <li key={id}><a href={`#${id}`} onClick={evento => { evento.preventDefault(); alElegir(id); }}>{mensaje}</a></li>)}</ul>
  </div>;
}

/** Safari no considera `scroll-padding` al enfocar con Tab: en el teléfono, un campo podría quedar bajo la cabecera o la acción fijas. */
function descubrir({ target, currentTarget }: FocusEvent<HTMLFormElement>) {
  if (!target.closest('.etapa')) return;
  const campo = target.getBoundingClientRect(), acciones = currentTarget.querySelector('.pasos-acciones')?.getBoundingClientRect(), cabecera = document.querySelector('.cabecera')?.getBoundingClientRect();
  if (acciones && campo.top > acciones.top || cabecera && campo.bottom < cabecera.bottom) target.scrollIntoView?.({ block: 'center', behavior: 'instant' });
}

interface Props {
  nombre: string; etapas: Etapa[]; actual: string; revision: ReactNode; previo?: ReactNode; errores?: ReactNode;
  ocupado?: boolean; detenido?: boolean; desdeRevision?: boolean;
  onContinuar: () => void; onVolver: () => void; onIr: (id: string) => void; onRevisar: () => void;
}
/**
 * Asistente por etapas. Todas permanecen montadas (una carga de archivos o una consulta del RUN sigue aunque se
 * cambie de etapa) y solo una está visible, salvo que la persona prefiera ver todas las preguntas juntas.
 */
export function Asistente({ nombre, etapas, actual, revision, previo, errores, ocupado, detenido, desdeRevision, onContinuar, onVolver, onIr, onRevisar }: Props) {
  const [juntas, setJuntas] = useState(false), titulos = useRef(new Map<string, HTMLElement>()), previa = useRef<string | null>(null);
  const total = etapas.length + 1, revisando = actual === REVISION, indice = revisando ? etapas.length : etapas.findIndex(etapa => etapa.id === actual);
  const nombres = [...etapas.map(({ id, corto }) => ({ id, corto })), { id: REVISION, corto: 'Revisión y envío' }], ultima = indice === etapas.length - 1;
  useLayoutEffect(() => {
    const cambio = previa.current !== actual; previa.current = actual;
    if (cambio) mostrar(titulos.current.get(actual) ?? null, !juntas || revisando);
  }, [actual, juntas, revisando]);
  const titulo = (id: string) => (elemento: HTMLElement | null) => { if (elemento) titulos.current.set(id, elemento); else titulos.current.delete(id); };
  // Con todas las preguntas a la vista, las etapas son atajos a cada parte y no un avance.
  const directo = juntas || ultima || desdeRevision, completo = juntas && !revisando;
  return <div className={`ancho recorrido${juntas ? ' juntas' : ''}`}>
    <nav className="avance" aria-label="Etapas del formulario">
      {completo ? <p className="avance-cuenta">Todas las preguntas</p> : <><Ronda total={total} listas={indice} />
        <p className="avance-cuenta">Paso {indice + 1} de {total}<strong>{nombres[indice]?.corto}</strong></p></>}
      <ol>{nombres.map(({ id, corto }, i) => <li key={id}><button type="button" className="avance-etapa" data-hecha={!completo && i < indice} aria-current={!completo && i === indice ? 'step' : undefined} disabled={ocupado || detenido || (completo ? id === REVISION : i > indice)}
        onClick={() => { if (completo) mostrar(titulos.current.get(id) ?? null, false); else onIr(id); }}>{corto}{!completo && i < indice && <>{' '}<span className="solo-lectores">(completada)</span></>}</button></li>)}</ol>
    </nav>
    <main id="contenido" tabIndex={-1} aria-busy={ocupado || undefined}>
      <h1 className="solo-lectores">{nombre}</h1>
      {previo && <div className="previo">{previo}</div>}
      <form autoComplete="off" noValidate hidden={revisando} onSubmit={evento => evento.preventDefault()} onFocus={descubrir}>
        {errores}
        {etapas.map(etapa => <section key={etapa.id} className="etapa" id={`etapa-${etapa.id}`} aria-labelledby={`titulo-${etapa.id}`} hidden={!juntas && etapa.id !== actual} data-entra={!juntas && etapa.id === actual && previa.current !== null}>
          <div className="etapa-titulo"><h2 id={`titulo-${etapa.id}`} tabIndex={-1} ref={titulo(etapa.id)}>{etapa.titulo}</h2>{etapa.bajada && <p>{etapa.bajada}</p>}</div>
          {etapa.contenido}
        </section>)}
        <div className="pasos-acciones">
          <button type="button" className="boton boton-texto" disabled={ocupado} onClick={onVolver}><Icono nombre="volver" />Volver</button>
          <button type="button" className="boton boton-principal" aria-busy={ocupado || undefined} disabled={detenido} onClick={directo ? onRevisar : onContinuar}>{ocupado && <span className="girando" aria-hidden="true" />}{directo ? 'Revisar mi comunicación' : 'Continuar'}</button>
        </div>
        <div className="pasos-vista"><button type="button" className="boton boton-texto" aria-pressed={juntas} onClick={() => setJuntas(!juntas)}>{juntas ? 'Responder paso a paso' : 'Ver todas las preguntas juntas'}</button></div>
      </form>
      {revisando && <section className="etapa" aria-labelledby="titulo-revision" data-entra="true">
        <div className="etapa-titulo"><h2 id="titulo-revision" tabIndex={-1} ref={titulo(REVISION)}>Revisa antes de enviar</h2><p>Esto es lo que nos contarás. Si algo no está bien, puedes cambiarlo.</p></div>
        {revision}
      </section>}
    </main>
  </div>;
}
