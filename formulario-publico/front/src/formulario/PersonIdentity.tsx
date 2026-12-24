import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { ApiError } from '../api';
import { Campo } from '../ui/Campo';
import { Icono } from '../ui/Icono';
import { declarePerson, getPerson, identifyPerson, resetPerson } from './api';
import type { Declarations, IdentityField, IdentityView, PersonRole } from './api';
import { CampoRun } from './IdentificationControls';
import { NAME_MAX_LENGTH, nameProblem, normalizeName, typingProblem } from './personalData';
import { formatRunNumber, pastedRun, runNumber, validRun } from './run';

/** `reuse` omite el envío si la declaración coincide con la última confirmada por el servidor (cambio de etapa). */
export interface PersonIdentityHandle { save: (options?: { reuse?: boolean }) => Promise<IdentityView | null> }
export type RelatedRole = Exclude<PersonRole, 'PRESENTADOR'>;
interface Props { journey: string; person: string; role: RelatedRole; identityRef?: Ref<PersonIdentityHandle>; children?: ReactNode; onResolved?: (view: IdentityView | null) => void }

const campos: { key: IdentityField; suffix: string; label: string; hint: string }[] = [
  { key: 'primerNombre', suffix: 'names', label: 'Primer nombre', hint: 'si lo sabes' },
  { key: 'segundoNombre', suffix: 'middle', label: 'Segundo nombre', hint: 'opcional' },
  { key: 'primerApellido', suffix: 'first', label: 'Primer apellido', hint: 'si lo sabes' },
  { key: 'segundoApellido', suffix: 'second', label: 'Segundo apellido', hint: 'opcional' },
  { key: 'edad', suffix: 'age', label: 'Edad aproximada', hint: 'opcional' },
];
/** Para terceros basta un dato parcial: se valida el formato, no la extensión del nombre. */
function problema(key: IdentityField, value: string): string | null {
  if (key !== 'edad') return nameProblem(key, value, false);
  return value && (!/^\d{1,2}$/.test(value) || Number(value) > 17) ? 'Indica una edad entre 0 y 17 años, o deja el campo en blanco.' : null;
}
const sin = (errors: Record<string, string>, key: string) => Object.fromEntries(Object.entries(errors).filter(([k]) => k !== key));

/** Identificación de otras personas: opcional, por persona y sesión, sin suplantar la identidad de quien presenta. */
export function PersonIdentity({ journey, person, role, identityRef, children, onResolved }: Props) {
  const prefix = role === 'AFECTADO_NNA' ? 'af' : role === 'ADULTO_RELACIONADO' ? 'ra' : 'sb', id = (suffix: string) => `${prefix}-${suffix}-${person.split('-').at(-1)}`;
  const [view, setView] = useState<IdentityView | null>(null), [values, setValues] = useState<Declarations>({});
  const [numero, setNumero] = useState(''), [dv, setDv] = useState(''), [busy, setBusy] = useState(true), [failure, setFailure] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const generation = useRef(0), resetNeeded = useRef(false), resetPending = useRef<Promise<void> | null>(null), callback = useRef(onResolved);
  useEffect(() => { callback.current = onResolved; }, [onResolved]);

  function receive(next: IdentityView) {
    if (next.autenticada || next.personaId !== person) throw new ApiError(502);
    setView(next); setValues(next.valoresDeclarados); setErrors({}); setFailure(''); setBusy(next.estado === 'CONSULTANDO');
    callback.current?.(next);
  }
  function fail(error: unknown) {
    setBusy(false);
    setFailure(error instanceof ApiError && error.status === 429 ? 'Espera unos minutos antes de revisar otro RUN.'
      : error instanceof ApiError && error.status === 400 ? 'Algunos datos de esta persona no tienen un formato válido. Revísalos e inténtalo nuevamente.'
      : 'No pudimos revisar o guardar los datos de esta persona. Inténtalo nuevamente.');
  }
  /** Consulta la proyección guardada; si la persona aún no existe en el recorrido, la crea sin RUN. */
  const abrir = () => getPerson(journey, person).catch(error => {
    if (!(error instanceof ApiError) || error.status !== 404) throw error;
    return null;
  });
  useEffect(() => {
    let active = true; const token = ++generation.current, vigente = () => active && token === generation.current;
    void abrir().then(found => found ?? (vigente() ? identifyPerson(journey, person, role) : null))
      .then(next => { if (next && vigente()) receive(next); }).catch(error => { if (vigente()) fail(error); });
    return () => { active = false; generation.current++; };
    // El rol y la persona son inmutables para cada tarjeta; las funciones de retorno se guardan por referencia.
  }, [journey, person, role]);
  useEffect(() => {
    if (view?.estado !== 'CONSULTANDO' || failure) return;
    let active = true; const token = generation.current, vigente = () => active && token === generation.current;
    const timer = window.setTimeout(() => { void getPerson(journey, person).then(next => { if (vigente()) receive(next); }).catch(error => { if (vigente()) fail(error); }); }, 2000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [view, failure, journey, person]);

  function invalidate() {
    if (view) resetNeeded.current = true;
    generation.current++; setView(null); setValues({}); setErrors({}); setFailure('');
    callback.current?.(null);
  }
  async function reset() {
    if (!resetNeeded.current) return;
    if (!resetPending.current) resetPending.current = resetPerson(journey, person);
    try { await resetPending.current; resetNeeded.current = false; } finally { resetPending.current = null; }
  }
  async function review(withoutRun = false): Promise<IdentityView | null> {
    if (busy) return null;
    const token = ++generation.current; setErrors({}); setFailure('');
    if (!withoutRun && (numero || dv) && !validRun(runNumber(numero), dv)) { setErrors({ run: 'Revisa el número y dígito verificador del RUN.' }); return null; }
    setBusy(true);
    try {
      await reset();
      const conRun = !withoutRun && !!numero, next = await identifyPerson(journey, person, role, conRun ? runNumber(numero) : undefined, conRun ? dv : undefined);
      if (token !== generation.current) return null;
      receive(next); return next;
    } catch (error) { if (token === generation.current) fail(error); return null; }
  }
  async function refresh() {
    const token = ++generation.current; setBusy(true);
    try { const next = await abrir() ?? await identifyPerson(journey, person, role); if (token === generation.current) receive(next); }
    catch (error) { if (token === generation.current) fail(error); }
  }
  async function save({ reuse = false }: { reuse?: boolean } = {}): Promise<IdentityView | null> {
    if (busy) return null;
    const current = view?.estado === 'REVISADO' ? view : await review();
    if (!current || current.estado !== 'REVISADO') return null;
    const input = Object.fromEntries(Object.entries(view ? values : current.valoresDeclarados)
      .map(([key, value]) => [key, value && key !== 'edad' && campos.some(c => c.key === key) ? normalizeName(value) : value])) as Declarations;
    if (view) setValues(input);
    const problems: Record<string, string> = {};
    for (const { key } of campos) { const found = input[key] ? problema(key, input[key]!) : null; if (found) problems[key] = found; }
    if (Object.keys(problems).length) { setErrors(problems); document.getElementById(id(campos.find(c => problems[c.key])!.suffix))?.focus(); return null; }
    const declared = Object.fromEntries(visibles(current).filter(c => input[c.key] !== undefined).map(c => [c.key, input[c.key]])) as Declarations;
    if (reuse && Object.entries(declared).every(([key, value]) => (value || '').trim() === (current.valoresDeclarados[key as IdentityField] || ''))) return current;
    const token = ++generation.current; setBusy(true);
    try {
      const next = await declarePerson(journey, person, declared);
      if (token !== generation.current) return null;
      receive(next); return next;
    } catch (error) { if (token === generation.current) fail(error); return null; }
  }
  useImperativeHandle(identityRef, () => ({ save }));

  const visibles = (v: IdentityView | null) => campos.filter(c => (role === 'AFECTADO_NNA' || c.key !== 'edad') && !!v?.camposFaltantes.includes(c.key));
  const preserved = !!view?.runInformado && !numero && !dv;
  function changed(which: 'numero' | 'dv', next: string) {
    if (busy) return;
    invalidate();
    if (which === 'numero') setNumero(formatRunNumber(next)); else setDv(next.replace(/[^0-9Kk]/g, '').slice(0, 1).toUpperCase());
  }
  function paste(text: string): boolean {
    const parsed = pastedRun(text);
    if (busy || !parsed) return false;
    invalidate(); setNumero(formatRunNumber(parsed.numero)); setDv(parsed.dv); return true;
  }
  function edit(key: IdentityField, value: string) {
    setValues(old => ({ ...old, [key]: value }));
    setErrors(old => {
      const immediate = key === 'edad' ? null : typingProblem(key, value);
      if (immediate) return { ...old, [key]: immediate };
      return old[key] && problema(key, value) === old[key] ? old : sin(old, key);
    });
  }
  function leave(key: IdentityField, value: string) {
    const clean = key === 'edad' ? value : normalizeName(value);
    if (clean !== value) setValues(old => ({ ...old, [key]: clean }));
    const found = problema(key, clean); setErrors(old => found ? { ...old, [key]: found } : sin(old, key));
  }
  const retry = () => void (view?.estado === 'REVISADO' ? save() : view?.estado === 'CONSULTANDO' || preserved || (!numero && !dv) ? refresh() : review());
  const estado = busy ? 'Estamos revisando los datos…' : failure || (view?.runInformado ? view.mensaje : '');

  return <>
    {preserved ? <div><p>Ya se informó un RUN para esta persona.</p><button type="button" className="boton boton-texto" disabled={busy} onClick={invalidate}>Corregir RUN</button></div>
      : <details className="desplegable" open={!!numero || !!dv || !!errors.run || undefined}><summary><Icono nombre="mas" />Agregar su RUN, si lo sabes</summary>
        <CampoRun id={id('run')} etiqueta="RUN" opcional ayuda="Queda registrado como un dato declarado por ti." numero={numero} dv={dv} error={errors.run} disabled={busy} onNumero={valor => changed('numero', valor)} onDv={valor => changed('dv', valor)} onPegar={paste} />
        <div className="acciones"><button type="button" className="boton boton-secundario boton-chico" aria-busy={busy || undefined} disabled={busy} onClick={() => { void review(); }}>Revisar RUN</button>
          {(numero || dv) && <button type="button" className="boton boton-texto" disabled={busy} onClick={() => { invalidate(); setNumero(''); setDv(''); void review(true); }}>Continuar sin RUN</button>}</div>
      </details>}
    {visibles(view).length > 0 && <div className="pareja">{visibles(view).map(c => <Campo key={c.key} id={id(c.suffix)} etiqueta={c.label} opcional={role === 'ADULTO_RELACIONADO' ? 'si lo sabes' : c.hint} error={errors[c.key]}>{accesibles =>
      <input {...accesibles} type={c.key === 'edad' ? 'number' : 'text'} {...(c.key === 'edad' ? { min: 0, max: 17, inputMode: 'numeric' as const } : { autoCapitalize: 'words', spellCheck: false })} maxLength={c.key === 'edad' ? 2 : NAME_MAX_LENGTH} autoComplete="off"
        value={values[c.key] || ''} disabled={busy} onBlur={evento => leave(c.key, evento.target.value)} onChange={evento => edit(c.key, evento.target.value)} />}</Campo>)}</div>}
    {children}
    <div className={`estado${busy ? ' is-busy' : failure ? ' is-error' : ''}`} id={id('lookup')} role="status" aria-live="polite" hidden={!estado}>{busy && <span className="girando" aria-hidden="true" />}{estado}</div>
    {failure && <div><button type="button" className="boton boton-secundario boton-chico" disabled={busy} onClick={retry}>Volver a intentar</button></div>}
  </>;
}
