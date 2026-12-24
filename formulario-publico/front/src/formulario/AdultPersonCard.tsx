import type { ReactNode, Ref } from 'react';
import { Campo, Casilla, MensajeError, Opciones } from '../ui/Campo';
import { ReadableSelect } from '../ui/ReadableSelect';
import type { AdultPersonCard as Card } from './adultRules';
import { PersonIdentity } from './PersonIdentity';
import type { PersonIdentityHandle } from './PersonIdentity';
import { RegionOptions } from './RegionOptions';
import { comunas } from './territorio';

const TIPOS_INSTITUCION = ['Establecimiento educativo', 'Organismo público', 'Empresa o entidad privada', 'Fundación u ONG', 'Otra institución'];
const RELACIONES = ['Familiar', 'Representante', 'Persona de contacto', 'Testigo', 'Otro adulto relacionado'];
const NOMBRES = { AFECTADO_NNA: ['Niño, niña o adolescente', 'Antecedentes del NNA'], ADULTO_RELACIONADO: ['Persona adulta', 'Persona adulta relacionada'], PERSONA_SENALADA: ['Persona o institución', 'Persona o institución'] } as const;
/** Tarjeta controlada de otra persona o institución; el contenedor conserva sus datos y confirma cualquier retiro en el servidor. */
export function AdultPersonCard({ card, journey, identityRef, error, disabled = false, position, canRemove = true, onChange, onKind, onRemove }: {
  card: Card; journey: string; identityRef?: Ref<PersonIdentityHandle>; error?: string; disabled?: boolean; position?: number; canRemove?: boolean;
  onChange: (details: Record<string, string>) => void; onKind: (kind: 'persona' | 'institucion') => void; onRemove: () => void;
}) {
  const afectado = card.role === 'AFECTADO_NNA', relacionado = card.role === 'ADULTO_RELACIONADO', prefix = afectado ? 'af' : relacionado ? 'ra' : 'sb', n = card.id.split('-').at(-1);
  const [titulo, region] = NOMBRES[card.role], valor = (key: string) => card.detalles[key] || '';
  const cambiar = (key: string, siguiente: string) => onChange({ ...card.detalles, [key]: siguiente, ...(key === 'region' ? { comuna: '' } : {}) });
  const texto = (key: string, etiqueta: string, { id = `${prefix}-${key}-${n}`, ayuda, obligatorio = false }: { id?: string; ayuda?: string; obligatorio?: boolean } = {}) =>
    <Campo id={id} etiqueta={etiqueta} opcional={!obligatorio} obligatorio={obligatorio} ayuda={ayuda}>{accesibles => <input {...accesibles} type="text" maxLength={500} autoComplete="off" value={valor(key)} disabled={disabled} onChange={evento => cambiar(key, evento.target.value)} />}</Campo>;
  const selector = (key: string, etiqueta: string, opciones: ReactNode, { id = `${prefix}-${key}-${n}`, opcional = true, inactivo = false }: { id?: string; opcional?: boolean | string; inactivo?: boolean } = {}) =>
    <Campo id={id} etiqueta={etiqueta} opcional={opcional}>{accesibles => <ReadableSelect {...accesibles} value={valor(key)} disabled={disabled || inactivo} onChange={evento => cambiar(key, evento.target.value)}>{opciones}</ReadableSelect>}</Campo>;
  const lista = (vacia: string, opciones: readonly string[]) => <><option value="">{vacia}</option>{opciones.map(opcion => <option key={opcion}>{opcion}</option>)}</>;
  const territorio = <div className="pareja">
    {selector('region', 'Región', <RegionOptions />, { opcional: afectado ? 'si la sabes' : true })}
    {selector('comuna', 'Comuna', lista(valor('region') ? 'Selecciona una comuna' : 'Primero elige la región', comunas[valor('region')] || []), { id: `${prefix}-commune-${n}`, inactivo: !valor('region') })}
  </div>;
  return <section className="persona" data-rol={card.role} id={card.id} tabIndex={-1} aria-label={`${region} ${position ?? n}`}>
    <div className="persona-titulo"><h4>{titulo} {position ?? n}</h4><button type="button" className="boton boton-texto" disabled={disabled} hidden={!canRemove} onClick={onRemove}>Quitar</button></div>
    {relacionado && selector('relacion', 'Relación con la comunicación', lista('Selecciona una opción', RELACIONES), { id: `ra-relationship-${n}` })}
    {card.role === 'PERSONA_SENALADA' && <Opciones id={`sb-kind-${n}`} leyenda="¿A quién puedes identificar?" enLinea disabled={disabled} valor={card.kind || 'persona'} onElegir={kind => onKind(kind as 'persona' | 'institucion')}
      alternativas={[{ valor: 'persona', titulo: 'Persona' }, { valor: 'institucion', titulo: 'Institución u organización' }]} />}
    {card.role === 'PERSONA_SENALADA' && card.kind === 'institucion' ? <>
      {texto('nombre', 'Nombre de la institución', { id: `sb-entity-${n}`, obligatorio: true })}
      {selector('tipo', 'Tipo de institución', lista('Selecciona una opción', TIPOS_INSTITUCION), { id: `sb-etype-${n}` })}
    </> : <PersonIdentity journey={journey} person={card.id} role={card.role} identityRef={identityRef}>
      {afectado ? territorio : !relacionado && texto('alias', 'Alias o nombre conocido', { ayuda: 'Por si solo conoces un apodo.' })}
    </PersonIdentity>}
    {afectado && <Casilla id={`af-unknown-${n}`} marcada={valor('datosDesconocidos') === 'true'} disabled={disabled} onCambio={marcada => cambiar('datosDesconocidos', String(marcada))}>No conozco otros datos para identificar a este niño, niña o adolescente. Puedo describir la situación en el relato.</Casilla>}
    {card.role === 'PERSONA_SENALADA' && <>{texto('rol', 'Vínculo con la situación relatada', { ayuda: 'Por ejemplo, su función o relación con los hechos.' })}{territorio}</>}
    <MensajeError id={`${card.id}-error`}>{error}</MensajeError>
  </section>;
}
