import {NationalitySelect} from '../ui/NationalitySelect';
import {canonicalNationality,validNationality} from './nationality';
import {ReadableSelect} from '../ui/ReadableSelect';
import { memo, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode, Ref } from 'react';
import type { Session } from '../api';
import { ApiError } from '../api';
import { declarePerson, getPerson, identifyPerson, identifyForeignPerson, resetPerson } from './api';
import type { Declarations, IdentificationRequest, IdentityField, IdentityView, Journey } from './api';
import { formatRunNumber, pastedRun, runNumber, validRun } from './run';
import { isAdultDerivation } from './derivation';
import { DOCUMENT_MAX_LENGTH, NAME_MAX_LENGTH, birthDateProblem, documentNumberProblem, isNameField, isUnderage, nameProblem, normalizeDocumentNumber, normalizeName, typingProblem } from './personalData';

/**
 * `save()` confirma siempre con el servidor. `save({reuse: true})` (cambio de paso) valida localmente igual, pero
 * omite el POST cuando las declaraciones coinciden exactamente con la última vista confirmada por el servidor.
 */
export interface IdentificationHandle { save: (options?: {reuse?: boolean}) => Promise<IdentityView | null> }
interface Props {
  journey: Journey; session: Session | null; nna?: boolean; children?: ReactNode;
  identityRef?: Ref<IdentificationHandle>; onResolved?: (view: IdentityView | null) => void;
  /** Solo NNA: el servidor invalidó el recorrido por edad registral; el contenedor redirige sin avisos. */
  onDerived?: () => void;
}
const metadata: {key: IdentityField; suffix: string; label: string; type?: string; help?: string; hint?: string}[] = [
  {key: 'primerNombre', suffix: 'names', label: 'Primer nombre'},
  {key: 'segundoNombre', suffix: 'middle', label: 'Segundo nombre', hint: '(si corresponde)'},
  {key: 'primerApellido', suffix: 'first', label: 'Primer apellido'},
  {key: 'segundoApellido', suffix: 'second', label: 'Segundo apellido', hint: '(si corresponde)'},
  {key: 'fechaNacimiento', suffix: 'birth', label: 'Fecha de nacimiento', type: 'date', hint: '(opcional)'},
  {key: 'sexo', suffix: 'sex', label: 'Sexo registral', hint: '(opcional)', help: 'No define cómo prefieres que te llamemos.'},
  {key: 'nacionalidad', suffix: 'nationality', label: 'Nacionalidad', help: 'Busca y selecciona un país.'},
  {key: 'tipoDocumento', suffix: 'document-kind', label: 'Tipo de documento de identificación'},
  {key: 'numeroDocumento', suffix: 'document-number', label: 'Número del documento', help: 'Escríbelo tal como aparece en el documento.'},
  {key: 'edad', suffix: 'age', label: 'Edad', type: 'number', hint: '(opcional)'},
];

/** Estructura del mockup; solo muestra declaraciones propias o identidad CU de sesión. */
function IdentificationControlsView({journey, session, nna = false, children, identityRef, onResolved, onDerived}: Props) {
  const prefix = nna ? 'nna' : 'adult';
  const person = nna ? 'presentador-nna' : 'presentador-adulto';
  const cu = journey.tipo === 'ADULTO_CU';
  const identity = cu && session?.authenticated ? session.identity : null;
  const [numero, setNumero] = useState('');
  const [dv, setDv] = useState('');
  const [knowsRun, setKnowsRun] = useState(false);
  const [foreign, setForeign] = useState(false);
  const [view, setView] = useState<IdentityView | null>(null);
  const [values, setValues] = useState<Declarations>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<'INICIAL' | 'CONSULTANDO' | 'REVISADO' | 'ERROR'>(cu || nna ? 'CONSULTANDO' : 'INICIAL');
  const [failure, setFailure] = useState('');
  const [restored, setRestored] = useState(false);
  const lookup = useRef<Promise<IdentityView | null> | null>(null);
  const networkRequest = useRef<IdentificationRequest | null>(null);
  const backendExists = useRef(false);
  const generation = useRef(0);
  const resetNeeded = useRef(false);
  const resetPending = useRef<Promise<void> | null>(null);
  const onResolvedRef = useRef(onResolved);
  useEffect(() => { onResolvedRef.current = onResolved; }, [onResolved]);
  const onDerivedRef = useRef(onDerived);
  useEffect(() => { onDerivedRef.current = onDerived; }, [onDerived]);
  useEffect(() => () => { generation.current++; networkRequest.current?.cancel?.(); }, []);
  const busy = phase === 'CONSULTANDO';

  function received(next: IdentityView) {
    if (cu && !next.autenticada) throw new ApiError(401);
    backendExists.current = true;
    setView(next); setValues(next.valoresDeclarados); setErrors({}); setFailure('');
    if(!cu&&!nna)setForeign(next.camposFaltantes.includes('tipoDocumento'));
    setPhase(next.estado === 'CONSULTANDO' ? 'CONSULTANDO' : 'REVISADO');
    onResolvedRef.current?.(next);
  }
  function fail(error: unknown) {
    // Derivación por edad registral: sin mensaje ni pantalla intermedia; el formulario queda bloqueado hasta redirigir.
    if (nna && isAdultDerivation(error) && onDerivedRef.current) { setPhase('CONSULTANDO'); setFailure(''); onDerivedRef.current(); return; }
    setPhase('ERROR');
    setFailure(error instanceof ApiError && error.status === 429 ? 'Espera unos minutos antes de volver a revisar el RUN.'
      : error instanceof ApiError && error.status === 401 ? cu ? 'La sesión expiró. Vuelve a iniciar sesión con ClaveÚnica.' : 'La sesión expiró. Vuelve al inicio para abrir un formulario.'
      : error instanceof ApiError && error.status === 409 ? 'Los datos cambiaron en otra ventana. Recarga el formulario antes de continuar.'
      : error instanceof ApiError && error.status === 400 ? 'Algunos datos no tienen un formato válido. Revísalos e inténtalo nuevamente.'
      : 'No pudimos guardar o revisar tus datos. Inténtalo nuevamente.');
  }
  /** Mismas reglas que el servidor; el nombre estricto aplica solo a la persona adulta que presenta. */
  function problemFor(key: string, value: string): string | null {
    if (isNameField(key)) return nameProblem(key, value, !nna);
    if (key === 'numeroDocumento') return documentNumberProblem(value);
    if (key === 'fechaNacimiento') return birthDateProblem(value);
    return null;
  }
  function canonical(key: string, value: string): string {
    return isNameField(key) ? normalizeName(value) : key === 'numeroDocumento' ? normalizeDocumentNumber(value) : value;
  }
  function edit(key: IdentityField, value: string) {
    setValues(old => ({...old, [key]: value}));
    // Números o símbolos se informan al escribir o pegar, sin bloquear la pulsación. Un aviso de forma (dado al
    // salir del campo) se mantiene hasta corregirlo; cualquier aviso desaparece apenas el valor es válido.
    setErrors(old => {
      const rest = Object.fromEntries(Object.entries(old).filter(([k]) => k !== key)), immediate = typingProblem(key, value);
      if (immediate) return {...rest, [key]: immediate};
      return old[key] && problemFor(key, value) === old[key] ? old : rest;
    });
  }
  function leave(key: IdentityField, value: string) {
    const clean = canonical(key, value);
    if (clean !== value) setValues(old => ({...old, [key]: clean}));
    const problem = problemFor(key, clean);
    setErrors(old => {
      const next = Object.fromEntries(Object.entries(old).filter(([k]) => k !== key));
      return problem ? {...next, [key]: problem} : next;
    });
  }
  async function ensureReset() {
    if (!resetNeeded.current) return;
    if (!resetPending.current) resetPending.current = resetPerson(journey.id, person);
    try { await resetPending.current; resetNeeded.current = false; backendExists.current = false; }
    finally { resetPending.current = null; }
  }
  function invalidate() {
    networkRequest.current?.cancel?.(); networkRequest.current = null;
    if (view || backendExists.current) resetNeeded.current = true;
    generation.current++; setView(null); setValues({}); setErrors({}); setFailure(''); setPhase('INICIAL');
    onResolvedRef.current?.(null);
    // Una sola invalidación por identidad existente, incluso si se siguen escribiendo dígitos.
    if (resetNeeded.current) void ensureReset().catch(() => { /* Se conserva el pendiente y se reintenta antes de consultar. */ });
  }
  function review(withRun = !foreign && (!nna || knowsRun)): Promise<IdentityView | null> {
    if (lookup.current) return lookup.current;
    if (view?.estado === 'REVISADO') return Promise.resolve(view);
    const token = ++generation.current;
    setFailure(''); setErrors({});
    if (!cu && withRun && !validRun(runNumber(numero), dv)) {
      setErrors({run: 'El número y el dígito verificador no coinciden.'});
      setPhase('INICIAL'); return Promise.resolve(null);
    }
    setPhase('CONSULTANDO');
    const task = (async () => {
      try {
        await ensureReset();
        if (token !== generation.current) return null;
        backendExists.current = true;
        const request = foreign ? identifyForeignPerson(journey.id) : identifyPerson(journey.id, person, 'PRESENTADOR', cu || !withRun ? undefined : runNumber(numero), cu || !withRun ? undefined : dv.toUpperCase());
        networkRequest.current = request;
        const next = await request;
        if (token !== generation.current) return null;
        received(next); return next;
      } catch (error) { if (token === generation.current) fail(error); return null; }
    })();
    lookup.current = task;
    void task.then(() => { if (lookup.current === task) lookup.current = null; });
    return task;
  }
  useEffect(() => {
    let active = true;
    const token = ++generation.current;
    setRestored(false);
    // Restaurar la proyección primero: recargar una página con RUN no consulta otro identificador.
    void getPerson(journey.id, person).catch(error => {
      if (!(error instanceof ApiError) || error.status !== 404) throw error;
      if (!active || token !== generation.current) return null;
      if (cu || nna) backendExists.current = true;
      return cu || nna ? identifyPerson(journey.id, person, 'PRESENTADOR') : null;
    }).then(async next => {
      if (active && next && token !== generation.current) {
        backendExists.current = true; resetNeeded.current = true; await ensureReset();
      }
      if (active && token === generation.current) {
        if (!next) return;
        if (cu && !next.autenticada) throw new ApiError(401);
        backendExists.current = true;
        setView(next); setValues(next.valoresDeclarados); setPhase(next.estado === 'CONSULTANDO' ? 'CONSULTANDO' : 'REVISADO');
        if (nna && next.runInformado) setKnowsRun(true);
        if(!cu&&!nna)setForeign(next.camposFaltantes.includes('tipoDocumento'));
        onResolvedRef.current?.(next);
      }
    }).catch(error => { if (active) {
      // Una restauración fallida no permite adoptar ciegamente otra identidad en un POST posterior.
      backendExists.current = true; resetNeeded.current = true; fail(error);
    } })
      .finally(() => { if (active) setRestored(true); });
    return () => { active = false; generation.current++; };
  }, [journey.id, cu, nna, person]);
  // Solo el presentador tiene finalidad autorizada. Las tarjetas de terceros no usan este disparador.
  useEffect(() => {
    if (!restored || cu || foreign || !nna && !journey.aceptaCanal || journey.estado !== 'BORRADOR' || phase !== 'INICIAL'
      || view || nna && !knowsRun || !validRun(runNumber(numero), dv)) return;
    const timer = window.setTimeout(() => { void review(); }, 650);
    return () => window.clearTimeout(timer);
    // La revisión captura estos valores; no depender de su función evita reiniciar el debounce por renders ajenos.
  }, [restored, cu, foreign, journey.aceptaCanal, journey.estado, phase, view, nna, knowsRun, numero, dv]);
  useEffect(() => {
    if(foreign && !cu && !nna && restored && phase==='INICIAL' && !view) void review(false);
  },[foreign,cu,nna,restored,phase,view,journey.id]);
  function changeIdentification(next:boolean) {
    if(busy || cu || nna)return;
    invalidate();setForeign(next);setNumero('');setDv('');
  }
  async function refresh() {
    const token=++generation.current;setPhase('CONSULTANDO');
    try {const next=await getPerson(journey.id,person);if(token===generation.current)received(next);}
    catch(error){if(token===generation.current)fail(error);}
  }
  useEffect(() => {
    if (view?.estado !== 'CONSULTANDO' || phase === 'ERROR') return;
    let active=true;const token=generation.current;
    const timer=window.setTimeout(()=>{void getPerson(journey.id,person).then(next=>{
      if(active&&token===generation.current)received(next);
    }).catch(error=>{if(active&&token===generation.current)fail(error);});},2000);
    return()=>{active=false;window.clearTimeout(timer);};
  },[view,phase,journey.id,person]);

  async function save({reuse = false}: {reuse?: boolean} = {}): Promise<IdentityView | null> {
    if (busy || !restored) return null;
    const current = view?.estado === 'REVISADO' ? view : await review();
    if (!current || current.estado !== 'REVISADO') return null;
    const input = Object.fromEntries(Object.entries(view ? values : current.valoresDeclarados).map(([key, value]) => [key, value === undefined ? value : canonical(key, value)])) as Declarations;
    if(foreign&&input.nacionalidad)input.nacionalidad=canonicalNationality(input.nacionalidad);
    if (view) setValues(input);
    const problems: Record<string, string> = {};
    for (const key of current.camposObligatorios) if (!(input[key] || '').trim()) problems[key] = `Completa ${metadata.find(m => m.key === key)?.label || 'este campo'}.`;
    for (const [key, value] of Object.entries(input)) {
      if (!value) continue;
      const problem = problemFor(key, value);
      if (problem) problems[key] = problem;
      if(key==='nacionalidad'&&!validNationality(value))problems[key]='Selecciona un país o completa Otra / situación especial.';
      if (key === 'edad' && (!/^\d{1,2}$/.test(value) || Number(value) > 17)) problems[key] = 'Indica una edad entre 0 y 17 años, o deja el campo en blanco.';
    }
    setErrors(problems);
    if (Object.keys(problems).length) {
      const first = metadata.find(m => problems[m.key]);
      if (first) document.getElementById(`${prefix}-${first.suffix}`)?.focus();
      return null;
    }
    // Solo se envían los campos que el servidor indicó como faltantes o ya declarados por la persona.
    const allowed = Object.fromEntries(current.camposFaltantes.filter(k => input[k] !== undefined).map(k => [k, input[k]])) as Declarations;
    // Al cambiar de paso, una declaración idéntica a la ya confirmada no se reenvía (el servidor solo la volvería a fechar).
    if (reuse && view === current && Object.entries(allowed).every(([k, v]) => (v || '').trim() === (current.valoresDeclarados[k as IdentityField] || ''))) return current;
    const token = ++generation.current;
    setPhase('CONSULTANDO');
    try {
      const next = await declarePerson(journey.id, person, allowed);
      if (token !== generation.current) return null;
      received(next); return next;
    } catch (error) { if (token === generation.current) fail(error); return null; }
  }
  useImperativeHandle(identityRef, () => ({save}));

  function changeRun(kind: 'numero' | 'dv', value: string) {
    if (busy || cu) return;
    invalidate();
    if (kind === 'numero') setNumero(formatRunNumber(value)); else setDv(value.replace(/[^0-9Kk]/g, '').slice(0, 1).toUpperCase());
  }
  function changeKnowsRun(next: boolean) {
    if (busy) return;
    invalidate(); setKnowsRun(next);
    if (!next) { setNumero(''); setDv(''); }
  }
  // Como la opción extranjera: revisar sin RUN después del render que ya retiró la vista anterior.
  useEffect(() => {
    if (nna && !knowsRun && restored && phase === 'INICIAL' && !view && journey.estado === 'BORRADOR') void review(false);
  }, [nna, knowsRun, restored, phase, view, journey.estado]);
  const verifiedNames: Declarations = identity ? {
    primerNombre: identity.nombresComponentes?.[0], segundoNombre: identity.nombresComponentes?.slice(1).join(' ') || undefined,
    primerApellido: identity.apellidosComponentes?.[0], segundoApellido: identity.apellidosComponentes?.slice(1).join(' ') || undefined,
  } : {};
  const fields = metadata.filter(m => (nna ? !['fechaNacimiento', 'sexo'].includes(m.key) : m.key !== 'edad')
    && !(identity && verifiedNames[m.key] !== undefined)
    && !!view?.camposFaltantes.includes(m.key));
  const displayedNumber = identity ? formatRunNumber(identity.runNumero || identity.run.split('-')[0]) : numero;
  const displayedDv = identity ? identity.runDv || identity.run.split('-')[1] : dv;
  const preservedRun = !cu && !!view?.runInformado && !numero && !dv;
  /** Valores tal como los entrega la sesión ClaveÚnica; solo el RUN se presenta con separadores de miles. */
  const verified: [string, string, string][] = identity ? [
    ['RUN', `${displayedNumber}-${displayedDv}`, `${prefix}-run`],
    ...metadata.filter(m => verifiedNames[m.key] !== undefined).map(m => [m.label, verifiedNames[m.key] as string, `${prefix}-${m.suffix}`] as [string, string, string]),
    ...(!identity.nombresComponentes ? [['Nombres', identity.nombres, 'adult-cu-nombres'] as [string, string, string]] : []),
    ...(!identity.apellidosComponentes ? [['Apellidos', identity.apellidos, 'adult-cu-apellidos'] as [string, string, string]] : []),
  ] : [];
  const statusMarkup = <div className={`manual-status${busy ? ' is-busy' : failure ? ' is-error' : view?.estado === 'REVISADO' ? ' is-done' : ''}`} id={nna ? 'nna-lookup-status' : 'manual-status'} role="status" aria-live="polite" aria-atomic="true" hidden={!busy && !failure && (!view || (nna && !view.runInformado))}>
      {busy && <span className="ui-spinner inline-spinner" aria-hidden="true" />}{busy ? 'Estamos revisando tus datos…' : failure || view?.mensaje}
    </div>;
  const runControls = <div className="field">
    <label htmlFor={`${prefix}-run`}>RUN{nna ? ' (RUT)' : ''}{nna ? <span className="muted-label"> (opcional)</span> : <>{!cu && <span aria-hidden="true" className="required-mark"> *</span>}<span className="identity-source" id="source-run">{cu ? 'ClaveÚnica' : 'Declarado'}</span></>}</label>
    <div className="run-split">
      <div className="run-piece"><span className="run-piece-label" aria-hidden="true">Número</span>
        <input type="text" id={`${prefix}-run`} name={`${prefix}-run`} value={displayedNumber} onChange={e => changeRun('numero', e.target.value)} readOnly={cu} disabled={busy}
          onPaste={e=>{if(busy||cu)return;const parsed=pastedRun(e.clipboardData.getData('text'));if(parsed){e.preventDefault();invalidate();setNumero(formatRunNumber(parsed.numero));setDv(parsed.dv);}}}
          inputMode="numeric" maxLength={10} data-mask="run-body" data-run-body="true" placeholder="12.345.678" spellCheck={false}
          required={!cu && !nna} aria-invalid={!!errors.run} aria-describedby={`${prefix}-run-help ${prefix}-run-error`} />
      </div><span className="run-hyphen" aria-hidden="true">-</span>
      <div className="run-piece"><label className="run-piece-label" htmlFor={`${prefix}-run-dv`}>DV</label>
        <input type="text" id={`${prefix}-run-dv`} value={displayedDv} onChange={e => changeRun('dv', e.target.value)} readOnly={cu} disabled={busy}
          data-mask="run-dv" inputMode="text" maxLength={1} placeholder="K" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-label="Dígito verificador del RUN" aria-invalid={!!errors.run} />
      </div>
    </div>
    <p className="field-help" id={`${prefix}-run-help`}>{nna ? 'Es opcional. Escribe el número y el dígito verificador por separado, o continúa sin RUN.'
      : cu ? 'Desde tu ClaveÚnica.' : 'Escribe el número y el dígito verificador por separado.'}</p>
    <p className="field-error" hidden={!errors.run} id={`${prefix}-run-error`}>{errors.run}</p>
  </div>;
  return <>
    {!nna&&!cu&&<fieldset className="fieldset run-choice"><legend>¿Cómo puedes identificarte?</legend><div className="radio-row">
      <label className="radio-pill"><input type="radio" name="adult-identification" checked={!foreign} disabled={busy} onChange={()=>changeIdentification(false)} /> Tengo RUN chileno</label>
      <label className="radio-pill"><input type="radio" name="adult-identification" checked={foreign} disabled={busy} onChange={()=>changeIdentification(true)} /> Soy una persona extranjera sin RUN chileno</label>
    </div></fieldset>}
    {foreign&&<p className="info-tip" role="status">Puedes usar esta opción aunque tu situación migratoria no esté regularizada. Ingresa los datos del documento que tengas.</p>}
    {nna && <fieldset className="fieldset run-choice"><legend>¿Conoces tu RUN (RUT)?</legend><div className="radio-row">
      <label className="radio-pill"><input type="radio" name="nna-knows-run" checked={knowsRun} onChange={() => changeKnowsRun(true)} disabled={busy} value="yes" /> Sí, quiero ingresarlo</label>
      <label className="radio-pill"><input type="radio" name="nna-knows-run" checked={!knowsRun} onChange={() => changeKnowsRun(false)} disabled={busy} value="no" /> No sé mi RUN / continuar sin RUN</label>
    </div></fieldset>}
    {preservedRun && <div className="field-help"><p>Ya informaste un RUN en este recorrido. No es necesario volver a ingresarlo.</p><button type="button" className="btn btn-secondary" disabled={busy} onClick={invalidate}>Corregir el RUN informado</button></div>}
    {identity && <section className="verified-identity" aria-labelledby={`${prefix}-verified-title`}>
      <div className="verified-identity-head">
        <h3 id={`${prefix}-verified-title`}>Datos verificados con ClaveÚnica</h3>
        <p>No se pueden modificar en este formulario.</p>
      </div>
      <dl className="verified-list">{verified.map(([label, value, id]) => <div key={id}><dt>{label}</dt><dd id={id}>{value}</dd></div>)}</dl>
    </section>}
    <div className={nna ? undefined : 'identity-lookup-area'} id={nna ? 'nna-run-container' : 'adult-lookup-area'} hidden={foreign || (nna && !knowsRun) || preservedRun || !!identity}>
      {!identity && runControls}
      {!cu && <div className="lookup-actions" id={nna ? undefined : 'manual-verify'}>
        <button className="btn btn-secondary" id={nna ? 'nna-verify' : 'verify-manual'} type="button" aria-busy={busy || undefined} disabled={busy || !restored} onClick={() => void review()}>{nna ? 'Revisar mi RUN' : 'Revisar RUN'}</button>
        {!nna && statusMarkup}
        {nna && <button className="btn btn-secondary" id="nna-skip-run" type="button" disabled={busy} onClick={() => changeKnowsRun(false)}>Continuar sin RUN</button>}
      </div>}
    </div>
    {(nna || cu || foreign || preservedRun) && (!identity || busy || failure) && statusMarkup}
    {phase === 'ERROR' && <button className="btn btn-secondary" type="button" onClick={() => void (view?.estado === 'CONSULTANDO' ? refresh() : review())}>Volver a intentar</button>}
    <div className={nna ? 'form-grid nna-basics' : 'identity-input-grid'} id={nna ? undefined : 'adult-personal-fields'} hidden={!fields.length && !children}>
      {fields.map(m => {
        const id = `${prefix}-${m.suffix}`, readOnly = !!identity && verifiedNames[m.key] !== undefined;
        const required = !readOnly && !!view?.camposObligatorios.includes(m.key);
        const input = {id, name: id, value: readOnly ? verifiedNames[m.key] || '' : values[m.key] || '', required, readOnly, disabled: busy,
          onChange: (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => edit(m.key, e.target.value),
          'aria-invalid': !!errors[m.key], 'aria-describedby': `${id}-help ${id}-error`};
        const name = isNameField(m.key);
        const hint = required ? undefined : nna ? (['segundoApellido', 'segundoNombre'].includes(m.key) ? '(si corresponde)' : m.key === 'edad' ? '(opcional)' : undefined) : m.hint;
        const underage = !nna && m.key === 'fechaNacimiento' && !errors.fechaNacimiento && isUnderage(values.fechaNacimiento || '');
        return <div className="field" data-identity-attr={m.suffix} key={m.key}>
          <label htmlFor={id}>{m.label}{hint && !readOnly && <span className="muted-label"> {hint}</span>}
            {required && <span aria-hidden="true" className="required-mark"> *</span>}{!nna && <span className="identity-source" id={`source-${m.suffix}`}>Declarado</span>}</label>
          {m.key === 'nacionalidad' ? <NationalitySelect id={id} name={id} value={values.nacionalidad||''} required={required} disabled={busy} aria-invalid={!!errors.nacionalidad} aria-describedby={id+'-help '+id+'-error'} onValueChange={value=>edit('nacionalidad', value)}/> : m.key === 'tipoDocumento' ? <div className="select-wrap"><ReadableSelect {...input}><option value="">Selecciona un tipo de documento</option><option value="PASAPORTE">Pasaporte</option><option value="IDENTIDAD_EXTRANJERA">Documento de identidad extranjero</option><option value="OTRO">Otro documento de identificación</option></ReadableSelect></div> : m.key === 'sexo' ? <div className="select-wrap"><ReadableSelect {...input}><option value="">Sin dato informado</option><option value="F">Femenino</option><option value="M">Masculino</option><option value="I">Indeterminado</option><option value="U">No hay información</option></ReadableSelect></div>
            : <input {...input} type={m.type || 'text'} maxLength={m.key === 'edad' ? 2 : m.key === 'numeroDocumento' ? DOCUMENT_MAX_LENGTH : name ? NAME_MAX_LENGTH : 500}
              onBlur={readOnly ? undefined : e => leave(m.key, e.target.value)}
              {...(m.key === 'edad' ? {min: 0, max: 17, inputMode: 'numeric' as const} : {})}
              {...(m.key === 'fechaNacimiento' ? {max: new Date().toISOString().slice(0, 10)} : {})}
              {...(name ? {'data-name-part': true, autoCapitalize: 'words', spellCheck: false} : {})}
              {...(m.key === 'numeroDocumento' ? {autoCapitalize: 'characters', spellCheck: false} : {})} />}
          {m.help && <p className="field-help" id={`${id}-help`}>{m.help}</p>}<p className="field-error" id={`${id}-error`} hidden={!errors[m.key]} aria-live="polite">{errors[m.key]}</p>
          {underage && <p className="field-note" role="status">Si tienes menos de 18 años, también puedes usar el formulario para niñas, niños y adolescentes.</p>}
        </div>;
      })}
      {children}
    </div>
    {!nna && !cu && !foreign && view?.estado === 'REVISADO' && !fields.length && <div className="field-help correction-help">
      <p>No necesitas completar más datos de identificación.</p>
    </div>}
  </>;
}
/**
 * Sus propiedades (recorrido, sesión, referencia) son estables durante el llenado: memorizarlo evita volver a
 * renderizar la identificación y el selector de 249 países en cada pulsación de otras secciones.
 */
export const IdentificationControls = memo(IdentificationControlsView);
