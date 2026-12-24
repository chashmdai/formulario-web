import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { RUTA_INICIO, RUTA_NNA, navegar } from '../app/rutas';
import { respuesta, simularApi } from '../test/api';
import { continuar, enEtapa, enRevision, escribirNombre, porId, revisar } from '../test/pasos';
import AdultPage from './AdultPage';
import { ADULT_PRIVACY_ROUTE, isAdultDerivation } from './derivation';
import NnaPage from './NnaPage';

let api: ReturnType<typeof simularApi>;
beforeEach(() => { api = simularApi({ existe: true }); navegar(RUTA_INICIO, { reemplazar: true }); navegar(RUTA_NNA); });
/** Respuesta del servidor ante la derivación: un problema genérico, sin fecha, edad ni antecedentes registrales. */
const derivado = () => respuesta({ type: 'about:blank', title: 'Gone', status: 410, detail: 'Operación no completada. Conserve su clave o identificador para reintentar.' }, 410);
const direccion = () => window.location.pathname + window.location.search;
const cierreRetenido = () => { const evento = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(evento); return evento.defaultPrevented; };
const sinAdvertencias = () => { expect(screen.queryByRole('alert')).toBeNull(); expect(document.body.textContent).not.toMatch(/mayor de edad|18 años|derivad|redirig|Registro Civil/i); };
async function hastaIdentidad() {
  render(<NnaPage />); await userEvent.type(await screen.findByRole('textbox', { name: /^Cuéntanos qué pasó/ }), 'Relato sintético.'); await screen.findByText('Fotos o documentos'); await continuar(); await enEtapa('Cuéntanos sobre ti'); await screen.findByRole('textbox', { name: /^Primer nombre/ });
}
async function darRun() {
  await userEvent.click(screen.getByRole('radio', { name: 'Sí, quiero darlo' })); await userEvent.type(screen.getByRole('textbox', { name: /^RUN/ }), '12345678'); await userEvent.type(screen.getByRole('textbox', { name: 'Dígito verificador del RUN' }), '5');
}
const alConsultarRun = (contestar: () => Response) => { api.estado.antes = async (path, method, body) => path.endsWith('/identificacion') && method === 'POST' && body?.runNumero ? contestar() : null; };

describe('Derivación NNA → adulto por edad registral', () => {
  it('con 18 o más según la fuente va directo al aviso adulto, sin avisos, sin retener la salida y sin dejar sus pasos en el historial', async () => {
    alConsultarRun(derivado); await hastaIdentidad(); expect(cierreRetenido()).toBe(true); await darRun();
    await waitFor(() => expect(direccion()).toBe(ADULT_PRIVACY_ROUTE), { timeout: 3000 }); sinAdvertencias(); expect(cierreRetenido()).toBe(false);
    // No se declara, adjunta ni envía nada del recorrido NNA tras la señal, ni se crea un recorrido adulto aquí; el relato desaparece.
    expect(api.posts(/declaracion|comunicaciones|recorridos$/)).toEqual([]); expect(screen.queryByRole('textbox')).toBeNull(); expect(document.body.textContent).not.toContain('Relato sintético');
    act(() => window.history.back()); await waitFor(() => expect(direccion()).toBe(RUTA_INICIO));
  });
  it('con menos de 18 permanece en el recorrido NNA', async () => {
    await hastaIdentidad(); await darRun(); await waitFor(() => expect(api.posts(/identificacion$/).some(s => s.body?.runNumero)).toBe(true), { timeout: 2000 });
    await screen.findByRole('textbox', { name: /^Primer nombre/ }); expect(direccion()).toBe(RUTA_NNA);
  });
  it('una consulta fallida mantiene el recorrido NNA y muestra el error habitual', async () => {
    alConsultarRun(() => respuesta({}, 503)); await hastaIdentidad(); await darRun(); expect(await screen.findByText(/No pudimos guardar o revisar tus datos/, {}, { timeout: 3000 })).toBeTruthy(); expect(direccion()).toBe(RUTA_NNA);
  });
  it('al recargar un recorrido ya derivado redirige sin mensajes', async () => {
    api.estado.antes = async (path, method) => path.endsWith('/personas/presentador-nna') && method === 'GET' ? derivado() : null; render(<NnaPage />); await waitFor(() => expect(direccion()).toBe(ADULT_PRIVACY_ROUTE)); sinAdvertencias();
  });
  it('si la respuesta de derivación se perdió, la recarga no abre otro recorrido NNA y redirige', async () => {
    api.estado.antes = async path => path === '/api/formulario/actual' ? derivado() : null; render(<NnaPage />); await waitFor(() => expect(direccion()).toBe(ADULT_PRIVACY_ROUTE)); sinAdvertencias(); expect(api.posts(/./)).toEqual([]);
  });
  it('si el servidor deriva al enviar, no muestra error ni comprobante y redirige', async () => {
    await hastaIdentidad(); await escribirNombre(); await userEvent.selectOptions(porId('nna-region'), '13'); await continuar(); await enEtapa('¿Cómo podemos contactarte?'); await userEvent.click(porId('nna-primary-method-unsafe')); await revisar();
    api.estado.antes = async (path, method) => path.endsWith('/comunicaciones') && method === 'POST' ? derivado() : null; await userEvent.click(await enRevision());
    await waitFor(() => expect(direccion()).toBe(ADULT_PRIVACY_ROUTE)); sinAdvertencias(); expect(screen.queryByRole('heading', { name: 'Recibimos tu comunicación' })).toBeNull();
  });
  it('el formulario adulto muestra su aviso de privacidad y solo crea el recorrido al aceptar y elegir cómo identificarse', async () => {
    api.estado.antes = async path => path === '/api/formulario/actual' ? derivado() : null; render(<AdultPage modo="manual" />); expect(await screen.findByRole('heading', { name: 'Antes de continuar, conoce cómo cuidaremos tus datos' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull(); expect(screen.queryByRole('textbox')).toBeNull(); await userEvent.click(screen.getByRole('radio', { name: /^Acepto/ })); expect(api.posts(/./)).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'No tengo ClaveÚnica' })); await waitFor(() => expect(api.posts(/recorridos$/)).toHaveLength(1)); expect(api.posts(/recorridos$/)[0].body).toEqual({ tipo: 'ADULTO_DECLARADO', avisoVersion: 'ADULTO_LAB_1', aceptaCanalDigital: true });
  });
});
describe('Señal de derivación', () => {
  it('solo un 410 del servidor deriva; el navegador no decide por edad', () => {
    expect(isAdultDerivation(new ApiError(410))).toBe(true); for (const status of [400, 404, 409, 429, 502, 503]) expect(isAdultDerivation(new ApiError(status))).toBe(false);
    expect(isAdultDerivation(new Error('410'))).toBe(false); expect(isAdultDerivation({ status: 410 })).toBe(false);
  });
  it('el destino es el aviso de privacidad adulto, sin datos del recorrido NNA', () => {
    expect(Object.fromEntries(new URL(ADULT_PRIVACY_ROUTE, 'https://localhost').searchParams)).toEqual({ vista: 'formulario-adulto', modo: 'manual' });
  });
});
