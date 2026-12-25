import { memo } from 'react';
import type { ReactNode } from 'react';
import { Campo, Opciones } from '../ui/Campo';
import { Icono } from '../ui/Icono';
import { NationalitySelect } from '../ui/NationalitySelect';
import { ReadableSelect } from '../ui/ReadableSelect';
import { DOCUMENT_MAX_LENGTH, NAME_MAX_LENGTH, isNameField, isUnderage } from './personalData';
import { SEXO_REGISTRAL } from './presentacion';
import { formatRunNumber } from './run';
import { metadata, useIdentificacion } from './useIdentificacion';
import type { OpcionesIdentificacion } from './useIdentificacion';
export type { IdentificationHandle } from './useIdentificacion';

/** Número y dígito verificador del RUN. Se comparte con las tarjetas de otras personas. */
export function CampoRun({ id, etiqueta, opcional, ayuda, numero, dv, error, disabled, required, onNumero, onDv, onPegar }: {
  id: string; etiqueta: ReactNode; opcional?: boolean; ayuda?: ReactNode; numero: string; dv: string; error?: string; disabled: boolean; required?: boolean;
  onNumero: (valor: string) => void; onDv: (valor: string) => void; onPegar: (texto: string) => boolean;
}) {
  return <Campo id={id} etiqueta={etiqueta} opcional={opcional} ayuda={ayuda} error={error} obligatorio={required}>{accesibles =>
    <div className="run">
      <div><small aria-hidden="true">Número</small><input {...accesibles} name={id} type="text" inputMode="numeric" maxLength={10} placeholder="12.345.678" autoComplete="off" spellCheck={false} value={numero} readOnly={disabled}
        onChange={evento => onNumero(evento.target.value)} onPaste={evento => { if (onPegar(evento.clipboardData.getData('text'))) evento.preventDefault(); }} /></div>
      <span aria-hidden="true">–</span>
      <div><small aria-hidden="true">DV</small><input id={`${id}-dv`} type="text" inputMode="text" maxLength={1} placeholder="K" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-label="Dígito verificador del RUN" aria-invalid={!!error} value={dv} readOnly={disabled} onChange={evento => onDv(evento.target.value)} /></div>
    </div>}
  </Campo>;
}

function Controles({ children, ...opciones }: OpcionesIdentificacion & { children?: ReactNode }) {
  const { nna = false } = opciones, d = useIdentificacion(opciones);
  const { prefix, cu, identity, view, values, errors, busy, failure } = d;
  /** Valores tal como los entrega la sesión ClaveÚnica; solo el RUN se presenta con separadores de miles. */
  const verificados: Record<string, string | undefined> = identity ? {
    primerNombre: identity.nombresComponentes?.[0], segundoNombre: identity.nombresComponentes?.slice(1).join(' ') || undefined,
    primerApellido: identity.apellidosComponentes?.[0], segundoApellido: identity.apellidosComponentes?.slice(1).join(' ') || undefined,
  } : {};
  const run = identity && `${formatRunNumber(identity.runNumero || identity.run.split('-')[0])}-${identity.runDv || identity.run.split('-')[1]}`;
  const datosVerificados: [string, string][] = identity && run ? [
    ['RUN', run], ...metadata.filter(m => verificados[m.key] !== undefined).map((m): [string, string] => [m.label, verificados[m.key]!]),
    ...(!identity.nombresComponentes ? [['Nombres', identity.nombres] as [string, string]] : []), ...(!identity.apellidosComponentes ? [['Apellidos', identity.apellidos] as [string, string]] : []),
  ] : [];
  const campos = metadata.filter(m => (nna ? !['fechaNacimiento', 'sexo'].includes(m.key) : m.key !== 'edad') && verificados[m.key] === undefined && !!view?.camposFaltantes.includes(m.key));
  const runInformado = !cu && !!view?.runInformado && !d.numero && !d.dv, pideRun = !identity && !d.foreign && !runInformado && (!nna || d.knowsRun);
  const estado = busy ? 'Estamos revisando tus datos…' : failure || (view && !identity && (!nna || view.runInformado) ? view.mensaje : '');

  return <>
    {!nna && !cu && <Opciones id="adult-identification" leyenda="¿Cómo puedes identificarte?" enLinea disabled={busy} valor={d.foreign ? 'extranjera' : 'run'} onElegir={valor => d.changeIdentification(valor === 'extranjera')}
      alternativas={[{ valor: 'run', titulo: 'Tengo RUN chileno' }, { valor: 'extranjera', titulo: 'Soy una persona extranjera sin RUN chileno' }]} />}
    {d.foreign && <p className="ayuda" role="status">Puedes usar esta opción aunque tu situación migratoria no esté regularizada. Ingresa los datos del documento que tengas.</p>}
    {nna && <Opciones id="nna-knows-run" leyenda="¿Quieres darnos tu RUN (RUT)?" ayuda="No es necesario. Puedes seguir sin él." enLinea disabled={busy} valor={d.knowsRun ? 'yes' : 'no'} onElegir={valor => d.changeKnowsRun(valor === 'yes')}
      alternativas={[{ valor: 'no', titulo: 'No lo sé o prefiero no darlo' }, { valor: 'yes', titulo: 'Sí, quiero darlo' }]} />}
    {runInformado && <div><p>Ya informaste un RUN en este recorrido. No es necesario volver a ingresarlo.</p><button type="button" className="boton boton-texto" disabled={busy} onClick={d.invalidate}>Corregir el RUN informado</button></div>}
    {identity && <section className="verificada" aria-labelledby={`${prefix}-verified-title`}>
      <h3 id={`${prefix}-verified-title`}><Icono nombre="bien" />Datos verificados con ClaveÚnica</h3><p>No se pueden modificar en este formulario.</p>
      <dl>{datosVerificados.map(([nombre, valor]) => <div key={nombre}><dt>{nombre}</dt><dd>{valor}</dd></div>)}</dl>
    </section>}
    {pideRun && <div className="grupo-run">
      <CampoRun id={`${prefix}-run`} etiqueta={nna ? 'RUN (RUT)' : 'RUN'} ayuda="Lo revisamos apenas lo completes. También puedes pegarlo entero." numero={d.numero} dv={d.dv} error={errors.run} disabled={busy} required={!nna}
        onNumero={valor => d.changeRun('numero', valor)} onDv={valor => d.changeRun('dv', valor)} onPegar={d.pasteRun} />
      {!view && <button type="button" className="boton boton-texto" id={nna ? 'nna-verify' : 'verify-manual'} aria-busy={busy || undefined} disabled={busy || !d.restored} onClick={() => void d.review()}>Revisar RUN</button>}
    </div>}
    <div className={`estado${busy ? ' is-busy' : failure ? ' is-error' : ''}`} id={nna ? 'nna-lookup-status' : 'manual-status'} role="status" aria-live="polite" aria-atomic="true" hidden={!estado}>{busy && <span className="girando" aria-hidden="true" />}{estado}</div>
    {d.phase === 'ERROR' && <div><button className="boton boton-secundario boton-chico" type="button" onClick={() => void (view?.estado === 'CONSULTANDO' ? d.refresh() : d.review())}>Volver a intentar</button></div>}
    {campos.length > 0 && <div className="pareja">{campos.map(m => {
      const id = `${prefix}-${m.suffix}`, obligatorio = !!view?.camposObligatorios.includes(m.key), nombre = isNameField(m.key), valor = values[m.key] || '';
      const opcional = obligatorio ? false : m.hint?.replace(/[()]/g, '') ?? true;
      const menor = !nna && m.key === 'fechaNacimiento' && !errors.fechaNacimiento && isUnderage(values.fechaNacimiento || '');
      return <Campo key={m.key} id={id} etiqueta={m.label} opcional={opcional} ayuda={m.help} error={errors[m.key]} obligatorio={obligatorio} nota={menor && 'Si tienes menos de 18 años, también puedes usar el formulario para niñas, niños y adolescentes.'}>{accesibles => {
        const comun = { ...accesibles, name: id, value: valor, disabled: busy, onChange: (evento: { target: { value: string } }) => d.edit(m.key, evento.target.value) };
        if (m.key === 'nacionalidad') return <NationalitySelect {...accesibles} value={valor} disabled={busy} onValueChange={siguiente => d.edit('nacionalidad', siguiente)} />;
        if (m.key === 'tipoDocumento') return <ReadableSelect {...comun}><option value="">Selecciona un tipo de documento</option><option value="PASAPORTE">Pasaporte</option><option value="IDENTIDAD_EXTRANJERA">Documento de identidad extranjero</option><option value="OTRO">Otro documento de identificación</option></ReadableSelect>;
        if (m.key === 'sexo') return <ReadableSelect {...comun}><option value="">Sin dato informado</option>{Object.entries(SEXO_REGISTRAL).map(([valor, nombre]) => <option key={valor} value={valor}>{nombre}</option>)}</ReadableSelect>;
        return <input {...comun} type={m.type || 'text'} autoComplete="off" onBlur={evento => d.leave(m.key, evento.target.value)} maxLength={m.key === 'edad' ? 2 : m.key === 'numeroDocumento' ? DOCUMENT_MAX_LENGTH : nombre ? NAME_MAX_LENGTH : 500}
          {...(m.key === 'edad' ? { min: 0, max: 17, inputMode: 'numeric' as const } : {})} {...(m.key === 'fechaNacimiento' ? { max: new Date().toISOString().slice(0, 10) } : {})}
          {...(nombre ? { autoCapitalize: 'words', spellCheck: false } : {})} {...(m.key === 'numeroDocumento' ? { autoCapitalize: 'characters', spellCheck: false } : {})} />;
      }}</Campo>;
    })}</div>}
    {children}
    {!nna && !cu && !d.foreign && view?.estado === 'REVISADO' && !campos.length && <p className="ayuda">No necesitas completar más datos de identificación.</p>}
  </>;
}
/** Sus propiedades son estables durante el llenado: memorizarlo evita volver a renderizarlo por cambios ajenos. */
export const IdentificationControls = memo(Controles);
