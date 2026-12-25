import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Session } from '../api';
import { Aviso } from '../ui/Aviso';
import { MensajeError } from '../ui/Campo';
import { Icono } from '../ui/Icono';
import { Adjuntos } from './Adjuntos';
import { AdultPersonCard } from './AdultPersonCard';
import { activeCards, adultCapture, adultMaxLength, adultRequired, groupFields, groupIndexes, requestDate, validateAdult, validateCards } from './adultRules';
import type { AdultCapture, AdultPersonCard as Card } from './adultRules';
import { resetPerson } from './api';
import type { IdentityView, Journey } from './api';
import { Asistente, REVISION, ResumenErrores, enfocarCampo, usePasos } from './Asistente';
import type { Etapa } from './Asistente';
import { CampoCasilla, CampoCelular, CampoCorreo, CampoOpciones, CampoRelato, CampoSelector, CampoTexto, CamposTerritorio, CamposTrato, Si } from './campos';
import { Contexto, crearFormulario, useCampo, useSeleccion } from './estado';
import type { Formulario } from './estado';
import { IdentificationControls } from './IdentificationControls';
import type { IdentificationHandle } from './IdentificationControls';
import type { FormErrors, FormValues } from './nnaRules';
import type { PersonIdentityHandle, RelatedRole } from './PersonIdentity';
import { adultSections } from './reviewModel';
import type { SummarySection } from './reviewModel';
import { Revision } from './Revision';
import type { Attachment, AttachmentPort } from './submission';
import type { useEnvio } from './useEnvio';

type IdEtapa = 'motivo' | 'detalles' | 'personas' | 'datos';
interface Captura { capture: AdultCapture; presenter: IdentityView; people: ReadonlyMap<string, IdentityView>; files: Attachment[] }

function etapaDe(campo: string): IdEtapa {
  if (['motivo', 'tema', 'consulta-confirmada', 'stats-confirm'].includes(campo)) return 'motivo';
  if (/^(adult-|email$|telefono$|contacto$)/.test(campo)) return 'datos';
  return /^(afectad|grupo-|senalado-|relacionado-|identifica-)/.test(campo) ? 'personas' : 'detalles';
}
/** Dónde se corrige cada sección del resumen; algunas reúnen respuestas de dos etapas. */
function correcciones({ title, rows }: SummarySection): [string, string?][] {
  const hechos = rows.some(fila => /^(hechos|promocion|lugar)/.test(fila.key));
  if (title === 'Ubicación') return hechos ? [['detalles', 'lugar'], ['datos', 'domicilio']] : [['datos']];
  if (title === 'Comunicación') return [['motivo', 'motivo'], ['detalles', 'detalles']];
  if (title === 'Identificación' || title === 'Contacto') return [['datos']];
  return title === 'Relato' || title === 'Archivos adjuntos' ? [['detalles']] : [['personas']];
}
const conGrupos = (valores: FormValues) => !!valores['afectados-modalidad'] && valores['afectados-modalidad'] !== 'individual';
const obligatorios = (valores: FormValues) => [...adultRequired(valores), ...(valores.motivo === 'vulneracion' && conGrupos(valores) ? groupIndexes(valores).flatMap(n => [`grupo-nna-${n}-nombre`, `grupo-nna-${n}-descripcion`]) : [])];
const largo = (id: string) => /^grupo-nna-.*-cantidad$/.test(id) ? 6 : adultMaxLength(id);
/** Consecuencias entre campos: comunas dependientes, confirmaciones que caducan y región sugerida para la actividad. */
function crearFormularioAdulto(): Formulario {
  let regionElegida = false;
  return crearFormulario((id, valor, previos) => {
    const cambios: Record<string, string> = {};
    if (id.endsWith('-region')) cambios[id.replace('-region', id.startsWith('grupo-nna-') ? '-comuna' : '-commune')] = '';
    if (id === 'tema') cambios['stats-confirm'] = 'false';
    if (id === 'afectados-modalidad' && valor !== 'individual' && !groupIndexes(previos).length) for (const campo of groupFields) cambios[`grupo-nna-1-${campo}`] = '';
    if (id === 'promocion-region') regionElegida = true;
    if (!regionElegida && (id === 'motivo' && valor === 'promocion' || id === 'adult-region' && previos.motivo === 'promocion')) {
      cambios['promocion-region'] = id === 'adult-region' ? valor : previos['adult-region'] || ''; cambios['promocion-commune'] = '';
    }
    return cambios;
  }, id => id === 'email' || id === 'telefono' ? ['contacto'] : []);
}
const PREFIJOS: Record<RelatedRole, string> = { AFECTADO_NNA: 'afectado', ADULTO_RELACIONADO: 'relacionado', PERSONA_SENALADA: 'senalado' };
interface Tarjetas { cards: Card[]; secuencia: Record<RelatedRole, number> }
const llenas = ({ cards, secuencia }: Tarjetas, role: RelatedRole) => cards.length >= 29 || secuencia[role] >= 99;
/** Los identificadores no se reutilizan aunque se quite una tarjeta. */
function agregar(estado: Tarjetas, role: RelatedRole): Tarjetas {
  if (llenas(estado, role)) return estado;
  const numero = estado.secuencia[role] + 1;
  return { secuencia: { ...estado.secuencia, [role]: numero }, cards: [...estado.cards, { id: `${PREFIJOS[role]}-${numero}`, role, ...(role === 'PERSONA_SENALADA' ? { kind: 'persona' as const } : {}), detalles: {} }] };
}

const opciones = (vacia: string, valores: readonly string[]) => <><option value="">{vacia}</option>{valores.map(valor => <option key={valor}>{valor}</option>)}</>;
const es = (campo: string, ...valores: string[]) => (v: (id: string) => string) => valores.includes(v(campo));
const externo = <>{' '}<span className="solo-lectores">(se abre en otra pestaña)</span></>;

function Motivo() {
  return <div className="grupo">
    <CampoOpciones id="motivo" leyenda={<span className="solo-lectores">Motivo de tu contacto</span>} grande alternativas={[
      { valor: 'vulneracion', titulo: 'Informar una vulneración de derechos', detalle: 'Hechos que podrían afectar los derechos de un niño, niña o adolescente.' },
      { valor: 'consulta', titulo: 'Realizar una consulta', detalle: 'Orientación, información institucional, entrevistas o estadísticas.' },
      { valor: 'promocion', titulo: 'Solicitar una actividad de Promoción y Difusión', detalle: 'Charlas, talleres o capacitaciones para tu comunidad u organización.' }]} />
    <Si cumple={es('motivo', 'consulta')}>
      <CampoOpciones id="tema" leyenda="¿Qué necesitas consultar?" ayuda="Algunos temas tienen su propio canal oficial." alternativas={[
        { valor: 'general', titulo: 'Otra consulta u orientación', detalle: 'Si tu consulta no corresponde a las demás alternativas, podrás describirla en el formulario.' },
        { valor: 'entrevista', titulo: 'Solicitar una entrevista', detalle: 'Podrás contar el motivo de tu solicitud y si eres estudiante, independiente, prensa u otro perfil.' },
        { valor: 'estadisticas', titulo: 'Estudios, publicaciones o estadísticas de niñez', detalle: 'Consulta primero el Observatorio, los estudios y el Informe Anual. Si falta información, podrás explicarlo.' },
        { valor: 'empleo', titulo: 'Oportunidades laborales', detalle: 'Las convocatorias y postulaciones están en Empleos Públicos.' }]} />
      <Si cumple={es('tema', 'empleo')}><Aviso><p><strong>Las postulaciones laborales se realizan en Empleos Públicos.</strong> El portal del Servicio Civil gestiona las ofertas; no se reciben por este formulario.</p><p><a href="https://www.empleospublicos.cl/" rel="noopener noreferrer" target="_blank">Ir a Empleos Públicos{externo}</a></p></Aviso></Si>
      <Si cumple={es('tema', 'estadisticas')}>
        <div><p className="etiqueta">Revisa primero estas fuentes</p><ul className="recursos">
          {[['https://observatorio.defensorianinez.cl/', 'Observatorio de Derechos', 'Indicadores, visualizaciones y publicaciones'], ['https://www.defensorianinez.cl/informe-anual/', 'Informe Anual', 'Balance institucional y situación de derechos'], ['https://www.defensorianinez.cl/home-adulto/estudios-y-estadisticas/', 'Estudios', 'Investigaciones, estudios y encuestas']]
            .map(([url, nombre, detalle]) => <li key={url}><a href={url} rel="noopener noreferrer" target="_blank"><strong>{nombre}{externo}</strong><span>{detalle}</span></a></li>)}
        </ul></div>
        <CampoCasilla id="stats-confirm">Ya revisé el material disponible y necesito información que no encontré.</CampoCasilla>
      </Si>
      <Si cumple={es('tema', 'general', 'entrevista', 'estadisticas')}><CampoCasilla id="consulta-confirmada">Leí esta orientación y comprendo cuál es el canal adecuado para mi solicitud.</CampoCasilla></Si>
    </Si>
  </div>;
}

function Detalles({ adjuntos }: { adjuntos: ReactNode }) {
  return <>
    <Si cumple={es('motivo', 'vulneracion')}><div className="grupo">
      <CampoOpciones id="riesgo" leyenda="¿Hay algún niño, niña o adolescente en riesgo inminente?" enLinea alternativas={[{ valor: 'si', titulo: 'Sí' }, { valor: 'no', titulo: 'No' }]} />
      <Si cumple={es('riesgo', 'si')}><Aviso tono="urgente" anunciar><p><strong>Llama ahora al <a className="telefono" href="tel:133">133</a> (Carabineros) o al <a className="telefono" href="tel:147">147</a> (Fono Niños).</strong> Este formulario no reemplaza la atención urgente.</p></Aviso></Si>
      <CampoRelato id="relato" etiqueta="Cuéntanos con tus propias palabras" ayuda="Describe qué ocurre o qué necesitas, con el detalle que puedas." filas={8} hoja />
      <CampoSelector id="relacion" etiqueta="¿Cuál es tu relación con el niño, niña o adolescente?">
        <option value="">Selecciona una opción</option><option value="madre">Madre</option><option value="padre">Padre</option><option value="cuidador">Cuidador o cuidadora</option><option value="otro-familiar">Otro familiar</option><option value="docente">Docente o profesional educativo</option>
        <option value="salud">Profesional de salud</option><option value="testigo">Persona testigo</option><option value="organizacion">Representante de una organización</option><option value="otro">Otra persona con vínculo</option>
      </CampoSelector>
      <Si cumple={es('relacion', 'otro-familiar')}><CampoSelector id="relacion-familiar" etiqueta="¿Qué parentesco tienes?">{opciones('Selecciona el parentesco', ['Abuela o abuelo', 'Tía o tío', 'Hermana o hermano', 'Prima o primo', 'Madrastra o padrastro', 'Madrina o padrino', 'Otro parentesco familiar'])}</CampoSelector></Si>
      <CamposTerritorio region="hechos-region" comuna="hechos-commune" etiquetaRegion="Región donde ocurre u ocurrió" etiquetaComuna="Comuna de los hechos" />
      <CampoTexto id="lugar" etiqueta="Dirección, lugar o referencia" placeholder="Ej.: sector, establecimiento o dirección aproximada" />
    </div></Si>
    <Si cumple={es('motivo', 'consulta')}><div className="grupo">
      <Si cumple={es('tema', 'general')}><CampoRelato id="consulta-general-detalle" etiqueta="¿Qué necesitas consultar?" ayuda="Cuéntanos qué información u orientación necesitas. La Defensoría definirá el canal de respuesta." filas={8} hoja /></Si>
      <Si cumple={es('tema', 'entrevista')}>
        <CampoRelato id="entrevista-motivo" etiqueta="¿Qué te gustaría tratar en la entrevista?" filas={6} hoja />
        <CampoSelector id="entrevista-rol" etiqueta="¿Desde qué ámbito realizas la solicitud?"><option value="">Selecciona una opción</option><option value="estudiante">Estudiante</option><option value="independiente">Persona independiente / a título personal</option><option value="prensa">Prensa o medio de comunicación</option><option value="otro">Otro</option></CampoSelector>
        <Si cumple={es('entrevista-rol', 'otro')}><CampoTexto id="entrevista-rol-otro" etiqueta="¿Desde qué otro ámbito solicitas la entrevista?" placeholder="A quién representas o tu vínculo" /></Si>
        <Si cumple={es('entrevista-rol', 'prensa', 'estudiante')}><CampoTexto id="entrevista-entidad" etiqueta="Institución o medio" /></Si>
        <Aviso><p>Enviar la solicitud no agenda la entrevista: la Defensoría la evaluará.</p></Aviso>
      </Si>
      <Si cumple={es('tema', 'estadisticas')}>
        <CampoRelato id="stats-descripcion" etiqueta="¿Qué información necesitas?" ayuda="Por ejemplo: tema, publicación, período o dato específico que no encontraste." filas={6} hoja />
        <div className="pareja"><CampoTexto id="stats-periodo" etiqueta="Período de interés" placeholder="Ej.: 2023 a 2025" /><CampoTexto id="stats-desglose" etiqueta="Desglose que necesitas" placeholder="Ej.: por región y edad" /></div>
      </Si>
      <Si cumple={es('tema', 'general', 'entrevista')}><details className="desplegable"><summary><Icono nombre="mas" />Agregar algo más a tu mensaje</summary><CampoRelato id="relato" etiqueta="Cuéntanos con tus propias palabras" filas={5} /></details></Si>
    </div></Si>
    <Si cumple={es('motivo', 'promocion')}><div className="grupo">
      <CampoSelector id="actividad" etiqueta="¿Qué actividad te interesa?">{opciones('Selecciona una actividad', ['Charla', 'Taller', 'Capacitación', 'Otra actividad'])}</CampoSelector>
      <CampoTexto id="publico" etiqueta="¿A quién estaría dirigida?" placeholder="Ej.: comunidad educativa, familias, docentes" />
      <CampoRelato id="relato" etiqueta="Cuéntanos qué necesitas" ayuda="Describe el objetivo de la actividad y lo que esperas de ella." filas={6} hoja />
      <CampoOpciones id="organizacion" leyenda="¿Representas a una institución, persona jurídica u ONG?" enLinea alternativas={[{ valor: 'si', titulo: 'Sí' }, { valor: 'no', titulo: 'No' }]} />
      <Si cumple={es('organizacion', 'si')}>
        <CampoSelector id="tipo-organizacion" etiqueta="Tipo de entidad">{opciones('Selecciona un tipo', ['ONG o fundación', 'Establecimiento educacional', 'Servicio u organismo público', 'Empresa u otra persona jurídica', 'Otra organización'])}</CampoSelector>
        <CampoTexto id="nombre-organizacion" etiqueta="Nombre de la organización" />
      </Si>
      <CamposTerritorio region="promocion-region" comuna="promocion-commune" etiquetaRegion="Región de la actividad" etiquetaComuna="Comuna de la actividad" />
      <CampoTexto id="fecha-actividad" etiqueta="Fecha tentativa" opcional="si la tienes" type="date" min={requestDate()} />
    </div></Si>
    <div className="grupo">{adjuntos}</div>
  </>;
}

/** Contexto colectivo declarado: no crea personas ni consultas registrales. */
function Grupo({ indice, disabled, onQuitar }: { indice: string; disabled: boolean; onQuitar: () => void }) {
  const p = `grupo-nna-${indice}`;
  return <section className="persona" data-rol="GRUPO" id={p} aria-label={`Grupo ${indice}`}>
    <div className="persona-titulo"><h4>Grupo {indice}</h4><button type="button" className="boton boton-texto" disabled={disabled} onClick={onQuitar}>Quitar grupo</button></div>
    <CampoTexto id={`${p}-nombre`} etiqueta="Nombre o referencia del grupo" ayuda="Por ejemplo, un curso o un grupo scout. No ingreses listas de nombres." />
    <CampoRelato id={`${p}-descripcion`} etiqueta="Antecedentes para contextualizar al grupo" filas={3} />
    <div className="pareja"><CampoTexto id={`${p}-cantidad`} etiqueta="Cantidad aproximada" inputMode="numeric" /><CampoTexto id={`${p}-edades`} etiqueta="Edades o tramo aproximado" /></div>
    <CamposTerritorio region={`${p}-region`} comuna={`${p}-comuna`} etiquetaRegion="Región del grupo" etiquetaComuna="Comuna del grupo" opcionalRegion="si la sabes" />
  </section>;
}

/** Basta un medio, y se dice antes de escribir: marcar ambos como opcionales o como obligatorios sería falso. */
function Contacto() {
  const { error } = useCampo('contacto');
  return <div className="grupo" id="contacto" role="group" aria-labelledby="contacto-titulo" aria-describedby={`contacto-ayuda${error ? ' contacto-error' : ''}`}>
    <div className="grupo-titulo"><h3 id="contacto-titulo">¿Cómo te contactamos?</h3><p id="contacto-ayuda">Necesitamos al menos uno: tu correo electrónico o tu celular.</p></div>
    <MensajeError id="contacto-error">{error}</MensajeError>
    <CampoCorreo id="email" etiqueta="Correo electrónico" alternativo falta={!!error} /><CampoCelular id="telefono" etiqueta="Celular" alternativo falta={!!error} />
  </div>;
}

interface Props {
  journey: Journey; session: Session | null; multimedia: boolean; port: AttachmentPort; archivosIniciales: Attachment[]; previo?: ReactNode; envio: ReturnType<typeof useEnvio>;
}
/** Recorrido adulto: motivo, detalles, personas involucradas (solo vulneraciones) y datos de quien escribe. */
export function AdultFlow({ journey, session, multimedia, port, archivosIniciales, previo, envio }: Props) {
  const [formulario] = useState(crearFormularioAdulto), [tarjetas, setTarjetas] = useState<Tarjetas>({ cards: [], secuencia: { AFECTADO_NNA: 0, ADULTO_RELACIONADO: 0, PERSONA_SENALADA: 0 } });
  const [archivos, setArchivos] = useState(archivosIniciales), [cargando, setCargando] = useState(false), [ocupado, setOcupado] = useState(false), [fallo, setFallo] = useState(''), [editando, setEditando] = useState(false), [intento, setIntento] = useState(0), [deIdentidad, setDeIdentidad] = useState<FormErrors>({});
  const identidad = useRef<IdentificationHandle>(null), personas = useRef(new Map<string, PersonIdentityHandle>()), { cards } = tarjetas;
  const motivo = useSeleccion(formulario, e => e.valores.motivo || ''), tema = useSeleccion(formulario, e => e.valores.tema || ''), modalidad = useSeleccion(formulario, e => e.valores['afectados-modalidad'] || 'individual');
  const senala = useSeleccion(formulario, e => e.valores['identifica-responsables'] === 'true'), grupos = useSeleccion(formulario, e => groupIndexes(e.valores).join('')), errores = useSeleccion(formulario, e => e.errores);
  const ids = useMemo<IdEtapa[]>(() => motivo === 'vulneracion' ? ['motivo', 'detalles', 'personas', 'datos'] : ['motivo', 'detalles', 'datos'], [motivo]);
  const pasos = usePasos<Captura>(ids, envio.retenido), revision = pasos.captura, bloqueado = ocupado || envio.ocupado || envio.retenido;
  const contexto = useMemo(() => ({ formulario, obligatorios, largo, bloqueado }), [formulario, bloqueado]);
  useEffect(() => { if (motivo === 'vulneracion') setTarjetas(old => old.cards.some(c => c.role === 'AFECTADO_NNA') ? old : agregar(old, 'AFECTADO_NNA')); }, [motivo]);
  useEffect(() => { if (senala) setTarjetas(old => old.cards.some(c => c.role === 'PERSONA_SENALADA') ? old : agregar(old, 'PERSONA_SENALADA')); }, [senala]);

  function sumar(role: RelatedRole) {
    if (llenas(tarjetas, role)) setFallo('Has alcanzado el límite de personas de este recorrido. Continúa con las tarjetas existentes.'); else setTarjetas(old => agregar(old, role));
  }
  const actualizar = (id: string, cambio: Partial<Card>) => {
    setTarjetas(old => ({ ...old, cards: old.cards.map(c => c.id === id ? { ...c, ...cambio } : c) }));
    if (formulario.leer().errores[id]) formulario.avisar(id, '');
  };
  async function ejecutar(accion: () => Promise<void>, mensaje = 'No pudimos revisar tu comunicación. Inténtalo nuevamente.') {
    if (ocupado) return;
    setOcupado(true); setFallo('');
    try { await accion(); } catch { setFallo(mensaje); } finally { setOcupado(false); setIntento(n => n + 1); }
  }
  const quitar = (card: Card) => ejecutar(async () => {
    await resetPerson(journey.id, card.id); personas.current.delete(card.id);
    setTarjetas(old => ({ ...old, cards: old.cards.filter(c => c.id !== card.id) }));
  }, 'No pudimos quitar esta persona. Sus datos se conservaron; vuelve a intentarlo.');

  /** Guarda en el servidor a las demás personas y devuelve su proyección pública, o nulo si una necesita corrección. */
  async function guardarPersonas(reuse: boolean): Promise<Map<string, IdentityView> | null> {
    const vistas = new Map<string, IdentityView>(); let completas = true;
    for (const card of activeCards(formulario.leer().valores, cards)) {
      if (card.role === 'PERSONA_SENALADA' && card.kind === 'institucion') continue;
      const vista = await personas.current.get(card.id)?.save({ reuse });
      if (vista) vistas.set(card.id, vista); else completas = false;
    }
    return completas ? vistas : null;
  }
  const problemas = (): FormErrors => {
    const { valores, errores: vigentes } = formulario.leer();
    return { ...validateAdult(valores), ...(vigentes.adjuntos ? { adjuntos: vigentes.adjuntos } : {}), ...(cargando ? { adjuntos: 'Hay archivos que aún no terminan de cargarse. Espera, reintenta o quítalos.' } : {}) };
  };
  const primeraCon = (faltan: FormErrors) => ids.find(etapa => Object.keys(faltan).some(campo => etapaDe(campo) === etapa));
  const continuar = () => ejecutar(async () => {
    const faltan: FormErrors = Object.fromEntries(Object.entries(problemas()).filter(([campo, mensaje]) => etapaDe(campo) === pasos.actual && !mensaje.startsWith('Hay archivos')));
    if (pasos.actual === 'personas') { const vistas = await guardarPersonas(true); if (!vistas) { formulario.informar(faltan); return; } Object.assign(faltan, validateCards(formulario.leer().valores, cards, vistas)); }
    formulario.informar(faltan);
    if (!Object.keys(faltan).length) pasos.ir(ids[pasos.indice + 1]);
  });
  const revisar = () => ejecutar(async () => {
    const faltan = problemas(), antes = primeraCon(faltan);
    if (antes && antes !== 'datos') { formulario.informar(faltan); pasos.ir(antes); return; }
    const vistas = await guardarPersonas(false);
    if (!vistas) { formulario.informar(faltan); pasos.ir('personas'); return; }
    const { valores } = formulario.leer();
    Object.assign(faltan, validateCards(valores, cards, vistas)); formulario.informar(faltan);
    const presenter = await identidad.current?.save(), pendiente = primeraCon(faltan) ?? (presenter ? null : 'datos');
    if (pendiente || !presenter) { pasos.ir(pendiente ?? 'datos'); return; }
    setEditando(false); pasos.presentar({ capture: adultCapture(valores, cards, archivos.map(f => f.id)), presenter, people: vistas, files: archivos });
  });
  function ir(etapa: string) { if (pasos.actual === REVISION) { envio.limpiarError(); setEditando(true); } pasos.ir(etapa); }
  function agregarGrupo() {
    const libre = ['1', '2', '3', '4', '5'].find(n => !grupos.includes(n));
    if (libre) formulario.transformar(valores => ({ ...valores, ...Object.fromEntries(groupFields.map(campo => [`grupo-nna-${libre}-${campo}`, ''])) }));
  }
  const quitarGrupo = (n: string) => formulario.transformar(valores => Object.fromEntries(Object.entries(valores).filter(([campo]) => !campo.startsWith(`grupo-nna-${n}-`))));
  const lista = (role: RelatedRole) => {
    const propias = cards.filter(c => c.role === role);
    return <div className="lista-personas">{propias.map((card, i) => <AdultPersonCard key={card.id} card={card} journey={journey.id} position={i + 1} canRemove={role === 'ADULTO_RELACIONADO' || propias.length > 1} disabled={bloqueado} error={errores[card.id]}
      identityRef={handle => { if (handle) personas.current.set(card.id, handle); else personas.current.delete(card.id); }} onRemove={() => { void quitar(card); }} onKind={kind => actualizar(card.id, { kind })} onChange={detalles => actualizar(card.id, { detalles })} />)}</div>;
  };
  const sumarBoton = (role: RelatedRole, texto: string) => <div><button type="button" className="boton boton-secundario boton-chico" disabled={bloqueado} onClick={() => sumar(role)}><Icono nombre="mas" />{texto}</button></div>;

  const etapas: Etapa[] = [
    { id: 'motivo', corto: 'Motivo', titulo: '¿En qué podemos ayudarte?', bajada: 'Así te mostraremos solo las preguntas que correspondan.', contenido: <Motivo /> },
    { id: 'detalles', corto: 'Tu comunicación', titulo: motivo === 'vulneracion' ? 'Cuéntanos qué está pasando' : motivo === 'promocion' ? 'Cuéntanos sobre la actividad' : 'Cuéntanos qué necesitas',
      contenido: <Detalles adjuntos={<Adjuntos id="adjuntos" multimedia={multimedia} recorrido={journey.id} port={port} archivos={archivos} disabled={bloqueado} error={errores.adjuntos || ''} onArchivos={setArchivos} onOcupado={setCargando} onError={mensaje => formulario.avisar('adjuntos', mensaje)} />} /> },
    ...(motivo === 'vulneracion' ? [{ id: 'personas', corto: 'Personas involucradas', titulo: '¿Quiénes están involucrados?', bajada: 'Agrega solo lo que sepas. Nadie espera que tengas todos los datos.', contenido: <>
      <div className="grupo" id="afectados-list" tabIndex={-1}>
        <div className="grupo-titulo"><h3>Niños, niñas y adolescentes afectados</h3></div>
        <CampoOpciones id="afectados-modalidad" leyenda="¿Cómo quieres registrarlos?" defecto="individual" enLinea alternativas={[{ valor: 'individual', titulo: 'Individualmente' }, { valor: 'grupal', titulo: 'Como grupo' }, { valor: 'mixta', titulo: 'Personas y grupos' }]} />
        <div className="aparece" hidden={modalidad === 'grupal'}>{lista('AFECTADO_NNA')}{sumarBoton('AFECTADO_NNA', 'Agregar otro niño, niña o adolescente')}</div>
        {modalidad !== 'individual' && <div className="aparece" id="afectados-grupos" tabIndex={-1}>{[...grupos].map(n => <Grupo key={n} indice={n} disabled={bloqueado} onQuitar={() => quitarGrupo(n)} />)}
          <div><button type="button" className="boton boton-secundario boton-chico" disabled={bloqueado || grupos.length >= 5} onClick={agregarGrupo}><Icono nombre="mas" />Agregar otro grupo</button></div></div>}
      </div>
      <div className="grupo">
        <div className="grupo-titulo"><h3>Personas o instituciones señaladas en los hechos</h3><p>Registra solo lo que sepas, sin presumir responsabilidades.</p></div>
        <CampoCasilla id="identifica-responsables">Puedo identificar a una persona o institución posiblemente vinculada con los hechos.</CampoCasilla>
        <div className="aparece" hidden={!senala}>{lista('PERSONA_SENALADA')}{sumarBoton('PERSONA_SENALADA', 'Agregar otra persona o institución')}</div>
      </div>
      <div className="grupo">
        <div className="grupo-titulo"><h3>Otras personas adultas relacionadas</h3><p>Opcional: familiares, representantes, testigos u otros contactos relevantes.</p></div>
        {lista('ADULTO_RELACIONADO')}{sumarBoton('ADULTO_RELACIONADO', 'Agregar persona adulta')}
      </div>
    </> }] : []),
    { id: 'datos', corto: 'Tus datos', titulo: 'Tus datos', bajada: 'Te pediremos solo los que falten.', contenido: <>
      <div className="grupo"><IdentificationControls journey={journey} session={session} identityRef={identidad} onErrores={setDeIdentidad} /></div>
      <div className="grupo"><div className="grupo-titulo"><h3>¿Cómo prefieres que te llamemos?</h3><p>Opcional. No cambia tus datos de identificación.</p></div><CamposTrato prefijo="adult" /></div>
      <Contacto />
      <div className="grupo"><div className="grupo-titulo"><h3>Dónde vives</h3><p>Nos ayuda a orientar tu comunicación.</p></div><CamposTerritorio region="adult-region" comuna="adult-commune" /><CampoTexto id="adult-address" etiqueta="Dirección" opcional="si corresponde" placeholder="Calle, número o una referencia" /></div>
      <Aviso icono="candado"><p><strong>Privacidad:</strong> usaremos tu información para gestionar tu comunicación, según el aviso que aceptaste al ingresar.</p></Aviso>
    </> },
  ];
  const identidadCu = session?.authenticated && session.identity ? { run: session.identity.run, nombres: session.identity.nombres, apellidos: session.identity.apellidos } : null;
  return <Contexto value={contexto}>
    <Asistente nombre="Formulario para personas adultas" etapas={etapas} actual={pasos.actual} previo={previo} ocupado={ocupado} detenido={envio.retenido || motivo === 'consulta' && tema === 'empleo'} desdeRevision={editando}
      errores={<><ResumenErrores errores={intento ? { ...deIdentidad, ...errores } : errores} intento={intento} alElegir={id => { pasos.ir(etapaDe(id)); requestAnimationFrame(() => enfocarCampo(id)); }} />{fallo && <Aviso tono="error"><p>{fallo}</p></Aviso>}</>}
      onContinuar={() => { void continuar(); }} onRevisar={() => { void revisar(); }} onVolver={pasos.volver} onIr={ir}
      revision={revision && <Revision correcciones={correcciones} onCambiar={ir} ocupado={envio.ocupado} retenido={envio.retenido} error={envio.error} onVolver={pasos.volver} onComprobar={() => { void envio.comprobar(); }}
        secciones={adultSections({ campos: revision.capture.campos, personas: revision.capture.personas, instituciones: revision.capture.instituciones, presenter: revision.presenter, authenticatedIdentity: revision.presenter.autenticada ? identidadCu : null, people: revision.people, files: revision.files })}
        onEnviar={() => { const fecha = validateAdult(revision.capture.campos)['fecha-actividad']; void envio.enviar(revision.capture, fecha && `${fecha} Vuelve al formulario para corregirla.`); }} />} />
  </Contexto>;
}
