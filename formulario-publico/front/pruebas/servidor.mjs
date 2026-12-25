/**
 * Servidor de demostración y pruebas: entrega `dist/` con las cabeceras del backend (CSP, compresión y caché) y simula
 * en memoria la API ciudadana. Solo datos sintéticos, sin proveedores ni persistencia; escucha únicamente en loopback.
 *
 *   node pruebas/servidor.mjs [puerto]          →  http://localhost:4400
 *
 * Escenarios (cookie `escenario`, combinables con «+», o visitando /escenario?es=cerrado+lento):
 *   lento · cerrado · limite · caido · envio-falla · envio-perdido · siger-pendiente · sin-multimedia · cu-fuera
 * RUN sintéticos: 12.345.678-5 pide nombres · 11.111.111-1 completo · 22.222.222-2 parcial · 7.654.321-6 mayor de edad (NNA)
 */
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = path.resolve(import.meta.dirname, '../dist');
const TIPOS = { '.html': 'text/html;charset=UTF-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain' };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://accounts.claveunica.gob.cl";
const MB = 1024 * 1024, POLITICA = {
  habilitada: true, limites: { cantidad: 12, total: 250 * MB, bloque: 256 * 1024, imagen: 25 * MB, documento: 50 * MB, audio: 75 * MB, video: 150 * MB }, deshabilitados: { doc: 'NO_HABILITADO' },
  formatos: [['pdf', 'application/pdf', 'DOCUMENTO', 50], ['docx', 'application/vnd', 'DOCUMENTO', 50], ['txt', 'text/plain', 'DOCUMENTO', 50], ['png', 'image/png', 'IMAGEN', 25], ['jpg', 'image/jpeg', 'IMAGEN', 25], ['jpeg', 'image/jpeg', 'IMAGEN', 25], ['webp', 'image/webp', 'IMAGEN', 25], ['mp3', 'audio/mpeg', 'AUDIO', 75], ['mp4', 'video/mp4', 'VIDEO', 150]].map(([extension, tipo, categoria, maximo]) => ({ extension, tipo, categoria, maximo: maximo * MB })),
};
const PERSONA_CU = { run: '12345678-5', nombres: 'CAMILA ANDREA', apellidos: 'SOTO ROJAS', nombresComponentes: ['CAMILA', 'ANDREA'], apellidosComponentes: ['SOTO', 'ROJAS'], runNumero: '12345678', runDv: '5' };
const NOMBRES = ['primerNombre', 'segundoNombre', 'primerApellido', 'segundoApellido'];
const b64 = valor => Buffer.from(JSON.stringify(valor)).toString('base64url');
const firmado = (keyId, contenido) => ({ algoritmo: 'Ed25519', keyId, payload: b64(contenido), firma: createHash('sha256').update(JSON.stringify(contenido)).digest('base64url') });
class Fallo extends Error { constructor(estado) { super(String(estado)); this.estado = estado; } }

function vista(id, rol, { run, cu, extranjera } = {}) {
  const nna = id === 'presentador-nna' || rol === 'AFECTADO_NNA', presenta = rol === 'PRESENTADOR';
  let faltan = cu ? ['fechaNacimiento', 'sexo'] : [...NOMBRES, ...(nna ? ['edad'] : presenta ? ['fechaNacimiento', 'sexo'] : []), ...(extranjera ? ['nacionalidad', 'tipoDocumento', 'numeroDocumento'] : [])];
  if (run === '11111111') faltan = []; if (run === '22222222') faltan = ['segundoApellido'];
  const obligatorios = presenta && !cu ? ['primerNombre', 'primerApellido', ...(extranjera ? ['nacionalidad', 'tipoDocumento', 'numeroDocumento'] : [])].filter(c => faltan.includes(c)) : [];
  return { personaId: id, estado: 'REVISADO', autenticada: !!cu, runInformado: !!cu || !!run, camposFaltantes: faltan, camposObligatorios: obligatorios, valoresDeclarados: {}, mensaje: 'Completa los datos solicitados. La revisión del RUN no acredita tu identidad.' };
}

export function crearServidor() {
  const sesiones = new Map();
  const nueva = () => ({ csrf: randomUUID(), autenticada: false, recorrido: null, personas: new Map(), adjuntos: [], cargas: new Map(), revision: 0, envio: null, antecedente: null, registro: [] });
  async function api(sesion, metodo, ruta, cuerpo, req, es) {
    const json = () => { try { return JSON.parse(cuerpo.toString() || 'null'); } catch { throw new Fallo(400); } };
    if (es('caido')) throw new Fallo(503);
    if (metodo !== 'GET' && req.headers['x-csrf-token'] !== sesion.csrf) throw new Fallo(403);
    if (metodo !== 'GET') sesion.registro.push(`${metodo} ${ruta}`);
    if (ruta === '/api/session') return { authenticated: sesion.autenticada, identity: sesion.autenticada ? PERSONA_CU : null, environment: 'SANDBOX', loginAvailable: !es('cu-fuera'), certificationMode: es('certificacion') };
    if (ruta === '/api/csrf') return { token: sesion.csrf, parameterName: '_csrf', headerName: 'X-CSRF-TOKEN' };
    if (ruta === '/api/formulario/capacidades') return { disponible: true, avisoAdulto: 'ADULTO_DEMO', avisoNna: 'NNA_DEMO' };
    if (ruta === '/api/formulario/recepcion/capacidades') return { nna: !es('cerrado'), adultos: !es('cerrado'), multimedia: !es('sin-multimedia') };
    if (ruta === '/api/formulario/actual') { if (sesion.derivado) throw new Fallo(410); if (!sesion.recorrido) throw new Fallo(404); return sesion.recorrido; }
    if (ruta === '/api/formulario/recorridos' && metodo === 'POST') {
      if (es('limite')) throw new Fallo(429);
      const { tipo, avisoVersion, aceptaCanalDigital } = json();
      Object.assign(sesion, { derivado: false, personas: new Map(), adjuntos: [], cargas: new Map(), envio: null, recorrido: { id: randomUUID(), tipo, avisoVersion, aceptaCanal: aceptaCanalDigital, estado: 'BORRADOR', venceEn: new Date(Date.now() + 144e5).toISOString() } });
      return sesion.recorrido;
    }
    const estadoEnvio = () => {
      const e = sesion.envio, listo = Date.now() - e.en > 9000 && !es('siger-pendiente'), folio = 'COM-2026000123';
      return { id: e.id, estado: listo ? 'REGISTRADA_SIGER' : 'PENDIENTE_REGISTRO_SIGER', custodia: e.custodia, registro: listo ? { registro: { folio }, comprobante: firmado('siger-demo', { emisor: 'SIGER', hecho: 'REGISTRO', folio, operacionPublicaId: e.id, registradaEn: new Date(e.en + 9000).toISOString(), canalOrigen: 'FORMULARIO_PUBLICO' }) } : null };
    };
    const consulta = /^\/api\/formulario\/comunicaciones\/([^/]+)(\/resumen)?$/.exec(ruta);
    if (consulta) {
      if (sesion.envio?.id !== decodeURIComponent(consulta[1])) throw new Fallo(404);
      if (!consulta[2]) return estadoEnvio();
      const { cuerpo: c, en } = sesion.envio, tipo = sesion.recorrido.tipo;
      return { ...estadoEnvio(), archivosRetirados: [], contenido: { version: '1.1', tipo, recibidaEn: new Date(en).toISOString(), campos: c.campos, relaciones: c.personas, instituciones: c.instituciones, personas: [...sesion.personas.values()], identidadAutenticada: tipo === 'ADULTO_CU' ? { run: PERSONA_CU.run, nombres: PERSONA_CU.nombres, apellidos: PERSONA_CU.apellidos } : null, adjuntos: sesion.adjuntos.map(({ id, nombre, tamanio, sha256, tipo: t }) => ({ id, nombre, tamanio, sha256, tipo: t ?? null })) } };
    }
    if (ruta.startsWith('/api/antecedentes/')) {
      if (ruta.endsWith('/canje')) { sesion.antecedente = { estado: 'LISTA' }; return null; }
      const base = { textoSolicitado: null, folioSiger: null, venceEn: null, recorrido: null, avisoVersion: null, comprobante: null }, a = sesion.antecedente;
      if (!a) return { ...base, estado: 'SIN_ENLACE' };
      if (!sesion.autenticada) return { ...base, estado: 'REQUIERE_CLAVEUNICA' };
      sesion.recorrido ??= { id: randomUUID(), tipo: null, avisoVersion: 'ADULTO_DEMO', aceptaCanal: true, estado: 'BORRADOR', venceEn: new Date(Date.now() + 144e5).toISOString() };
      if (ruta.endsWith('/aporte')) { a.estado = 'ENTREGADA'; a.comprobante = { id: randomUUID(), estado: 'PENDIENTE_REGISTRO_SIGER', recibidaEn: new Date().toISOString(), adjuntos: sesion.adjuntos.length, conTexto: !!json().texto }; }
      return { ...base, estado: a.estado, textoSolicitado: 'Necesitamos una copia del certificado de alumno regular y el nombre del establecimiento.\n\nSi no tienes el certificado, cuéntanos cuándo podrías conseguirlo.', folioSiger: 'COM-2026000098', venceEn: new Date(Date.now() + 6048e5).toISOString(), recorrido: sesion.recorrido.id, avisoVersion: 'ADULTO_DEMO', comprobante: a.comprobante ?? null };
    }
    const propio = /^\/api\/formulario\/recorridos\/([^/]+)(\/.*)?$/.exec(ruta);
    if (!propio || sesion.recorrido?.id !== propio[1]) throw new Fallo(404);
    const resto = propio[2] || '', persona = /^\/personas\/([^/]+)(?:\/(identificacion|declaracion))?$/.exec(resto);
    if (resto === '' && metodo === 'DELETE') { sesion.recorrido = null; return null; }
    if (resto === '/identificacion-extranjera') { const v = vista('presentador-adulto', 'PRESENTADOR', { extranjera: true }); sesion.personas.set(v.personaId, v); return v; }
    if (persona) {
      const [, id, accion] = persona;
      if (metodo === 'GET') { if (!sesion.personas.has(id)) throw new Fallo(404); return sesion.personas.get(id); }
      if (metodo === 'DELETE') { sesion.personas.delete(id); return null; }
      if (accion === 'identificacion') {
        const { rol, runNumero } = json();
        if (runNumero) await new Promise(r => setTimeout(r, 700));
        if (runNumero === '7654321' && id === 'presentador-nna') { sesion.derivado = true; sesion.recorrido = null; throw new Fallo(410); }
        const v = vista(id, rol, { run: runNumero, cu: sesion.recorrido.tipo === 'ADULTO_CU' && rol === 'PRESENTADOR' }); sesion.personas.set(id, v); return v;
      }
      const previa = sesion.personas.get(id), { atributos } = json();
      if (!previa || Object.keys(atributos).some(k => !previa.camposFaltantes.includes(k))) throw new Fallo(400);
      const v = { ...previa, valoresDeclarados: Object.fromEntries(Object.entries(atributos).filter(([, valor]) => valor?.trim()).map(([k, valor]) => [k, valor.trim()])) }; sesion.personas.set(id, v); return v;
    }
    if (resto === '/comunicacion') { if (!sesion.envio) throw new Fallo(404); return estadoEnvio(); }
    if (resto === '/comunicaciones') {
      const id = req.headers['idempotency-key'], falla = es('envio-falla') && !sesion.fallo; sesion.fallo = falla || sesion.fallo;
      if (falla) throw new Fallo(503);
      sesion.envio ??= { id, en: Date.now(), cuerpo: json(), custodia: firmado('formulario-demo', { emisor: 'FORMULARIO_PUBLICO', tipoRecepcion: 'COMUNICACION', id, recibidaEn: new Date().toISOString(), version: '1.1' }) };
      sesion.recorrido = { ...sesion.recorrido, estado: 'RECIBIDO' };
      if (es('envio-perdido') && !sesion.perdido) { sesion.perdido = true; throw new Fallo(502); } // Recibida, pero la respuesta no llega.
      return estadoEnvio();
    }
    const manifiesto = () => ({ revision: `r${sesion.revision}`, archivos: sesion.adjuntos });
    if (resto === '/adjuntos') {
      if (metodo === 'DELETE') { sesion.adjuntos = []; return null; }
      if (metodo === 'POST') sesion.adjuntos = [...cuerpo.toString('latin1').matchAll(/filename="([^"]+)"/g)].map(m => ({ id: randomUUID(), nombre: Buffer.from(m[1], 'latin1').toString(), tamanio: 2456, sha256: 'a'.repeat(64), estado: 'VALIDADO', tipo: 'text/plain' }));
      return sesion.adjuntos;
    }
    if (resto === '/multimedia/politica') return POLITICA;
    if (resto === '/multimedia/manifiesto') {
      if (metodo === 'POST') { const { ids, base } = json(); if (base !== `r${sesion.revision}`) throw new Fallo(409); const todos = [...sesion.adjuntos, ...[...sesion.cargas.values()].map(c => c.archivo).filter(Boolean)]; sesion.adjuntos = ids.map(id => todos.find(a => a.id === id)); sesion.revision++; }
      return manifiesto();
    }
    const adjunto = /^\/adjuntos\/([^/]+)\/vista$/.exec(resto);
    if (adjunto) { const original = sesion.adjuntos.find(a => a.id === adjunto[1]); if (!original) throw new Fallo(404); return { version: '1', origen: 'INGRESO_CIUDADANO', original, representacion: /png|jpe?g|webp|pdf/i.test(original.nombre) ? 'IMAGEN_DERIVADA' : 'DESCARGA', originalInline: false, descargable: true, huellaDerivada: null, tamanioDerivada: null }; }
    if (/^\/adjuntos\/[^/]+(\/representacion)?$/.test(resto)) return readFile(path.join(dist, 'favicon.png'));
    const publica = c => ({ ...c });
    if (resto === '/cargas') {
      if (metodo === 'GET') return [...sesion.cargas.values()].filter(c => !sesion.adjuntos.some(a => a.id === c.id)).map(publica);
      const { nombre, tamanio, sha256 } = json(), bloque = POLITICA.limites.bloque, existente = [...sesion.cargas.values()].find(c => c.sha256 === sha256);
      if (existente) return publica(existente);
      const c = { id: randomUUID(), nombre, tamanio, sha256, recibidos: 0, bloque, estado: 'RECIBIENDO', error: null, bloquesFaltantes: Array.from({ length: Math.ceil(tamanio / bloque) }, (_, i) => i), archivo: null }; sesion.cargas.set(c.id, c); return publica(c);
    }
    const carga = /^\/cargas\/([^/]+)(?:\/(finalizar|bloques\/(\d+)))?$/.exec(resto), c = carga && sesion.cargas.get(carga[1]);
    if (!c) throw new Fallo(404);
    if (metodo === 'DELETE') { sesion.cargas.delete(c.id); return null; }
    if (carga[3]) { await new Promise(r => setTimeout(r, 60)); c.recibidos += cuerpo.length; c.bloquesFaltantes = c.bloquesFaltantes.filter(i => i !== Number(carga[3])); return publica(c); }
    if (carga[2] === 'finalizar') { c.estado = 'ANALIZANDO'; setTimeout(() => { if (/rechaz|virus/i.test(c.nombre)) c.estado = 'RECHAZADO'; else { c.estado = 'VALIDADO'; c.archivo = { id: c.id, nombre: c.nombre, tamanio: c.tamanio, sha256: c.sha256, estado: 'VALIDADO', tipo: POLITICA.formatos.find(f => c.nombre.toLowerCase().endsWith(f.extension))?.tipo }; } }, 900); }
    return publica(c);
  }
  async function estatico(res, url, acepta) {
    const relativa = url.pathname === '/' || url.pathname === '/antecedentes' ? 'index.html' : url.pathname.slice(1), archivo = path.resolve(dist, relativa);
    if (!archivo.startsWith(dist + path.sep)) throw new Fallo(404);
    const extension = path.extname(archivo), inmutable = url.pathname.startsWith('/assets/');
    for (const [codificacion, sufijo] of [['br', '.br'], ['', '']]) {
      if (codificacion && !acepta.includes(codificacion)) continue;
      const contenido = await readFile(archivo + sufijo).catch(() => null); if (!contenido) continue;
      res.writeHead(200, { 'Content-Type': TIPOS[extension] || 'application/octet-stream', 'Content-Length': contenido.length, Vary: 'Accept-Encoding', 'Cache-Control': inmutable ? 'max-age=31536000, private, immutable' : 'no-store', ...(codificacion ? { 'Content-Encoding': codificacion } : {}) }); res.end(contenido); return;
    }
    throw new Fallo(404);
  }
  return Object.assign(createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost'), cookies = Object.fromEntries((req.headers.cookie || '').split(/; */).map(c => c.split('=')));
    const escenarios = decodeURIComponent(cookies.escenario || '').split('+'), es = nombre => escenarios.includes(nombre);
    res.setHeader('Content-Security-Policy', CSP); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
    if (!sesiones.has(cookies.DEMO)) { cookies.DEMO = randomUUID(); sesiones.set(cookies.DEMO, nueva()); res.setHeader('Set-Cookie', `DEMO=${cookies.DEMO}; Path=/; HttpOnly; SameSite=Lax`); }
    const sesion = sesiones.get(cookies.DEMO), partes = []; for await (const parte of req) partes.push(parte);
    try {
      if (url.pathname === '/escenario') { res.writeHead(303, { 'Set-Cookie': `escenario=${encodeURIComponent((url.searchParams.get('es') || '').replaceAll(' ', '+'))}; Path=/`, Location: '/' }); res.end(); return; }
      if (url.pathname === '/registro') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ sesion: sesion.csrf, solicitudes: sesion.registro, envio: sesion.envio?.cuerpo ?? null })); return; }
      if (url.pathname === '/auth/logout') { if (req.method !== 'POST' || ![req.headers['x-csrf-token'], new URLSearchParams(Buffer.concat(partes).toString()).get('_csrf')].includes(sesion.csrf)) throw new Fallo(403); sesiones.set(cookies.DEMO, nueva()); res.writeHead(302, { Location: '/?session=closed' }); res.end(); return; }
      if (url.pathname === '/oauth2/authorization/claveunica') { res.writeHead(200, { 'Content-Type': TIPOS['.html'] }); res.end('<!doctype html><html lang="es"><meta charset="utf-8"><title>Simulación</title><h1>Simulación local</h1><p>Aquí se abriría el sitio oficial de ClaveÚnica. No ingreses credenciales.</p><p><a id="volver-ok" href="/redirect?ok=1">Volver con identidad sintética</a></p><p><a id="volver-error" href="/redirect">Volver con error</a></p></html>'); return; }
      if (url.pathname === '/redirect') { sesion.autenticada = url.searchParams.has('ok'); res.writeHead(302, { Location: sesion.autenticada ? sesion.antecedente ? '/antecedentes' : '/' : '/?auth=failed' }); res.end(); return; }
      if (!url.pathname.startsWith('/api/')) { await estatico(res, url, req.headers['accept-encoding'] || ''); return; }
      if (es('lento')) await new Promise(r => setTimeout(r, 1500));
      const valor = await api(sesion, req.method, url.pathname, Buffer.concat(partes), req, es);
      res.setHeader('Cache-Control', 'no-store');
      if (Buffer.isBuffer(valor)) { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(valor); return; }
      if (valor === null) { res.writeHead(204); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(valor));
    } catch (error) {
      if (!(error instanceof Fallo)) console.error(error);
      res.writeHead(error.estado || 500, { 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store' }); res.end(`{"status":${error.estado || 500}}`);
    }
  }), { sesiones });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const puerto = Number(process.argv[2] || 4400);
  crearServidor().listen(puerto, '127.0.0.1', () => console.log(`Demostración con datos sintéticos: http://localhost:${puerto}`));
}
