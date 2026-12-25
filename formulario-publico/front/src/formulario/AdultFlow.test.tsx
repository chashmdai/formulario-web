import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { respuesta, simularApi } from '../test/api';
import { continuar, enEtapa, enRevision, listo, porId, pulsar, revisar } from '../test/pasos';
import AdultPage from './AdultPage';

let api: ReturnType<typeof simularApi>;
beforeEach(() => { api = simularApi({ existe: true, tipo: 'ADULTO_DECLARADO' }); });
const CORREO = 'sintetico@example.test';
interface Enviada { campos: Record<string, string>; personas: { personaId: string; detalles: Record<string, string> }[]; instituciones: { nombre: string }[]; adjuntos: string[] }
const enviada = () => api.envios[0].body as Enviada;
async function abrir(cu = false) { if (cu) Object.assign(api.estado, { cu: true, tipo: 'ADULTO_CU' }); render(<AdultPage />); await enEtapa('¿En qué podemos ayudarte?'); }
async function consulta(tema: string) {
  await userEvent.click(porId('motivo-consulta')); await userEvent.click(porId(`tema-${tema}`)); if (tema !== 'empleo') await userEvent.click(porId('consulta-confirmada'));
}
async function identificar() {
  await userEvent.type(porId('adult-run'), '12345678'); await userEvent.type(porId('adult-run-dv'), '5'); await userEvent.click(porId('verify-manual'));
  await waitFor(() => expect(porId('adult-names')).toBeTruthy()); await userEvent.type(porId('adult-names'), 'NOMBRE'); await userEvent.type(porId('adult-first'), 'APELLIDO'); await userEvent.selectOptions(porId('adult-region'), '13'); await userEvent.type(porId('email'), CORREO);
}
async function enviar() { await revisar(); await userEvent.click(await enRevision()); await waitFor(() => expect(api.envios).toHaveLength(1)); }
const faltantes = async () => { const resumen = await screen.findByRole('alert'); await waitFor(() => expect(document.activeElement).toBe(resumen)); return within(resumen).getAllByRole('link').map(a => a.textContent); };

describe('Recorridos adultos', () => {
  it('consulta general: tres etapas y captura con identidad declarada', async () => {
    await abrir(); await consulta('general'); await continuar(); await enEtapa('Cuéntanos qué necesitas'); expect(screen.getByText('Paso 2 de 4')).toBeTruthy(); await userEvent.type(porId('consulta-general-detalle'), 'Consulta sintética'); await continuar();
    await enEtapa('Tus datos'); await identificar(); await enviar();
    expect(enviada()).toEqual({ campos: { motivo: 'consulta', tema: 'general', 'consulta-confirmada': 'true', 'consulta-general-detalle': 'Consulta sintética', 'adult-region': '13', email: CORREO }, personas: [], instituciones: [], adjuntos: [] });
  });
  it('exige confirmar la orientación antes de avanzar', async () => {
    await abrir(); await userEvent.click(porId('motivo-consulta')); await userEvent.click(porId('tema-general')); await continuar(); expect(await faltantes()).toEqual(['Revisa y confirma la orientación antes de continuar.']);
  });
  it('CU muestra la identidad de la sesión solo para lectura y valida el otro perfil de entrevista', async () => {
    await abrir(true); await consulta('entrevista'); await continuar(); await enEtapa('Cuéntanos qué necesitas'); await userEvent.type(porId('entrevista-motivo'), 'Entrevista sintética'); await userEvent.selectOptions(porId('entrevista-rol'), 'otro'); await continuar();
    expect(await faltantes()).toEqual(['Escribe desde qué otro ámbito la solicitas.']); await userEvent.type(porId('entrevista-rol-otro'), 'Perfil sintético'); await continuar(); await enEtapa('Tus datos');
    expect(screen.getByRole('region', { name: 'Datos verificados con ClaveÚnica' }).textContent).toContain('NOMBRE'); expect(screen.queryByRole('textbox', { name: /^Primer nombre/ })).toBeNull(); expect(screen.queryByRole('textbox', { name: /^RUN/ })).toBeNull();
    await userEvent.selectOptions(porId('adult-region'), '13'); await userEvent.type(porId('telefono'), '12345678'); await enviar(); expect(enviada().campos['entrevista-rol-otro']).toBe('Perfil sintético'); expect(JSON.stringify(enviada())).not.toContain('NOMBRE');
  });
  it('estadísticas se habilita solo tras revisar fuentes y orientación, y no pide relato', async () => {
    await abrir(); await consulta('estadisticas'); await continuar(); expect(await faltantes()).toEqual(['Confirma que revisaste el material disponible.']);
    await userEvent.click(porId('stats-confirm')); await continuar(); await enEtapa('Cuéntanos qué necesitas'); expect(porId('relato')).toBeNull(); await userEvent.type(porId('stats-descripcion'), 'Datos no publicados'); await userEvent.type(porId('stats-periodo'), '2025'); await continuar();
    await enEtapa('Tus datos'); await identificar(); await enviar(); expect(enviada().campos).toMatchObject({ 'stats-confirm': 'true', 'stats-periodo': '2025' }); expect(enviada().campos).not.toHaveProperty('relato');
  });
  it('empleo muestra el canal oficial y no permite continuar', async () => {
    await abrir(); await consulta('empleo'); expect(screen.getByRole('link', { name: /Ir a Empleos Públicos/ }).getAttribute('href')).toBe('https://www.empleospublicos.cl/'); expect((screen.getByRole('button', { name: 'Continuar' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(porId('tema-general')); expect((screen.getByRole('button', { name: 'Continuar' }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('promoción exige la organización cuando corresponde', async () => {
    await abrir(); await userEvent.click(porId('motivo-promocion')); await continuar(); await enEtapa('Cuéntanos sobre la actividad'); await userEvent.selectOptions(porId('actividad'), 'Taller'); await userEvent.type(porId('publico'), 'Adolescentes'); await userEvent.type(porId('relato'), 'Relato sintético');
    await userEvent.click(porId('organizacion-si')); await userEvent.selectOptions(porId('promocion-region'), '13'); await userEvent.selectOptions(porId('promocion-commune'), 'Santiago'); await continuar(); expect(await faltantes()).toEqual(['Elige el tipo de entidad.', 'Escribe el nombre de la organización.']);
    await userEvent.selectOptions(porId('tipo-organizacion'), 'ONG o fundación'); await userEvent.type(porId('nombre-organizacion'), 'Entidad sintética'); await continuar(); await enEtapa('Tus datos'); await identificar(); expect(porId<HTMLSelectElement>('promocion-region').value).toBe('13'); await enviar(); expect(enviada().campos['nombre-organizacion']).toBe('Entidad sintética');
  });
  it('sugiere para la actividad la región de residencia y respeta una distinta', async () => {
    await abrir(); await pulsar('Ver todas las preguntas juntas'); await userEvent.selectOptions(porId('adult-region'), '13'); await userEvent.click(porId('motivo-promocion')); const actividad = porId<HTMLSelectElement>('promocion-region'); expect(actividad.value).toBe('13');
    await userEvent.selectOptions(actividad, '05'); await userEvent.selectOptions(porId('adult-region'), '08'); expect(actividad.value).toBe('05');
  });
  it('vulneración captura a un NNA desconocido, un adulto relacionado y una institución sin inventar identidades', async () => {
    await abrir(); await userEvent.click(porId('motivo-vulneracion')); await continuar(); await enEtapa('Cuéntanos qué está pasando'); expect(screen.getByText('Paso 2 de 5')).toBeTruthy(); await userEvent.click(porId('riesgo-si')); expect(screen.getAllByRole('link', { name: '133' })[0].getAttribute('href')).toBe('tel:133');
    await userEvent.click(porId('riesgo-no')); await userEvent.selectOptions(porId('relacion'), 'testigo'); await userEvent.type(porId('relato'), 'Relato sintético'); expect(porId<HTMLSelectElement>('hechos-region').required).toBe(true); expect(porId<HTMLSelectElement>('hechos-commune').required).toBe(false);
    await continuar(); expect(await faltantes()).toEqual(['Elige la región donde ocurren los hechos.']); await userEvent.selectOptions(porId('hechos-region'), '13'); await continuar();
    await enEtapa('¿Quiénes están involucrados?'); await screen.findByRole('textbox', { name: /^Primer nombre/ }); await continuar(); expect((await faltantes())[0]).toContain('Indica algún antecedente del NNA'); await userEvent.click(screen.getByRole('checkbox', { name: /No conozco otros datos/ }));
    await pulsar('Agregar persona adulta'); await userEvent.selectOptions(porId('ra-relationship-1'), 'Testigo'); await userEvent.click(porId('identifica-responsables')); await userEvent.click(porId('sb-kind-1-institucion')); await userEvent.type(porId('sb-entity-1'), 'Entidad sintética'); await listo(); await continuar();
    await enEtapa('Tus datos'); await identificar(); await enviar(); expect(enviada().campos).toMatchObject({ 'hechos-region': '13', riesgo: 'no' }); expect(enviada().personas).toEqual([{ personaId: 'afectado-1', detalles: { datosDesconocidos: 'true' } }, { personaId: 'relacionado-1', detalles: { relacion: 'Testigo' } }]);
    expect(enviada().instituciones[0].nombre).toBe('Entidad sintética'); expect(enviada().personas.some(p => p.personaId.startsWith('senalado'))).toBe(false);
  });
  it.each(['grupal', 'mixta'] as const)('registra afectados en modalidad %s sin inventar integrantes', async modalidad => {
    await abrir(); await userEvent.click(porId('motivo-vulneracion')); await pulsar('Ver todas las preguntas juntas'); await userEvent.click(porId(`afectados-modalidad-${modalidad}`)); await userEvent.type(porId('grupo-nna-1-nombre'), 'Curso sintético'); await userEvent.type(porId('grupo-nna-1-descripcion'), 'Curso de prueba, sin individualizar integrantes'); await userEvent.type(porId('grupo-nna-1-cantidad'), '25');
    if (modalidad === 'mixta') await userEvent.click(screen.getByRole('checkbox', { name: /No conozco otros datos/ }));
    await userEvent.click(porId('riesgo-no')); await userEvent.selectOptions(porId('relacion'), 'docente'); await userEvent.selectOptions(porId('hechos-region'), '13'); await userEvent.type(porId('relato'), 'Antecedentes sintéticos del grupo'); await identificar(); await enviar();
    expect(enviada().campos).toMatchObject({ 'grupo-nna-1-nombre': 'Curso sintético', 'grupo-nna-1-cantidad': '25', 'afectados-modalidad': modalidad }); expect(enviada().personas).toHaveLength(modalidad === 'grupal' ? 0 : 1);
  });
  it('conserva una tarjeta si falla su retiro y la quita solo tras confirmar el servidor', async () => {
    await abrir(); await userEvent.click(porId('motivo-vulneracion')); await pulsar('Ver todas las preguntas juntas'); await pulsar('Agregar persona adulta'); const tarjeta = await screen.findByRole('region', { name: 'Persona adulta relacionada 1' });
    api.estado.antes = async (path, method) => method === 'DELETE' && path.includes('relacionado-1') ? respuesta({}, 503) : null; await userEvent.click(within(tarjeta).getByRole('button', { name: 'Quitar' })); await screen.findByText(/No pudimos quitar esta persona/); expect(porId('relacionado-1')).toBeTruthy();
    api.estado.antes = async () => null; await userEvent.click(within(tarjeta).getByRole('button', { name: 'Quitar' })); await waitFor(() => expect(porId('relacionado-1')).toBeNull()); expect(api.solicitudes.some(s => s.method === 'DELETE' && s.path.endsWith('/personas/relacionado-1/identificacion'))).toBe(true);
  });
  it('permite corregir el correo y envía la representación canónica de los contactos', async () => {
    await abrir(); await consulta('general'); await continuar(); await enEtapa('Cuéntanos qué necesitas'); await userEvent.type(porId('consulta-general-detalle'), 'Consulta sintética'); await continuar(); await enEtapa('Tus datos'); await identificar(); await userEvent.type(porId('telefono'), '12345678'); await userEvent.type(porId('email'), 'usuario@@correo.algo');
    await revisar(); expect(await screen.findByRole('link', { name: 'Revisa el formato del correo electrónico.' })).toBeTruthy(); await listo(); await userEvent.clear(porId('email')); await userEvent.type(porId('email'), 'Usuario+Alias@sub.correo.algo'); await enviar(); expect(enviada().campos).toMatchObject({ telefono: '+56912345678', email: 'Usuario+Alias@sub.correo.algo' });
  });
  it.each([false, true])('exige un correo o un celular, enfoca el grupo y basta con uno (ClaveÚnica: %s)', async cu => {
    await abrir(cu); await consulta('general'); await continuar(); await enEtapa('Cuéntanos qué necesitas'); await userEvent.type(porId('consulta-general-detalle'), 'Consulta sintética'); await continuar(); await enEtapa('Tus datos');
    if (cu) await userEvent.selectOptions(porId('adult-region'), '13'); else { await identificar(); await userEvent.clear(porId('email')); }
    const grupo = screen.getByRole('group', { name: '¿Cómo te contactamos?' }); expect(grupo.textContent).toContain('Necesitamos al menos uno'); expect(grupo.textContent).not.toContain('opcional');
    await revisar(); const mensaje = 'Escribe tu correo electrónico o tu celular. Con uno basta.'; expect(await faltantes()).toEqual([mensaje]); await userEvent.click(screen.getByRole('link', { name: mensaje })); await waitFor(() => expect(document.activeElement).toBe(porId('email')));
    expect(porId('email').getAttribute('aria-invalid')).toBe('true'); await userEvent.type(porId('telefono'), '12345678'); expect(screen.queryByText(mensaje)).toBeNull(); expect(porId('email').getAttribute('aria-invalid')).toBe('false'); await revisar(); await enRevision(); expect(screen.getByRole('region', { name: 'Contacto' }).textContent).toContain('+56 9 1234 5678');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar comunicación' })); await waitFor(() => expect(api.envios).toHaveLength(1)); expect(enviada().campos).toMatchObject({ telefono: '+56912345678' }); expect(enviada().campos).not.toHaveProperty('email');
  });
  it('persona extranjera sin RUN completa su documento declarado y preferencias separadas', async () => {
    await abrir(); await consulta('general'); await continuar(); await enEtapa('Cuéntanos qué necesitas'); await userEvent.type(porId('consulta-general-detalle'), 'Consulta sintética'); await continuar(); await enEtapa('Tus datos'); await userEvent.click(screen.getByRole('radio', { name: /extranjera sin RUN/ }));
    await userEvent.type(await screen.findByRole('textbox', { name: /^Primer nombre/ }), 'NOMBRE'); await userEvent.type(screen.getByRole('textbox', { name: /^Primer apellido/ }), 'APELLIDO'); await userEvent.type(screen.getByRole('combobox', { name: /^Nacionalidad/ }), 'perú'); await userEvent.click(screen.getByRole('option', { name: 'Perú' }));
    await userEvent.selectOptions(porId('adult-document-kind'), 'PASAPORTE'); await userEvent.type(porId('adult-document-number'), 'AB/123-X'); await userEvent.type(porId('adult-preferred'), 'PREFERIDO'); await userEvent.selectOptions(porId('adult-treatment'), 'elle'); await userEvent.selectOptions(porId('adult-region'), '13'); await userEvent.type(porId('email'), CORREO);
    expect(screen.queryByRole('textbox', { name: /^RUN/ })).toBeNull(); await enviar(); expect(api.personas.get('presentador-adulto')).toMatchObject({ autenticada: false, runInformado: false, valoresDeclarados: { tipoDocumento: 'PASAPORTE', numeroDocumento: 'AB/123-X', primerNombre: 'NOMBRE', nacionalidad: 'Perú' } });
    expect(enviada().campos).toMatchObject({ 'adult-preferred': 'PREFERIDO', 'adult-treatment': 'elle' }); expect(api.posts(/personas\/presentador-adulto\/identificacion$/)).toHaveLength(0);
  });
});
