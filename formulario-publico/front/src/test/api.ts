import { vi } from 'vitest';
import type { Csrf, Session } from '../api';
import type { IdentityField, IdentityView, Journey, JourneyKind } from '../formulario/api';
import type { Attachment, SubmissionState } from '../formulario/submission';

export const RECORRIDO = '11111111-1111-4111-8111-111111111111';
export const respuesta = (cuerpo: unknown, estado = 200) => new Response(estado === 204 ? null : JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } });
const CSRF: Csrf = { token: 'csrf-controlado', parameterName: '_csrf', headerName: 'X-CSRF-TOKEN' };
export const IDENTIDAD_CU = { run: '12345678-5', nombres: 'NOMBRE CU', apellidos: 'APELLIDO CU', nombresComponentes: ['NOMBRE', 'CU'], apellidosComponentes: ['APELLIDO', 'CU'] };
const NOMBRES: IdentityField[] = ['primerNombre', 'segundoNombre', 'primerApellido', 'segundoApellido'];

/** Doble en memoria de la API ciudadana: mismas rutas, cabeceras exigidas y respuestas. Cualquier otra solicitud falla. */
export function simularApi(inicial: Partial<ReturnType<typeof estadoBase>> = {}) {
  const e = { ...estadoBase(), ...inicial }, personas = new Map<string, IdentityView>();
  const envios: { key: string; body: unknown }[] = [], solicitudes: { path: string; method: string; body: Record<string, unknown> | null }[] = [];
  const recorrido = (): Journey => ({ id: RECORRIDO, tipo: e.tipo, avisoVersion: e.tipo === 'NNA' ? 'NNA_LAB_1' : 'ADULTO_LAB_1', aceptaCanal: e.tipo !== 'NNA', estado: e.recibido ? 'RECIBIDO' : 'BORRADOR', venceEn: '2026-10-25T00:00:00Z' });
  function identificar(id: string, rol: string, run: unknown): IdentityView {
    const cu = e.cu && rol === 'PRESENTADOR', nna = id === 'presentador-nna' || rol === 'AFECTADO_NNA';
    const campos: IdentityField[] = cu ? ['fechaNacimiento', 'sexo'] : [...NOMBRES, ...(nna ? ['edad'] as const : rol === 'PRESENTADOR' ? ['fechaNacimiento', 'sexo'] as const : [])];
    return { personaId: id, estado: 'REVISADO', autenticada: cu, runInformado: cu || !!run, camposFaltantes: campos, camposObligatorios: rol === 'PRESENTADOR' && !cu ? ['primerNombre', 'primerApellido'] : [], valoresDeclarados: {}, mensaje: 'Completa los datos solicitados.' };
  }
  async function atender(entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const path = String(entrada), method = init?.method || 'GET', body = typeof init?.body === 'string' ? JSON.parse(init.body) : null, headers = (init?.headers || {}) as Record<string, string>;
    solicitudes.push({ path, method, body });
    const especial = await e.antes(path, method, body); if (especial) return especial;
    if (path === '/api/csrf') return respuesta(CSRF);
    if (path === '/api/session') return respuesta({ authenticated: e.cu, identity: e.cu ? IDENTIDAD_CU : null, environment: 'SANDBOX', loginAvailable: e.ingresoCu } satisfies Session);
    if (method !== 'GET' && headers['X-CSRF-TOKEN'] !== CSRF.token) throw new Error(`Mutación sin CSRF: ${path}`);
    if (path === '/auth/logout') return respuesta({});
    if (path === '/api/formulario/capacidades') return respuesta({ disponible: e.disponible, avisoNna: 'NNA_LAB_1', avisoAdulto: 'ADULTO_LAB_1' });
    if (path === '/api/formulario/recepcion/capacidades') return respuesta({ nna: e.recepcion, adultos: e.recepcion });
    if (path === '/api/formulario/actual') return e.existe ? respuesta(recorrido()) : respuesta({}, 404);
    if (path === '/api/formulario/recorridos' && method === 'POST') { e.existe = true; e.tipo = body.tipo; return respuesta(recorrido()); }
    if (path.endsWith('/identificacion-extranjera')) {
      const v: IdentityView = { ...identificar('presentador-adulto', 'PRESENTADOR', null), camposFaltantes: ['primerNombre', 'primerApellido', 'nacionalidad', 'tipoDocumento', 'numeroDocumento'], camposObligatorios: ['primerNombre', 'primerApellido', 'nacionalidad', 'tipoDocumento', 'numeroDocumento'] };
      personas.set(v.personaId, v); return respuesta(v);
    }
    const persona = /\/personas\/([^/]+)(?:\/(identificacion|declaracion))?$/.exec(path);
    if (persona) {
      const [, id, accion] = persona;
      if (method === 'GET') return personas.has(id) ? respuesta(personas.get(id)) : respuesta({}, 404);
      if (method === 'DELETE') { personas.delete(id); return respuesta(null, 204); }
      const v = accion === 'identificacion' ? identificar(id, body.rol, body.runNumero) : { ...personas.get(id)!, valoresDeclarados: body.atributos };
      personas.set(id, v); return respuesta(v);
    }
    if (path.endsWith('/adjuntos')) {
      if (method === 'POST') { if (headers['Content-Type']) throw new Error('Multipart sin límite del navegador'); e.adjuntos = (init!.body as FormData).getAll('archivos').map((f, i) => ({ id: `22222222-2222-4222-8222-22222222222${i}`, nombre: (f as File).name, tamanio: (f as File).size, sha256: 'a'.repeat(64), estado: 'VALIDADO' })); }
      if (method === 'DELETE') { e.adjuntos = []; return respuesta(null, 204); }
      return respuesta(e.adjuntos);
    }
    if (path.endsWith('/comunicaciones') && method === 'POST') {
      envios.push({ key: headers['Idempotency-Key'], body });
      if (e.fallaEnvio) { e.fallaEnvio = false; return respuesta({}, 503); }
      e.recibido = { id: headers['Idempotency-Key'], estado: 'PENDIENTE_REGISTRO_SIGER', custodia: { algoritmo: 'Ed25519', keyId: 'test', payload: 'sello-sintetico', firma: 'firma-sintetica' }, registro: null };
      if (e.pierdeRespuesta) { e.pierdeRespuesta = false; throw new TypeError('Respuesta perdida controlada'); }
      return respuesta(e.recibido);
    }
    if (path.endsWith('/resumen')) return e.resumen ? respuesta(e.resumen) : respuesta({}, 404);
    if (path.endsWith('/comunicacion') || path.startsWith('/api/formulario/comunicaciones/')) return e.recibido ? respuesta(e.recibido) : respuesta({}, 404);
    throw new Error(`Solicitud inesperada en prueba: ${method} ${path}`);
  }
  vi.spyOn(window, 'fetch').mockImplementation(atender);
  return { estado: e, personas, envios, solicitudes, posts: (sufijo: RegExp) => solicitudes.filter(s => s.method === 'POST' && sufijo.test(s.path)) };
}
function estadoBase() {
  return {
    tipo: 'NNA' as JourneyKind, existe: false, cu: false, ingresoCu: true, disponible: true, recepcion: true, fallaEnvio: false, pierdeRespuesta: false,
    recibido: null as SubmissionState | null, resumen: null as unknown, adjuntos: [] as Attachment[],
    /** Permite que una prueba responda antes que el doble; `null` deja seguir. */
    antes: (async () => null) as (path: string, method: string, body: Record<string, unknown> | null) => Promise<Response | null>,
  };
}
