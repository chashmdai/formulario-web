import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { continuar, enEtapa, enRevision, escribirNombre, porId, pulsar, revisar } from '../test/pasos';
import { simularApi } from '../test/api';
import NnaPage from './NnaPage';

let api: ReturnType<typeof simularApi>;
beforeEach(() => { api = simularApi(); });
const relato = () => screen.getByRole('textbox', { name: /^Cuéntanos qué pasó/ }) as HTMLTextAreaElement;
const enviado = () => api.envios[0].body as { campos: Record<string, string>; adjuntos: string[] };
async function hastaContacto() {
  render(<NnaPage />); await userEvent.type(await screen.findByRole('textbox', { name: /^Cuéntanos qué pasó/ }), 'Relato sintético.');
  await continuar(); await enEtapa('Cuéntanos sobre ti'); await escribirNombre(); await userEvent.selectOptions(porId('nna-region'), '13');
  await continuar(); await enEtapa('¿Cómo podemos contactarte?');
}
async function enviar() { await revisar(); await userEvent.click(await enRevision()); await waitFor(() => expect(api.envios).toHaveLength(1)); }

describe('Recorrido para niños, niñas y adolescentes', () => {
  it('parte por lo que quieren contar y envía solo los mínimos, sin RUN ni ClaveÚnica y con contacto no seguro', async () => {
    await hastaContacto(); expect(screen.getByText('Paso 3 de 4')).toBeTruthy();
    await userEvent.click(porId('nna-primary-method-unsafe')); expect(screen.getByText(/podría no ser posible contactarte/)).toBeTruthy(); await enviar();
    expect(enviado()).toEqual({ campos: { 'nna-region': '13', 'nna-primary-method': 'unsafe', 'nna-story': 'Relato sintético.' }, personas: [], instituciones: [], adjuntos: [] });
    expect(api.posts(/identificacion$/).map(s => s.body)).toEqual([{ rol: 'PRESENTADOR' }]);
  });
  it('sin relato no avanza: explica qué falta, lo enlaza con el campo y corregirlo no quita el foco', async () => {
    render(<NnaPage />); await screen.findByRole('textbox', { name: /^Cuéntanos qué pasó/ }); await continuar();
    const resumen = await screen.findByRole('alert'); await waitFor(() => expect(document.activeElement).toBe(resumen)); expect(screen.getByText('Paso 1 de 4')).toBeTruthy();
    await userEvent.click(within(resumen).getByRole('link', { name: 'Cuéntanos qué pasó o cómo podemos ayudarte.' })); await waitFor(() => expect(document.activeElement).toBe(relato()));
    await userEvent.type(relato(), 'Ya'); expect(screen.queryByRole('alert')).toBeNull(); expect(document.activeElement).toBe(relato()); expect(relato().value).toBe('Ya');
  });
  it('reúne en un solo resumen lo que falta de la identificación y de la región', async () => {
    render(<NnaPage />); await userEvent.type(await screen.findByRole('textbox', { name: /^Cuéntanos qué pasó/ }), 'Relato'); await continuar(); await enEtapa('Cuéntanos sobre ti');
    expect(screen.getByText(/Necesitamos tu primer nombre, tu primer apellido y tu región/)).toBeTruthy(); await screen.findByRole('textbox', { name: /^Primer nombre/ }); await continuar();
    const resumen = await screen.findByRole('alert'); expect(within(resumen).getAllByRole('link').map(a => a.textContent)).toEqual(['Escribe tu primer nombre.', 'Escribe tu primer apellido.', 'Elige la región donde vives.']);
    expect(api.posts(/declaracion$/)).toHaveLength(0); expect(screen.getByText('Paso 2 de 4')).toBeTruthy();
  });
  it('la comuna es opcional, depende de la región y se limpia al cambiarla', async () => {
    render(<NnaPage />); await userEvent.type(await screen.findByRole('textbox', { name: /^Cuéntanos qué pasó/ }), 'Relato'); await continuar(); await enEtapa('Cuéntanos sobre ti');
    const comuna = porId<HTMLSelectElement>('nna-commune'); expect(comuna.disabled).toBe(true); await userEvent.selectOptions(porId('nna-region'), '13');
    await userEvent.selectOptions(comuna, 'Santiago'); expect(comuna.value).toBe('Santiago'); await userEvent.selectOptions(porId('nna-region'), '15'); expect(comuna.value).toBe('');
    expect(screen.queryByRole('option', { name: 'Santiago' })).toBeNull(); expect(screen.getByRole('option', { name: 'Arica' })).toBeTruthy();
  });
  it('pregunta solo por el canal elegido y no envía datos de canales descartados', async () => {
    await hastaContacto(); await userEvent.click(porId('nna-primary-method-email')); await userEvent.type(porId('nna-primary-email'), 'nna@example.invalid');
    await userEvent.click(porId('nna-primary-method-unsafe')); expect(porId('nna-primary-email')).toBeNull(); await enviar(); expect(enviado().campos).not.toHaveProperty('nna-primary-email');
  });
  it('normaliza el celular y el segundo canal, y valida la red social condicional', async () => {
    await hastaContacto(); await userEvent.click(porId('nna-primary-method-celular')); await userEvent.type(porId('nna-primary-celular'), '12345678');
    await userEvent.click(porId('nna-extra-contact')); await userEvent.click(porId('nna-secondary-method-social')); await userEvent.selectOptions(porId('nna-secondary-network'), 'otra'); await revisar();
    const resumen = await screen.findByRole('alert'); expect(within(resumen).getAllByRole('link').map(a => a.textContent)).toEqual(['Escribe tu usuario o el enlace de tu perfil.', 'Escribe qué red social usas.']);
    await userEvent.type(porId('nna-secondary-other-network'), 'Red de prueba'); await userEvent.type(porId('nna-secondary-handle'), '@persona-sintetica'); await enviar();
    expect(enviado().campos).toMatchObject({ 'nna-primary-celular': '+56912345678', 'nna-secondary-other-network': 'Red de prueba', 'nna-secondary-handle': '@persona-sintetica' });
  });
  it('«Atrás» del navegador vuelve una etapa y conserva lo escrito', async () => {
    await hastaContacto(); act(() => window.history.back()); await enEtapa('Cuéntanos sobre ti'); expect((screen.getByRole('textbox', { name: /^Primer nombre/ }) as HTMLInputElement).value).toBe('NOMBRE');
    act(() => window.history.back()); await enEtapa('¿Qué quieres contarnos?'); expect(relato().value).toBe('Relato sintético.');
  });
  it('desde la revisión se corrige una sección y el resumen se rehace: nunca se envía la versión anterior', async () => {
    await hastaContacto(); await userEvent.click(porId('nna-primary-method-unsafe')); await revisar(); await enRevision();
    await pulsar('Cambiar relato'); await enEtapa('¿Qué quieres contarnos?'); await userEvent.clear(relato()); await userEvent.type(relato(), 'Relato corregido.');
    act(() => window.history.forward()); await new Promise(r => setTimeout(r, 30)); expect(screen.queryByRole('button', { name: 'Enviar comunicación' })).toBeNull();
    await revisar(); expect(await screen.findByText('Relato corregido.', { selector: 'dd' })).toBeTruthy(); await userEvent.click(await enRevision());
    await waitFor(() => expect(api.envios).toHaveLength(1)); expect(enviado().campos['nna-story']).toBe('Relato corregido.');
  });
  it('todas las preguntas juntas: mismas respuestas, sin navegación entre etapas', async () => {
    render(<NnaPage />); await userEvent.type(await screen.findByRole('textbox', { name: /^Cuéntanos qué pasó/ }), 'Relato sintético.'); await pulsar('Ver todas las preguntas juntas');
    await escribirNombre(); await userEvent.selectOptions(porId('nna-region'), '13'); await userEvent.click(porId('nna-primary-method-unsafe')); expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull(); expect(screen.queryByText(/^Paso/)).toBeNull(); await pulsar('Cómo contactarte'); expect(document.activeElement?.textContent).toBe('¿Cómo podemos contactarte?');
    expect(relato().value).toBe('Relato sintético.'); await enviar(); expect(enviado().campos['nna-story']).toBe('Relato sintético.');
  });
});
describe('Carga clásica de archivos', () => {
  const archivo = (nombre: string) => new File(['contenido sintético'], nombre);
  it('referencia únicamente los archivos confirmados por el servidor', async () => {
    render(<NnaPage />); await screen.findByRole('textbox', { name: /^Cuéntanos qué pasó/ }); await userEvent.upload(porId('nna-files'), archivo('respaldo.txt')); expect(await screen.findByText('respaldo.txt')).toBeTruthy();
    await userEvent.type(relato(), 'Relato'); await continuar(); await enEtapa('Cuéntanos sobre ti'); await escribirNombre(); await userEvent.selectOptions(porId('nna-region'), '13'); await continuar(); await enEtapa(/contactarte/); await userEvent.click(porId('nna-primary-method-unsafe'));
    await revisar(); expect(await screen.findByText(/respaldo.txt ·/, { selector: 'dd' })).toBeTruthy(); await userEvent.click(await enRevision()); await waitFor(() => expect(enviado().adjuntos).toEqual(['22222222-2222-4222-8222-222222222220']));
  });
  it('un archivo rechazado no se presenta como recibido ni permite revisar hasta retirarlo', async () => {
    await hastaContacto(); await userEvent.click(porId('nna-primary-method-unsafe')); api.estado.antes = async (path, method) => path.endsWith('/adjuntos') && method === 'POST' ? new Response('{}', { status: 400 }) : null;
    await pulsar('Volver'); await enEtapa('Cuéntanos sobre ti'); await pulsar('Volver'); await enEtapa('¿Qué quieres contarnos?'); await userEvent.upload(porId('nna-files'), archivo('prueba.pdf'));
    expect((await screen.findAllByText('No pudimos recibir estos archivos. Revisa su formato o vuelve a intentarlo.')).length).toBeGreaterThan(0); expect(screen.queryByText('prueba.pdf')).toBeNull();
    await pulsar('Ver todas las preguntas juntas'); await revisar(); await waitFor(() => expect(document.activeElement?.id).toBe('resumen-errores')); expect(screen.queryByRole('button', { name: 'Enviar comunicación' })).toBeNull();
    await pulsar('Quitar archivos seleccionados'); await waitFor(() => expect(screen.queryByRole('alert')).toBeNull()); await enviar(); expect(enviado().adjuntos).toEqual([]);
  });
  it('rechaza Word antes de transferir y conserva el relato', async () => {
    render(<NnaPage />); await userEvent.type(await screen.findByRole('textbox', { name: /^Cuéntanos qué pasó/ }), 'Relato que se conserva'); const entrada = porId<HTMLInputElement>('nna-files');
    expect(entrada.accept.split(',')).not.toContain('.doc'); expect(entrada.accept.split(',')).not.toContain('.docx');
    for (const extension of ['doc', 'docx']) { fireEvent.change(entrada, { target: { files: [archivo('antecedente.' + extension)] } }); await screen.findAllByText('Selecciona PDF, imágenes PNG, JPG o WebP, o TXT.'); }
    expect(api.posts(/adjuntos$/)).toHaveLength(0); expect(relato().value).toBe('Relato que se conserva');
  });
});
