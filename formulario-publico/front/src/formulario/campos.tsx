import type { InputHTMLAttributes, ReactNode } from 'react';
import { Campo, Casilla, Opciones } from '../ui/Campo';
import type { Alternativa } from '../ui/Campo';
import { EmailInput } from '../ui/EmailInput';
import { MobileInput } from '../ui/MobileInput';
import { ReadableSelect } from '../ui/ReadableSelect';
import { useCampo, useFormulario, useSeleccion, useValor } from './estado';
import { RegionOptions } from './RegionOptions';
import { comunas } from './territorio';

/** Campos enlazados al estado por su identificador, que es también el nombre del dato en el contrato de recepción. */
interface Comun { id: string; etiqueta: ReactNode; ayuda?: ReactNode; opcional?: string; className?: string }
const omitible = (obligatorio: boolean, texto?: string) => obligatorio ? false : texto ?? true;

export function CampoTexto({ id, etiqueta, ayuda, opcional, className, ...resto }: Comun & Pick<InputHTMLAttributes<HTMLInputElement>, 'placeholder' | 'type' | 'min' | 'inputMode' | 'autoCapitalize' | 'maxLength'>) {
  const { valor, error, obligatorio, cambiar, largo, bloqueado } = useCampo(id);
  return <Campo {...{ id, etiqueta, ayuda, error, obligatorio, className }} opcional={omitible(obligatorio, opcional)}>{accesibles =>
    <input type="text" maxLength={largo} autoComplete="off" {...resto} {...accesibles} name={id} value={valor} disabled={bloqueado} onChange={evento => cambiar(evento.target.value)} />}
  </Campo>;
}
const formato = new Intl.NumberFormat('es-CL');
/** Relatos: una hoja para escribir. El contador aparece solo cuando el límite empieza a importar. */
export function CampoRelato({ id, etiqueta, ayuda, opcional, filas = 5, hoja = false }: Comun & { filas?: number; hoja?: boolean }) {
  const { valor, error, obligatorio, cambiar, largo, bloqueado } = useCampo(id), cerca = valor.length > largo * .8;
  return <Campo {...{ id, etiqueta, ayuda, error, obligatorio }} opcional={omitible(obligatorio, opcional)}>{accesibles => <>
    <textarea {...accesibles} name={id} rows={filas} maxLength={largo} className={hoja ? 'hoja' : undefined} value={valor} disabled={bloqueado} onChange={evento => cambiar(evento.target.value)} />
    <p className="contador" aria-live="polite" hidden={!cerca}>{cerca && `${formato.format(valor.length)} de ${formato.format(largo)} caracteres`}</p>
  </>}</Campo>;
}
export function CampoSelector({ id, etiqueta, ayuda, opcional, className, children, disabled }: Comun & { children: ReactNode; disabled?: boolean }) {
  const { valor, error, obligatorio, cambiar, bloqueado } = useCampo(id);
  return <Campo {...{ id, etiqueta, ayuda, error, obligatorio, className }} opcional={omitible(obligatorio, opcional)}>{accesibles =>
    <ReadableSelect {...accesibles} name={id} value={valor} disabled={bloqueado || disabled} onChange={evento => cambiar(evento.target.value)}>{children}</ReadableSelect>}
  </Campo>;
}
/** `alternativo`: parte de un grupo donde basta uno; no se anuncia como opcional ni como obligatorio. `falta`: el grupo sigue vacío. */
export function CampoCorreo({ id, etiqueta, ayuda, alternativo, falta }: Comun & { alternativo?: boolean; falta?: boolean }) {
  const { valor, error, obligatorio, cambiar, bloqueado } = useCampo(id);
  return <Campo {...{ id, etiqueta, ayuda, error, obligatorio }} opcional={!obligatorio && !alternativo}>{accesibles => <EmailInput {...accesibles} aria-invalid={!!error || falta} name={id} value={valor} disabled={bloqueado} onValueChange={cambiar} />}</Campo>;
}
export function CampoCelular({ id, etiqueta, ayuda = 'Escribe los 8 dígitos. También puedes pegar el número completo.', alternativo, falta }: Comun & { alternativo?: boolean; falta?: boolean }) {
  const { valor, error, obligatorio, cambiar, bloqueado } = useCampo(id);
  return <Campo {...{ id, etiqueta, ayuda, error, obligatorio }} opcional={!obligatorio && !alternativo}>{accesibles => <MobileInput {...accesibles} aria-invalid={!!error || falta} name={id} value={valor} disabled={bloqueado} onValueChange={cambiar} />}</Campo>;
}
export function CampoOpciones({ id, leyenda, alternativas, ayuda, defecto = '', enLinea, grande }: { id: string; leyenda: ReactNode; alternativas: readonly Alternativa[]; ayuda?: ReactNode; defecto?: string; enLinea?: boolean; grande?: boolean }) {
  const { valor, error, obligatorio, cambiar, bloqueado } = useCampo(id);
  return <Opciones {...{ id, leyenda, alternativas, ayuda, error, obligatorio, enLinea, grande }} opcional={!obligatorio && !defecto} valor={valor || defecto} disabled={bloqueado} onElegir={cambiar} />;
}
export function CampoCasilla({ id, children }: { id: string; children: ReactNode }) {
  const { valor, error, cambiar, bloqueado } = useCampo(id);
  return <Casilla id={id} marcada={valor === 'true'} error={error} disabled={bloqueado} onCambio={marcada => cambiar(String(marcada))}>{children}</Casilla>;
}
/** Muestra su contenido solo si la condición sobre los valores se cumple; al ocultarse, sus campos dejan de existir en la página. */
export function Si({ cumple, children }: { cumple: (valor: (id: string) => string) => boolean; children: ReactNode }) {
  const { formulario } = useFormulario();
  return useSeleccion(formulario, ({ valores }) => cumple(id => valores[id] || '')) ? <div className="aparece">{children}</div> : null;
}
/** Región y comuna dependiente, del catálogo territorial compartido con el backend. */
export function CamposTerritorio({ region, comuna, etiquetaRegion = 'Región', etiquetaComuna = 'Comuna', ayuda, opcionalRegion }: { region: string; comuna: string; etiquetaRegion?: string; etiquetaComuna?: string; ayuda?: ReactNode; opcionalRegion?: string }) {
  const elegida = useValor(region);
  return <div className="pareja">
    <CampoSelector id={region} etiqueta={etiquetaRegion} ayuda={ayuda} opcional={opcionalRegion}><RegionOptions /></CampoSelector>
    <CampoSelector id={comuna} etiqueta={etiquetaComuna} disabled={!elegida}>
      <option value="">{elegida ? 'Selecciona una comuna' : 'Primero elige la región'}</option>{(comunas[elegida] || []).map(nombre => <option key={nombre} value={nombre}>{nombre}</option>)}
    </CampoSelector>
  </div>;
}
export const PREFERENCIAS_TRATO = <><option value="">Sin preferencia indicada</option><option value="nombre">Usen mi nombre</option><option value="ella">Ella</option><option value="el">Él</option><option value="elle">Elle</option><option value="otra">De otra forma</option><option value="noresponde">Prefiero no responder</option></>;
/** Trato preferido: siempre opcional y separado de la identificación. */
export function CamposTrato({ prefijo }: { prefijo: 'adult' | 'nna' }) {
  return <>
    <div className="pareja">
      <CampoTexto id={`${prefijo}-preferred`} etiqueta="Nombre que prefieres usar" autoCapitalize="words" />
      <CampoSelector id={`${prefijo}-treatment`} etiqueta="¿Cómo nos referimos a ti?">{PREFERENCIAS_TRATO}</CampoSelector>
    </div>
    <Si cumple={v => v(`${prefijo}-treatment`) === 'otra'}><CampoTexto id={`${prefijo}-treatment-text`} etiqueta="Cuéntanos cómo prefieres que nos refiramos a ti" /></Si>
  </>;
}
