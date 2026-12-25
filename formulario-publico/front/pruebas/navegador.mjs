/**
 * Recorridos en un navegador real contra la compilación de producción (`npm run build`) y el servidor de demostración:
 * misma CSP, compresión y caché que el backend, datos sintéticos y ningún proveedor externo.
 *   npm run test:navegador            (Chromium)
 *   NAVEGADOR=webkit npm run test:navegador
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, describe, test } from 'node:test';
import * as playwright from 'playwright';
import { crearServidor } from './servidor.mjs';

const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
// Playwright inyecta estilos propios al interactuar; WebKit los informa como violación de la CSP de la página.
// Safari no conoce `interactive-widget`: lo informa y lo ignora, que es lo esperado. También informa como error de acceso las
// solicitudes que «Salir rápido» interrumpe al abandonar la página; un origen ajeno de verdad lo detecta la ruta de cada caso.
const ajeno = texto => nombreNavegador === 'webkit' && (texto.startsWith('Refused to apply a stylesheet') || texto.includes('"interactive-widget" not recognized') || texto.endsWith('due to access control checks.'));
const nombreNavegador = process.env.NAVEGADOR || 'chromium', MOVIL = { width: 390, height: 844 };
let navegador, servidor, origen;
before(async () => {
  servidor = crearServidor(); await new Promise(listo => servidor.listen(0, '127.0.0.1', listo)); origen = `http://localhost:${servidor.address().port}`;
  navegador = await playwright[nombreNavegador].launch();
});
after(async () => { await navegador?.close(); servidor?.close(); servidor?.closeAllConnections(); });

/** Abre un contexto aislado; cualquier error de página, violación de CSP o solicitud a otro origen hace fallar el caso. */
async function conPagina(t, { viewport = MOVIL, escenario = '', preferencias = {}, reducedMotion = 'reduce' } = {}, caso) {
  const contexto = await navegador.newContext({ viewport, locale: 'es-CL', timezoneId: 'America/Santiago', reducedMotion }), pagina = await contexto.newPage(), problemas = [];
  pagina.setDefaultTimeout(8000);
  if (escenario) await contexto.addCookies([{ name: 'escenario', value: encodeURIComponent(escenario), url: origen }]);
  await pagina.addInitScript(valores => { try { for (const [clave, valor] of Object.entries(valores)) localStorage.setItem(clave, valor); } catch { /* Página externa simulada. */ } }, preferencias);
  await contexto.route(url => url.origin !== origen, ruta => { if (ruta.request().url() !== 'https://www.google.com/') problemas.push(`Origen externo: ${ruta.request().url()}`); return ruta.fulfill({ contentType: 'text/html', body: '<title>Sitio neutro</title>' }); });
  pagina.on('pageerror', error => { if (!ajeno(error.message)) problemas.push(error.message); }); pagina.on('console', mensaje => { if (mensaje.type() === 'error' && !/status of (404|410|429|502|503)|ERR_INTERNET_DISCONNECTED/.test(mensaje.text()) && !ajeno(mensaje.text())) problemas.push(mensaje.text()); });
  try { await caso(pagina); assert.deepEqual(problemas, []); } finally { await contexto.unrouteAll({ behavior: 'ignoreErrors' }); await pagina.unrouteAll({ behavior: 'ignoreErrors' }); await contexto.close(); }
}
const boton = (pagina, nombre) => pagina.getByRole('button', { name: nombre, exact: true }), continuar = pagina => boton(pagina, 'Continuar').click(), titulo = (pagina, nombre) => pagina.getByRole('heading', { name: nombre, exact: true }).waitFor();
const registro = pagina => pagina.evaluate(async () => (await fetch('/registro')).json());
/** Sin desplazamiento horizontal y sin infracciones WCAG 2.2 AA detectables. */
async function sana(pagina, momento) {
  const sobra = await pagina.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); assert.ok(sobra <= 0, `${momento}: desborde horizontal de ${sobra}px`);
  // Lo que en este instante pasa bajo la cabecera o la acción fijas depende del desplazamiento, no de la página: se mide sin
  // fijarlas. Que lo enfocado no quede tapado se comprueba aparte, en la prueba de teléfono.
  await pagina.evaluate(axe); const { violations } = await pagina.evaluate(async () => { const fijos = [...document.querySelectorAll('.cabecera, .pasos-acciones')]; fijos.forEach(e => { e.style.position = 'relative'; e.style.inset = 'auto'; }); try { return await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }); } finally { fijos.forEach(e => e.removeAttribute('style')); } });
  assert.deepEqual(violations.map(v => `${momento}: ${v.id} → ${v.nodes.slice(0, 3).map(n => `${n.target} ${n.any[0]?.message ?? ''}`).join(' | ')}`), []);
}
async function contar(pagina, relato = 'Relato sintético.') { await pagina.goto(origen); await pagina.getByRole('link', { name: /Soy niño/ }).click(); await pagina.locator('#nna-story').fill(relato); }
async function hastaContacto(pagina) { await contar(pagina); await continuar(pagina); await pagina.locator('#nna-names').fill('Martina'); await pagina.locator('#nna-first').fill('Pérez'); await pagina.locator('#nna-region').selectOption('12'); await continuar(pagina); await titulo(pagina, '¿Cómo podemos contactarte?'); }
async function hastaRevision(pagina) { await hastaContacto(pagina); await pagina.locator('#nna-primary-method-unsafe').check(); await boton(pagina, 'Revisar mi comunicación').click(); await boton(pagina, 'Enviar comunicación').waitFor(); }
async function entrarAdulto(pagina) { await pagina.goto(origen); await pagina.getByRole('link', { name: /persona adulta/ }).click(); await pagina.getByRole('radio', { name: /^Acepto/ }).check(); }

describe(`Plataforma en ${nombreNavegador}`, { concurrency: 4 }, () => {
  test('NNA: cuenta, adjunta, corrige un archivo rechazado, revisa y recibe su folio', t => conPagina(t, {}, async pagina => {
    await contar(pagina, 'Primera línea.\n\nSegunda línea con ñ y “comillas”.');
    await pagina.locator('input[type=file]').setInputFiles([{ name: 'captura.png', mimeType: 'image/png', buffer: Buffer.alloc(300_000, 1) }, { name: 'rechazado.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(3000, 2) }]);
    await pagina.getByText('No se aceptó el archivo').waitFor(); await sana(pagina, 'relato con adjuntos'); await boton(pagina, 'Cancelar rechazado.pdf').click(); await boton(pagina, 'Ver archivo captura.png').click(); await pagina.getByRole('dialog', { name: 'captura.png' }).waitFor(); await sana(pagina, 'vista previa'); await pagina.keyboard.press('Escape');
    await continuar(pagina); await pagina.locator('#nna-names').waitFor(); await continuar(pagina); await pagina.getByRole('alert').waitFor(); await sana(pagina, 'errores'); assert.equal(await pagina.evaluate(() => document.activeElement.id), 'resumen-errores');
    await pagina.locator('#nna-names').fill('Martina'); await pagina.locator('#nna-first').fill('Pérez'); await pagina.locator('#nna-region').selectOption('12'); await continuar(pagina); await titulo(pagina, '¿Cómo podemos contactarte?'); await sana(pagina, 'contacto');
    await pagina.locator('#nna-primary-method-celular').check(); await pagina.locator('#nna-primary-celular').fill('12345678'); await boton(pagina, 'Revisar mi comunicación').click(); await titulo(pagina, 'Revisa antes de enviar'); await sana(pagina, 'revisión');
    await boton(pagina, 'Enviar comunicación').click(); await titulo(pagina, 'Recibimos tu comunicación'); await sana(pagina, 'recibida'); const { envio, solicitudes } = await registro(pagina);
    assert.equal(envio.campos['nna-story'], 'Primera línea.\n\nSegunda línea con ñ y “comillas”.'); assert.equal(envio.campos['nna-primary-celular'], '+56912345678'); assert.equal(envio.adjuntos.length, 1); assert.equal(solicitudes.filter(s => s.endsWith('/comunicaciones')).length, 1);
    await pagina.getByText('COM-2026000123').waitFor({ timeout: 16_000 }); await sana(pagina, 'registrada'); const [descarga] = await Promise.all([pagina.waitForEvent('download'), boton(pagina, 'Descargar comprobante PDF').click()]); assert.match(descarga.suggestedFilename(), /^comprobante-comunicacion-.*\.pdf$/);
    assert.deepEqual(await pagina.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)]), [[], []]);
    await boton(pagina, 'Terminar').click(); await titulo(pagina, 'Estamos aquí para escucharte.'); await pagina.getByRole('link', { name: /Soy niño/ }).click(); await pagina.locator('#nna-story').waitFor(); assert.equal(await pagina.locator('#nna-story').inputValue(), '');
  }));
  test('NNA mayor de edad según la fuente: pasa al aviso adulto sin arrastrar datos ni historial', t => conPagina(t, {}, async pagina => {
    await contar(pagina, 'No debe trasladarse'); await pagina.locator('.media-panel').waitFor(); await continuar(pagina); await pagina.locator('#nna-names').waitFor(); await pagina.locator('#nna-knows-run-yes').check(); await pagina.locator('#nna-run').fill('7654321'); await pagina.locator('#nna-run-dv').fill('6');
    await titulo(pagina, 'Antes de continuar, conoce cómo cuidaremos tus datos'); assert.equal(new URL(pagina.url()).search, '?vista=formulario-adulto&modo=manual'); assert.ok(!(await pagina.locator('body').innerText()).includes('No debe trasladarse')); await pagina.goBack(); await titulo(pagina, 'Estamos aquí para escucharte.');
  }));
  test('«Atrás» recorre las etapas, y al salir con cambios pregunta primero', t => conPagina(t, {}, async pagina => {
    await hastaContacto(pagina); await pagina.goBack(); await titulo(pagina, 'Cuéntanos sobre ti'); assert.equal(await pagina.locator('#nna-names').inputValue(), 'Martina'); await pagina.goBack(); await titulo(pagina, '¿Qué quieres contarnos?');
    await pagina.goBack(); await pagina.getByRole('dialog').waitFor(); await sana(pagina, 'diálogo de salida'); await boton(pagina, 'Seguir completando').click(); assert.equal(await pagina.locator('#nna-story').inputValue(), 'Relato sintético.');
    await pagina.goBack(); await boton(pagina, 'Volver al inicio').click(); await titulo(pagina, 'Estamos aquí para escucharte.'); assert.equal(new URL(pagina.url()).pathname, '/');
  }));
  /** Tras una salida: nada de lo escrito vuelve, y el sitio reabre con otra sesión, sin recorrido ni archivos. */
  async function sinRastro(pagina, previa, privado) {
    await pagina.goBack().catch(() => {}); assert.ok(!(await pagina.locator('body').innerText().catch(() => '')).includes(privado)); assert.equal(await pagina.locator('textarea').evaluateAll(campos => campos.filter(c => c.value).length), 0);
    await pagina.goto(`${origen}/?vista=formulario-nna`); await pagina.locator('.media-panel').waitFor(); assert.equal(await pagina.locator('#nna-story').inputValue(), ''); assert.equal(await pagina.locator('.archivos li').count(), 0);
    const actual = await registro(pagina); assert.notEqual(actual.sesion, previa.sesion); assert.equal(await pagina.evaluate(() => localStorage.getItem('ddn:salida')), null);
  }
  const salir = pagina => pagina.getByRole('button', { name: /^Salir rápido/ }).click(), NEUTRO = 'https://www.google.com/';
  test('«Salir rápido» cierra la sesión, abre un sitio neutro y «Atrás» no devuelve lo escrito', t => conPagina(t, {}, async pagina => {
    await hastaContacto(pagina); await pagina.goBack(); await titulo(pagina, 'Cuéntanos sobre ti'); const previa = await registro(pagina); await salir(pagina); await pagina.waitForURL(NEUTRO); assert.equal(await pagina.title(), 'Sitio neutro'); await sinRastro(pagina, previa, 'Relato sintético');
  }));
  test('«Salir rápido» durante una carga: la interrumpe y no quedan archivos', t => conPagina(t, {}, async pagina => {
    await contar(pagina, 'Algo privado'); await pagina.locator('input[type=file]').setInputFiles({ name: 'video-privado.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(24 * 1024 * 1024, 3) }); await pagina.getByText('Subiendo').waitFor();
    const previa = await registro(pagina), enServidor = [...servidor.sesiones.values()].find(s => s.csrf === previa.sesion), bloques = () => enServidor.registro.filter(s => s.includes('/bloques/')).length; await salir(pagina); await pagina.waitForURL(NEUTRO);
    const recibidos = bloques(); assert.ok(recibidos < 96); await new Promise(r => setTimeout(r, 600)); assert.ok(bloques() <= recibidos + 1, 'la carga siguió después de salir'); await sinRastro(pagina, previa, 'video-privado');
  }));
  test('«Salir rápido» sin conexión: la página queda vacía y la sesión se cierra al volver la red', t => conPagina(t, {}, async pagina => {
    await contar(pagina, 'Algo privado'); await pagina.locator('.media-panel').waitFor(); const previa = await registro(pagina), caida = ruta => ruta.abort('internetdisconnected'); await pagina.route('**/*', caida); await salir(pagina);
    await pagina.waitForFunction(() => !document.querySelector('textarea')).catch(() => {}); await pagina.goBack({ timeout: 2000 }).catch(() => {}); assert.ok(!(await pagina.locator('body').innerText().catch(() => '')).includes('Algo privado')); assert.ok([...servidor.sesiones.values()].some(s => s.csrf === previa.sesion && s.recorrido), 'sin red el servidor no pudo enterarse');
    await pagina.unroute('**/*', caida); await sinRastro(pagina, previa, 'Algo privado');
  }));
  test('«Salir rápido» con conexión lenta: en blanco de inmediato, y «Atrás» no detiene la salida', t => conPagina(t, {}, async pagina => {
    await contar(pagina, 'Algo privado'); await pagina.locator('.media-panel').waitFor(); await continuar(pagina); await titulo(pagina, 'Cuéntanos sobre ti'); let intentos = 0; await pagina.route(NEUTRO, async ruta => { intentos++; await new Promise(r => setTimeout(r, 1200)); await ruta.fulfill({ contentType: 'text/html', body: '<title>Sitio neutro</title>' }).catch(() => {}); });
    const vacia = await pagina.evaluate(() => { setTimeout(() => history.back(), 300); document.querySelector('.cabecera-salir').click(); return [document.body.childElementCount, document.title]; }); assert.deepEqual(vacia, [0, 'Nueva pestaña']);
    await pagina.waitForFunction(() => document.title === 'Sitio neutro'); assert.equal(pagina.url(), NEUTRO); assert.ok(intentos >= 1);
  }));
  test('«Salir rápido» responde antes de que cargue la aplicación', t => conPagina(t, {}, async pagina => {
    await pagina.route(/\/assets\/index-.*\.js$/, () => {}); await pagina.goto(origen, { waitUntil: 'commit' }); await salir(pagina); await pagina.waitForURL(NEUTRO);
  }));
  test('«Salir rápido» justo después de enviar: el mensaje llega una vez', t => conPagina(t, {}, async pagina => {
    await hastaRevision(pagina); const { sesion } = await registro(pagina), enServidor = [...servidor.sesiones.values()].find(s => s.csrf === sesion); await pagina.context().addCookies([{ name: 'escenario', value: 'lento', url: origen }]);
    await boton(pagina, 'Enviar comunicación').click(); await boton(pagina, 'Enviando…').waitFor(); await salir(pagina); await pagina.waitForURL(NEUTRO); await new Promise(r => setTimeout(r, 1800)); assert.equal(enServidor.envio?.cuerpo.campos['nna-story'], 'Relato sintético.'); assert.equal(enServidor.registro.filter(s => s.endsWith('/comunicaciones')).length, 1);
  }));
  test('«Salir rápido» con ClaveÚnica: al volver no queda la identidad y se completa el cierre oficial', t => conPagina(t, {}, async pagina => {
    await entrarAdulto(pagina); await pagina.locator('a.btn-cu').click(); await pagina.locator('#volver-ok').click(); await titulo(pagina, '¿En qué podemos ayudarte?'); await salir(pagina); await pagina.waitForURL(NEUTRO); const oficiales = []; pagina.on('request', r => { if (r.isNavigationRequest() && r.url().endsWith('/auth/logout')) oficiales.push(r.method()); });
    await pagina.goto(`${origen}/?vista=formulario-adulto&modo=cu`); await pagina.getByText('Tu sesión se cerró.').waitFor(); assert.deepEqual(oficiales, ['POST']); await pagina.waitForFunction(() => localStorage.getItem('ddn:salida') === null); assert.equal((await pagina.evaluate(async () => (await fetch('/api/session')).json())).authenticated, false);
  }));
  test('adulto sin ClaveÚnica: vulneración con personas, instituciones y corrección desde el resumen', t => conPagina(t, { viewport: { width: 1280, height: 900 } }, async pagina => {
    await entrarAdulto(pagina); await sana(pagina, 'acceso'); await boton(pagina, 'No tengo ClaveÚnica').click(); await titulo(pagina, '¿En qué podemos ayudarte?'); await pagina.locator('#motivo-vulneracion').check(); await sana(pagina, 'motivo'); await continuar(pagina);
    await pagina.locator('#hechos-region').selectOption('13'); assert.equal(await pagina.locator('#hechos-region').inputValue(), '13'); await pagina.locator('#riesgo-si').check(); await pagina.locator('#relato').fill('Situación sintética.'); await pagina.locator('#relacion').selectOption('testigo'); await sana(pagina, 'detalles'); await continuar(pagina);
    await titulo(pagina, '¿Quiénes están involucrados?'); await pagina.locator('#af-names-1').fill('Diego'); await pagina.locator('#identifica-responsables').check(); await pagina.locator('#sb-kind-1-institucion').check(); await pagina.locator('#sb-entity-1').fill('Establecimiento de prueba'); await boton(pagina, 'Agregar persona adulta').click(); await pagina.locator('#ra-names-1').fill('Marta'); await sana(pagina, 'personas'); await continuar(pagina);
    await pagina.locator('#adult-run').fill('12345678'); await pagina.locator('#adult-run-dv').fill('5'); await pagina.locator('#adult-names').fill('Rosa'); await pagina.locator('#adult-first').fill('Muñoz'); await pagina.locator('#adult-birth').fill('1980-12-01'); await pagina.locator('#adult-sex').selectOption('F'); await pagina.locator('#adult-region').selectOption('13'); await boton(pagina, 'Revisar mi comunicación').click(); await pagina.getByRole('link', { name: /Con uno basta/ }).click(); await pagina.waitForFunction(() => document.activeElement.id === 'email'); await sana(pagina, 'datos sin contacto'); await pagina.locator('#telefono').fill('12345678'); await sana(pagina, 'datos'); await boton(pagina, 'Revisar mi comunicación').click(); await titulo(pagina, 'Revisa antes de enviar'); for (const legible of ['01-12-1980', 'Femenino', '+56 9 1234 5678']) await pagina.locator('#revision').getByText(legible, { exact: true }).waitFor(); await sana(pagina, 'revisión');
    await boton(pagina, 'Cambiar relato').click(); await pagina.locator('#relato').fill('Relato corregido.'); await boton(pagina, 'Revisar mi comunicación').click(); await pagina.getByText('Relato corregido.', { exact: true }).waitFor(); await boton(pagina, 'Enviar comunicación').click(); await titulo(pagina, 'Recibimos tu comunicación');
    const { envio } = await registro(pagina); assert.equal(envio.campos.relato, 'Relato corregido.'); assert.equal(envio.campos.telefono, '+56912345678'); assert.deepEqual(envio.personas.map(p => p.personaId), ['afectado-1', 'relacionado-1']); assert.equal(envio.instituciones[0].nombre, 'Establecimiento de prueba');
  }));
  test('ClaveÚnica: botón oficial intacto, retorno directo al formulario e identidad de solo lectura', t => conPagina(t, { viewport: { width: 1280, height: 900 }, preferencias: { 'siger:theme': 'dark' } }, async pagina => {
    await entrarAdulto(pagina); const oficial = pagina.locator('a.btn-cu'); await oficial.waitFor(); await pagina.evaluate(() => document.fonts.load('700 16px Roboto'));
    const estilo = await oficial.evaluate(e => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return { fondo: s.backgroundColor, color: s.color, letra: `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`, caja: `${s.padding} ${s.gap} ${s.borderRadius} ${s.minHeight}`, alto: r.height, texto: e.innerText, href: e.getAttribute('href'), nombre: e.getAttribute('aria-label') }; });
    assert.deepEqual(estilo, { fondo: 'rgb(15, 105, 196)', color: 'rgb(255, 255, 255)', letra: '700 16px Roboto, sans-serif', caja: '8px 14px 4px 0px 48px', alto: 48, texto: 'Iniciar sesión', href: '/oauth2/authorization/claveunica', nombre: 'Iniciar sesión con ClaveÚnica' });
    await oficial.click(); await pagina.locator('#volver-ok').click(); await titulo(pagina, '¿En qué podemos ayudarte?'); assert.equal(new URL(pagina.url()).search, '?vista=formulario-adulto&modo=cu'); await pagina.locator('#motivo-consulta').check(); await pagina.locator('#tema-general').check(); await pagina.locator('#consulta-confirmada').check(); await continuar(pagina); await pagina.locator('#consulta-general-detalle').fill('Consulta'); await continuar(pagina);
    const identidad = pagina.getByRole('region', { name: 'Datos verificados con ClaveÚnica' }); await identidad.waitFor(); assert.match(await identidad.innerText(), /12\.345\.678-5/); assert.equal(await identidad.locator('input').count(), 0); await sana(pagina, 'identidad en tema oscuro');
  }));
  test('ClaveÚnica con red lenta: al volver espera el formulario, sin mostrar otra vez el aviso ya aceptado', t => conPagina(t, {}, async pagina => {
    await entrarAdulto(pagina); await pagina.locator('a.btn-cu').click(); await pagina.locator('#volver-ok').waitFor(); await pagina.context().addCookies([{ name: 'escenario', value: 'lento', url: origen }]);
    await pagina.addInitScript(() => { window.vistoAviso = 0; new MutationObserver(() => { if (document.querySelector('.acceso')) window.vistoAviso++; }).observe(document, { childList: true, subtree: true }); });
    await pagina.locator('#volver-ok').click(); await pagina.locator('#titulo-motivo').waitFor({ timeout: 15_000 }); assert.equal(await pagina.evaluate(() => window.vistoAviso), 0);
  }));
  test('ir al inicio en el instante en que se recibe la comunicación: el formulario cerrado no se impone', t => conPagina(t, {}, async pagina => {
    await hastaRevision(pagina); await pagina.evaluate(() => { const go = window.history.go.bind(window.history); window.retrocesos = 0; window.addEventListener('popstate', () => window.retrocesos++); window.history.go = salto => { go(salto); queueMicrotask(() => document.querySelector('.cabecera-marca').click()); }; });
    await boton(pagina, 'Enviar comunicación').click(); await pagina.waitForFunction(() => window.retrocesos === 1); await titulo(pagina, 'Estamos aquí para escucharte.'); await pagina.waitForTimeout(300); assert.equal(new URL(pagina.url()).search, '?vista=inicio'); assert.equal(await pagina.locator('#communication-receipt').count(), 0);
  }));
  test('ClaveÚnica: un retorno fallido se explica en la portada', t => conPagina(t, {}, async pagina => { await entrarAdulto(pagina); await pagina.locator('a.btn-cu').click(); await pagina.locator('#volver-error').click(); await pagina.getByRole('alert').getByText('No pudimos completar el ingreso con ClaveÚnica.').waitFor(); await sana(pagina, 'retorno fallido'); }));
  for (const [escenario, comprobar] of [['envio-falla', 'Reintentar el mismo envío'], ['envio-perdido', 'Comprobar recepción']])
    test(`envío incierto (${escenario}): conserva lo mismo y no duplica`, t => conPagina(t, { escenario }, async pagina => {
      await hastaRevision(pagina); await boton(pagina, 'Enviar comunicación').click(); await boton(pagina, comprobar).waitFor(); assert.equal(await pagina.getByRole('button', { name: /^Cambiar/ }).count(), 0); await sana(pagina, escenario); await boton(pagina, comprobar).click(); await titulo(pagina, 'Recibimos tu comunicación');
    }));
  test('límite antiabuso: conserva lo escrito y explica la espera', t => conPagina(t, { escenario: 'limite' }, async pagina => { await contar(pagina, 'Sigue aquí'); await pagina.getByText(/Se iniciaron muchos formularios/).waitFor(); await sana(pagina, 'límite'); assert.equal(await pagina.locator('#nna-story').inputValue(), 'Sigue aquí'); }));
  test('servidor lento: la escritura no espera a la red', t => conPagina(t, { escenario: 'lento' }, async pagina => { await pagina.goto(origen); await pagina.getByRole('link', { name: /Soy niño/ }).click(); await pagina.locator('#nna-story').fill('Sin esperar', { timeout: 1200 }); await pagina.locator('.media-panel').waitFor({ timeout: 15_000 }); assert.equal(await pagina.locator('#nna-story').inputValue(), 'Sin esperar'); }));
  test('antecedentes: retira el token de la dirección, exige ClaveÚnica y entrega una vez', t => conPagina(t, {}, async pagina => {
    await pagina.goto(`${origen}/antecedentes#${'a'.repeat(43)}`); await pagina.locator('a.btn-cu').waitFor(); assert.equal(new URL(pagina.url()).hash, ''); await sana(pagina, 'antecedentes sin ingreso'); await pagina.locator('a.btn-cu').click(); await pagina.locator('#volver-ok').click(); await pagina.locator('#antecedentes-texto').fill('Adjunto lo solicitado.'); await sana(pagina, 'antecedentes'); await boton(pagina, 'Enviar antecedentes').click(); await pagina.getByRole('radio', { name: /^Acepto/ }).check(); await boton(pagina, 'Aceptar y enviar').click(); await titulo(pagina, 'Recibimos tus antecedentes'); await sana(pagina, 'antecedentes recibidos');
  }));
  for (const [ancho, alto, tema, escala] of [[320, 640, 'light', '1.3'], [320, 640, 'contrast', '1.3'], [768, 1024, 'dark', '1'], [1440, 900, 'light', '1'], [844, 390, 'light', '1.1']])
    test(`portada, acceso y formularios a ${ancho} px, tema ${tema}, texto ${Number(escala) * 100} %`, t => conPagina(t, { viewport: { width: ancho, height: alto }, preferencias: { 'siger:theme': tema, 'siger:font-scale': escala } }, async pagina => {
      await pagina.goto(origen); await sana(pagina, 'portada'); await pagina.getByRole('button', { name: /Lectura/ }).click(); await sana(pagina, 'lectura'); await pagina.keyboard.press('Escape'); await hastaRevision(pagina); await sana(pagina, 'revisión'); await entrarAdulto(pagina); await sana(pagina, 'acceso'); await boton(pagina, 'No tengo ClaveÚnica').click(); await titulo(pagina, '¿En qué podemos ayudarte?'); await pagina.locator('#motivo-vulneracion').check(); await boton(pagina, 'Ver todas las preguntas juntas').click(); await pagina.locator('#adult-identification-extranjera').check(); await pagina.locator('#adult-nationality').click(); await sana(pagina, 'todas las preguntas');
    }));
  test('teléfono: ronda completa, ambas puertas a la vista, salida rápida y acción siempre al alcance', t => conPagina(t, { viewport: { width: 384, height: 670 } }, async pagina => {
    const caja = selector => pagina.locator(selector).first().evaluate(e => { const { left, right, top, bottom } = e.getBoundingClientRect(); return { left, right, top, bottom }; });
    await pagina.goto(origen); const titular = await caja('.inicio h1'), ronda = await caja('.inicio-ronda'), adulto = await caja('.puerta-adulto strong');
    assert.ok(ronda.right <= 384 && ronda.left >= titular.right, 'la ronda no se corta ni toca el titular'); assert.ok(adulto.bottom <= 670, 'la segunda puerta se reconoce sin desplazarse');
    await pagina.getByRole('link', { name: /Soy niño/ }).click(); await pagina.locator('.media-panel .zona-archivos').waitFor(); let barra = await caja('.pasos-acciones'); assert.ok(barra.bottom <= 670.5 && barra.top > 560, 'la acción queda al pie de la pantalla');
    await pagina.locator('#nna-story').fill('Línea\n'.repeat(40)); await pagina.evaluate(() => window.scrollTo(0, 900)); const salir = await caja('.cabecera-salir'); assert.ok(salir.top >= 0 && salir.bottom < 80, '«Salir rápido» sigue a la vista'); await sana(pagina, 'relato largo');
    // En Android la página se ajusta al teclado: la acción cede su lugar a lo que se escribe y la salida rápida permanece.
    await pagina.setViewportSize({ width: 384, height: 383 }); assert.equal(await pagina.locator('.pasos-acciones').evaluate(e => getComputedStyle(e).position), 'static'); assert.ok((await caja('.cabecera-salir')).top >= 0); await pagina.setViewportSize({ width: 384, height: 670 });
    // Lo enfocado nunca queda bajo la cabecera ni bajo la acción (WCAG 2.2, 2.4.11).
    await continuar(pagina); await titulo(pagina, 'Cuéntanos sobre ti'); for (let i = 0; i < 14; i++) { await pagina.keyboard.press('Tab'); const tapado = await pagina.evaluate(() => { const e = document.activeElement, r = e.getBoundingClientRect(), fijo = e.closest('.cabecera, .pasos-acciones'); return !fijo && document.querySelector('form')?.contains(e) && e.closest('.etapa') && (r.bottom <= 64 || r.top >= document.querySelector('.pasos-acciones').getBoundingClientRect().top) ? e.id : ''; }); assert.equal(tapado, '', 'campo enfocado tapado'); }
    // Los trazos del avance vuelven a una etapa ya completada.
    await pagina.locator('.avance-etapa').first().click(); await titulo(pagina, '¿Qué quieres contarnos?'); await pagina.getByRole('link', { name: /ir al inicio/ }).click(); await pagina.getByRole('dialog').waitFor(); await pagina.waitForFunction(() => { const r = document.querySelector('dialog').getBoundingClientRect(); return Math.abs(r.bottom - window.innerHeight) < 1 && r.left === 0; });
  }));
  test('escritorio y «sitio de escritorio» del teléfono: sin elementos fijos ni composición móvil', t => conPagina(t, { viewport: { width: 980, height: 1711 } }, async pagina => {
    const estilo = (selector, propiedad) => pagina.locator(selector).first().evaluate((e, nombre) => getComputedStyle(e)[nombre], propiedad);
    await pagina.goto(origen); assert.equal(await estilo('.cabecera', 'position'), 'relative'); assert.equal(await estilo('.inicio-saludo', 'display'), 'block'); assert.equal(await estilo('.puerta b', 'backgroundColor'), 'rgba(0, 0, 0, 0)');
    await pagina.getByRole('link', { name: /Soy niño/ }).click(); await pagina.locator('#nna-story').waitFor(); assert.equal(await estilo('.pasos-acciones', 'position'), 'static'); assert.equal(await estilo('.avance', 'position'), 'sticky'); assert.ok(await pagina.getByRole('button', { name: 'Sobre ti' }).isVisible());
  }));
  test('solo con el teclado: saltar, elegir, escribir y continuar', t => conPagina(t, { viewport: { width: 1280, height: 800 } }, async pagina => {
    if (nombreNavegador === 'webkit') return; // Safari no recorre enlaces con Tab en su configuración por defecto.
    await pagina.goto(origen); await pagina.keyboard.press('Tab'); assert.equal(await pagina.evaluate(() => document.activeElement.textContent), 'Saltar al contenido'); await pagina.keyboard.press('Enter'); await pagina.keyboard.press('Tab'); assert.match(await pagina.evaluate(() => document.activeElement.textContent), /Soy niño/); await pagina.keyboard.press('Enter');
    await pagina.locator('#nna-story').waitFor(); assert.equal(await pagina.evaluate(() => document.activeElement.textContent), '¿Qué quieres contarnos?'); await pagina.keyboard.press('Tab'); await pagina.keyboard.type('Escrito con el teclado'); assert.equal(await pagina.locator('#nna-story').inputValue(), 'Escrito con el teclado');
  }));
  test('la portada se ve completa sin JavaScript, con canales alternativos', async () => { const contexto = await navegador.newContext({ javaScriptEnabled: false, viewport: MOVIL }), pagina = await contexto.newPage(); try { await pagina.goto(origen); await titulo(pagina, 'Estamos aquí para escucharte.'); assert.match(await pagina.locator('noscript').innerText(), /necesitas activar JavaScript/); assert.ok(await pagina.getByRole('link', { name: /133/ }).isVisible()); } finally { await contexto.close(); } });
  test('la segunda visita no vuelve a descargar los archivos de la interfaz', { skip: nombreNavegador !== 'chromium' }, async () => {
    const contexto = await navegador.newContext({ viewport: MOVIL }), pagina = await contexto.newPage(); // Sin interceptar: `route` desactiva la caché.
    const adelantada = () => pagina.waitForFunction(() => performance.getEntriesByType('resource').some(r => r.name.includes('AdultPage') && r.responseEnd));
    try { await pagina.goto(origen); await adelantada(); await pagina.goto(`${origen}/?vista=inicio`); await adelantada(); assert.deepEqual(await pagina.evaluate(() => performance.getEntriesByType('resource').filter(r => r.name.includes('/assets/') && r.transferSize > 0).map(r => r.name)), []); } finally { await contexto.close(); }
  });
});
