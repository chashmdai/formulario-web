import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Session } from '../api';
import { Aviso } from '../ui/Aviso';
import { Icono } from '../ui/Icono';
import { Adjuntos } from './Adjuntos';
import type { IdentityView, Journey } from './api';
import { Asistente, REVISION, ResumenErrores, enfocarCampo, usePasos } from './Asistente';
import type { Etapa } from './Asistente';
import { CampoCasilla, CampoCelular, CampoCorreo, CampoOpciones, CampoRelato, CampoSelector, CampoTexto, CamposTerritorio, CamposTrato, Si } from './campos';
import { Contexto, crearFormulario, useSeleccion } from './estado';
import { IdentificationControls } from './IdentificationControls';
import type { IdentificationHandle } from './IdentificationControls';
import { nnaRequired, nnaValues, validateNna } from './nnaRules';
import type { FormErrors } from './nnaRules';
import { nnaSections } from './reviewModel';
import type { SummarySection } from './reviewModel';
import { Revision } from './Revision';
import type { Attachment, AttachmentPort, CompleteCapture } from './submission';
import type { useEnvio } from './useEnvio';

const ETAPAS = ['relato', 'sobre-ti', 'contacto'] as const;
interface Captura { campos: Record<string, string>; identity: IdentityView; attachments: Attachment[] }
const etapaDe = (campo: string): typeof ETAPAS[number] => campo === 'nna-story' || campo === 'nna-files' ? 'relato' : /^nna-(primary|secondary|safe|extra|contact)/.test(campo) ? 'contacto' : 'sobre-ti';
const correcciones = ({ title }: SummarySection): [string][] => title === 'Comunicación' ? [] : [[title === 'Relato' || title === 'Archivos adjuntos' ? 'relato' : title === 'Contacto' ? 'contacto' : 'sobre-ti']];
const obligatorios = (valores: Readonly<Record<string, string>>) => [...nnaRequired(valores), 'nna-story'];
const largo = (id: string) => id === 'nna-story' ? 5000 : 500;

function RedSocial({ prefijo }: { prefijo: string }) {
  return <>
    <div className="pareja">
      <CampoSelector id={`${prefijo}-network`} etiqueta="¿Qué red social usas?"><option value="">Selecciona una red social</option>{['Instagram', 'TikTok', 'Snapchat', 'Discord', 'Facebook', 'X (Twitter)'].map(red => <option key={red}>{red}</option>)}<option value="otra">Otra red social</option></CampoSelector>
      <CampoTexto id={`${prefijo}-handle`} etiqueta="Tu usuario o enlace de perfil" placeholder="Ej.: @usuario" autoCapitalize="none" />
    </div>
    <Si cumple={v => v(`${prefijo}-network`) === 'otra'}><CampoTexto id={`${prefijo}-other-network`} etiqueta="¿Cuál red social?" /></Si>
  </>;
}
function Medio({ prefijo }: { prefijo: string }) {
  const es = (medio: string) => (v: (id: string) => string) => v(`${prefijo}-method`) === medio;
  return <>
    <Si cumple={es('celular')}><CampoCelular id={`${prefijo}-celular`} etiqueta="Número de celular" /></Si>
    <Si cumple={es('email')}><CampoCorreo id={`${prefijo}-email`} etiqueta="Correo electrónico" /></Si>
    <Si cumple={es('social')}><RedSocial prefijo={prefijo} /></Si>
  </>;
}

interface Props {
  /** Nulo mientras el recorrido se abre en segundo plano: se puede empezar a escribir de inmediato. */
  journey: Journey | null; session: Session | null; multimedia: boolean; port: AttachmentPort | null; archivosIniciales: Attachment[];
  previo?: ReactNode; envio: ReturnType<typeof useEnvio>; onDerived: () => void;
}
/** Recorrido para niños, niñas y adolescentes: primero lo que quieren contar, después los datos mínimos. */
export function NnaFlow({ journey, session, multimedia, port, archivosIniciales, previo, envio, onDerived }: Props) {
  const [formulario] = useState(() => crearFormulario((id): Record<string, string> => id === 'nna-region' ? { 'nna-commune': '' } : {}));
  const [adjuntos, setAdjuntos] = useState<Attachment[] | null>(null), [cargando, setCargando] = useState(false), [ocupado, setOcupado] = useState(false), [fallo, setFallo] = useState(''), [intento, setIntento] = useState(0), [deIdentidad, setDeIdentidad] = useState<FormErrors>({});
  const [editando, setEditando] = useState(false), identidad = useRef<IdentificationHandle>(null), pasos = usePasos<Captura>(ETAPAS, envio.retenido), revision = pasos.captura;
  const errores = useSeleccion(formulario, estado => estado.errores);
  const archivos = adjuntos ?? archivosIniciales, bloqueado = ocupado || envio.ocupado || envio.retenido;
  const contexto = useMemo(() => ({ formulario, obligatorios, largo, bloqueado }), [formulario, bloqueado]);

  function irAlCampo(id: string) { pasos.ir(etapaDe(id)); requestAnimationFrame(() => enfocarCampo(id)); }
  function problemas(filtro: (campo: string) => boolean): FormErrors {
    const { valores, errores: vigentes } = formulario.leer(), pendientes: FormErrors = { ...validateNna(valores, true), ...(vigentes['nna-files'] ? { 'nna-files': vigentes['nna-files'] } : {}) };
    return Object.fromEntries(Object.entries(pendientes).filter(([campo]) => filtro(campo)));
  }
  async function ejecutar(accion: () => Promise<void>) {
    if (ocupado) return;
    setOcupado(true); setFallo('');
    try { await accion(); } catch { setFallo('No pudimos revisar tu comunicación. Inténtalo nuevamente.'); } finally { setOcupado(false); setIntento(n => n + 1); }
  }
  const continuar = () => ejecutar(async () => {
    if (pasos.actual === 'sobre-ti' && !journey) { setFallo('Todavía estamos preparando esta parte. Espera un momento y vuelve a intentarlo.'); return; }
    const faltan = problemas(campo => etapaDe(campo) === pasos.actual);
    formulario.informar(faltan);
    // La identificación se valida igual entre etapas, sin reenviar una declaración idéntica a la ya confirmada.
    if (pasos.actual === 'sobre-ti' && !await identidad.current?.save({ reuse: true })) return;
    if (!Object.keys(faltan).length) pasos.ir(ETAPAS[pasos.indice + 1]);
  });
  const revisar = () => ejecutar(async () => {
    const faltan = { ...problemas(() => true), ...(cargando ? { 'nna-files': 'Hay archivos que aún no terminan de cargarse. Espera, reintenta o quítalos.' } : {}) };
    formulario.informar(faltan);
    const primero = Object.keys(faltan).sort((a, b) => ETAPAS.indexOf(etapaDe(a)) - ETAPAS.indexOf(etapaDe(b)))[0];
    if (primero && etapaDe(primero) !== 'sobre-ti') { pasos.ir(etapaDe(primero)); return; }
    if (!journey) throw new Error('Recorrido sin abrir');
    const identity = await identidad.current?.save();
    if (!identity || primero) { pasos.ir('sobre-ti'); return; }
    setEditando(false); pasos.presentar({ campos: nnaValues(formulario.leer().valores), identity, attachments: archivos });
  });
  /** Desde la revisión se corrige una etapa y se vuelve directamente al resumen. */
  function ir(etapa: string) { if (pasos.actual === REVISION) { envio.limpiarError(); setEditando(true); } pasos.ir(etapa); }

  const etapas: Etapa[] = [{
    id: 'relato', corto: 'Lo que quieres contar', titulo: '¿Qué quieres contarnos?', bajada: 'Escribe con tus propias palabras. No necesitas conocer todos los detalles ni usar palabras especiales.',
    contenido: <div className="grupo">
      <CampoRelato id="nna-story" etiqueta="Cuéntanos qué pasó o cómo podemos ayudarte" ayuda="Puedes decir qué ocurrió, cuándo, quiénes estaban o qué necesitas. No tienes que responder todo eso." filas={8} hoja />
      <Aviso tono="urgente"><p><strong>Si estás en peligro ahora, llama al <a className="telefono" href="tel:133">133</a> o al <a className="telefono" href="tel:147">147</a>.</strong> Son gratis y contestan a cualquier hora.</p></Aviso>
      {journey && port ? <Adjuntos id="nna-files" multimedia={multimedia} recorrido={journey.id} port={port} archivos={archivos} disabled={bloqueado} error={errores['nna-files'] || ''} onArchivos={setAdjuntos} onOcupado={setCargando} onError={mensaje => formulario.avisar('nna-files', mensaje)} /> : <div className="adjuntos-espera" aria-hidden="true" />}
      <details className="desplegable"><summary><Icono nombre="mas" />¿Compartes este teléfono o computador?</summary><p>Lo que escribes no queda guardado aquí. Si alguien se acerca, toca «Salir rápido»: cierra tu sesión y abre otro sitio. Tendrías que empezar de nuevo, y la visita puede seguir en el historial del navegador.</p></details>
    </div>,
  }, {
    id: 'sobre-ti', corto: 'Sobre ti', titulo: 'Cuéntanos sobre ti', bajada: 'Necesitamos tu primer nombre, tu primer apellido y tu región. Puedes pedir ayuda a alguien de confianza, si quieres.',
    contenido: <>
      <div className="grupo">
        {journey ? <IdentificationControls journey={journey} session={session} nna identityRef={identidad} onDerived={onDerived} onErrores={setDeIdentidad} /> : <p className="estado" role="status"><span className="girando" aria-hidden="true" />Estamos preparando esta parte…</p>}
        <CamposTerritorio region="nna-region" comuna="nna-commune" etiquetaRegion="¿En qué región vives?" />
      </div>
      <div className="grupo"><div className="grupo-titulo"><h3>¿Cómo te gustaría que te llamemos?</h3><p>Queremos dirigirnos a ti de una forma que te haga sentir a gusto.</p></div><CamposTrato prefijo="nna" /></div>
    </>,
  }, {
    id: 'contacto', corto: 'Cómo contactarte', titulo: '¿Cómo podemos contactarte?', bajada: 'Elige la forma que te resulte más cómoda y segura.',
    contenido: <div className="grupo">
      <CampoOpciones id="nna-primary-method" leyenda="Una forma segura de comunicarnos contigo" alternativas={[
        { valor: 'celular', titulo: 'Celular', icono: 'telefono' }, { valor: 'email', titulo: 'Correo electrónico', icono: 'correo' }, { valor: 'social', titulo: 'Red social', icono: 'arroba' },
        { valor: 'unsafe', titulo: 'No tengo una forma segura de contacto', detalle: 'Igual puedes enviarnos tu mensaje.', icono: 'resguardo' }]} />
      <Medio prefijo="nna-primary" />
      <Si cumple={v => v('nna-primary-method') === 'unsafe'}><Aviso><p>Puedes dejar tu comunicación. Si no indicas un medio seguro, podría no ser posible contactarte.</p></Aviso></Si>
      <Si cumple={v => !!v('nna-primary-method') && v('nna-primary-method') !== 'unsafe'}>
        <CampoSelector id="nna-safe" etiqueta="¿Es seguro que te contactemos por ese medio?" ayuda="Dinos si necesitas alguna precaución."><option value="">Prefiero no indicarlo</option><option value="yes">Sí</option><option value="unsure">No estoy seguro o segura</option><option value="no">No, necesito acordar otra forma</option></CampoSelector>
      </Si>
      <CampoTexto id="nna-contact-instructions" etiqueta="¿Hay algo que debamos considerar al contactarte?" placeholder="Ej.: un horario o una precaución importante" />
      <CampoCasilla id="nna-extra-contact">Quiero agregar otra forma de contacto (opcional)</CampoCasilla>
      <Si cumple={v => v('nna-extra-contact') === 'true'}>
        <CampoOpciones id="nna-secondary-method" leyenda="Otra forma de contacto" enLinea alternativas={[{ valor: 'celular', titulo: 'Celular' }, { valor: 'email', titulo: 'Correo electrónico' }, { valor: 'social', titulo: 'Red social' }]} />
        <Medio prefijo="nna-secondary" />
      </Si>
    </div>,
  }];
  return <Contexto value={contexto}>
    <Asistente nombre="Formulario para niños, niñas y adolescentes" etapas={etapas} actual={pasos.actual} previo={previo} ocupado={ocupado} detenido={envio.retenido} desdeRevision={editando}
      errores={<><ResumenErrores errores={intento ? { ...deIdentidad, ...errores } : errores} intento={intento} alElegir={irAlCampo} />{fallo && <Aviso tono="error"><p>{fallo}</p></Aviso>}</>}
      onContinuar={() => { void continuar(); }} onRevisar={() => { void revisar(); }} onVolver={pasos.volver} onIr={ir}
      revision={revision && <Revision secciones={nnaSections(revision)} correcciones={correcciones} onCambiar={ir} ocupado={envio.ocupado} retenido={envio.retenido} error={envio.error} onVolver={pasos.volver} onComprobar={() => { void envio.comprobar(); }}
        onEnviar={() => { void envio.enviar({ campos: revision.campos, personas: [], instituciones: [], adjuntos: revision.attachments.map(f => f.id) } satisfies CompleteCapture); }} />} />
  </Contexto>;
}
