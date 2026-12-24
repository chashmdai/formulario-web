import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Ref } from 'react';
import type { Session } from '../api';
import { ApiError } from '../api';
import { declarePerson, getPerson, identifyPerson, identifyForeignPerson, resetPerson } from './api';
import type { Declarations, IdentificationRequest, IdentityField, IdentityView, Journey } from './api';
import { isAdultDerivation } from './derivation';
import { canonicalNationality, validNationality } from './nationality';
import { birthDateProblem, documentNumberProblem, isNameField, nameProblem, normalizeDocumentNumber, normalizeName, typingProblem } from './personalData';
import { formatRunNumber, pastedRun, runNumber, validRun } from './run';

/**
 * `save()` confirma siempre con el servidor. `save({reuse: true})` (cambio de paso) valida localmente igual, pero
 * omite el POST cuando las declaraciones coinciden exactamente con la última vista confirmada por el servidor.
 */
export interface IdentificationHandle { save: (options?: {reuse?: boolean}) => Promise<IdentityView | null> }
export interface OpcionesIdentificacion {
  journey: Journey; session: Session | null; nna?: boolean;
  identityRef?: Ref<IdentificationHandle>; onResolved?: (view: IdentityView | null) => void;
  /** Solo NNA: el servidor invalidó el recorrido por edad registral; el contenedor redirige sin avisos. */
  onDerived?: () => void;
  /** Problemas vigentes por identificador de campo, para el resumen de la etapa. */
  onErrores?: (errores: Record<string, string>) => void;
}
export const metadata: {key: IdentityField; suffix: string; label: string; type?: string; help?: string; hint?: string}[] = [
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

const FALTANTES: Partial<Record<IdentityField, string>> = {primerNombre: 'Escribe tu primer nombre.', primerApellido: 'Escribe tu primer apellido.', nacionalidad: 'Elige tu nacionalidad.', tipoDocumento: 'Elige el tipo de documento.', numeroDocumento: 'Escribe el número del documento.'};

/**
 * Identificación de quien presenta la comunicación: restauración, consulta automática del RUN, declaración y
 * concurrencia con el servidor. No contiene presentación; solo maneja declaraciones propias o la identidad de la sesión.
 */
export function useIdentificacion({journey, session, nna = false, identityRef, onResolved, onDerived, onErrores}: OpcionesIdentificacion) {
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
  useEffect(() => { onErrores?.(Object.fromEntries(Object.entries(errors).map(([key, message]) => [`${prefix}-${metadata.find(m => m.key === key)?.suffix ?? key}`, message]))); }, [errors, onErrores, prefix]);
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
    // Pasar por un campo vacío no borra el aviso de que falta completarlo.
    if (!clean) return;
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
    for (const key of current.camposObligatorios) if (!(input[key] || '').trim()) problems[key] = FALTANTES[key] ?? 'Completa este campo.';
    for (const [key, value] of Object.entries(input)) {
      if (!value) continue;
      const problem = problemFor(key, value);
      if (problem) problems[key] = problem;
      if(key==='nacionalidad'&&!validNationality(value))problems[key]='Selecciona un país o completa Otra / situación especial.';
      if (key === 'edad' && (!/^\d{1,2}$/.test(value) || Number(value) > 17)) problems[key] = 'Indica una edad entre 0 y 17 años, o deja el campo en blanco.';
    }
    setErrors(problems);
    if (Object.keys(problems).length) return null;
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
  function pasteRun(text: string): boolean {
    const parsed = pastedRun(text);
    if (busy || cu || !parsed) return false;
    invalidate(); setNumero(formatRunNumber(parsed.numero)); setDv(parsed.dv);
    return true;
  }
  return {prefix, cu, identity, numero, dv, knowsRun, foreign, view, values, errors, phase, busy, failure, restored,
    edit, leave, review, refresh, invalidate, changeIdentification, changeRun, changeKnowsRun, pasteRun};
}
