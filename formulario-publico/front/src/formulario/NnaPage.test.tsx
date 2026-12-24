import { StrictMode } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RUTA_INICIO, RUTA_NNA, navegar } from '../app/rutas';
import { nnaSummary, pending, registered } from '../comprobante/fixtures.test-utils';
import type { ReceiptDocument } from '../comprobante/receiptModel';
import { respuesta, simularApi } from '../test/api';
import { continuar, enEtapa, enRevision, escribirNombre, porId, pulsar, revisar } from '../test/pasos';
import NnaPage from './NnaPage';

// El renderizador real se prueba en comprobante/; aquí se verifica el recorrido completo de la página.
const pdf = vi.hoisted(() => ({ models: [] as unknown[] }));
vi.mock('../comprobante/pdf', () => ({ renderReceiptPdf: async (model: unknown) => { pdf.models.push(model); return new Uint8Array([37, 80, 68, 70, 45]); } }));
vi.mock('../comprobante/assets', () => ({ loadPdfAssets: async () => ({ fonts: {}, logoSvg: '' }) }));

let api: ReturnType<typeof simularApi>;
beforeEach(() => { pdf.models.length = 0; localStorage.clear(); api = simularApi(); });
afterEach(() => { if (vi.isFakeTimers()) { vi.clearAllTimers(); vi.useRealTimers(); } localStorage.clear(); });
async function completar() {
  await userEvent.type(await screen.findByRole('textbox', { name: /^Cuéntanos qué pasó/ }), 'Relato sintético para enviar.'); await continuar();
  await enEtapa('Cuéntanos sobre ti'); await escribirNombre(); await userEvent.selectOptions(porId('nna-region'), '13'); await continuar();
  await enEtapa('¿Cómo podemos contactarte?'); await userEvent.click(porId('nna-primary-method-unsafe')); await revisar(); return enRevision();
}
const recibida = () => screen.findByRole('heading', { name: 'Recibimos tu comunicación' });

describe('Página NNA con API completa controlada', () => {
  it('revisa antes de enviar, usa la API y no presenta folio sin ACK', async () => {
    render(<StrictMode><NnaPage /></StrictMode>); const enviar = await completar();
    expect(api.posts(/recorridos$/)).toHaveLength(1); expect(screen.getByText('Relato sintético para enviar.', { selector: 'dd' })).toBeTruthy(); expect(api.envios).toHaveLength(0);
    await userEvent.click(enviar); expect(await recibida()).toBeTruthy();
    expect(api.envios).toHaveLength(1); expect(api.envios[0].body).toEqual({ campos: { 'nna-region': '13', 'nna-primary-method': 'unsafe', 'nna-story': 'Relato sintético para enviar.' }, personas: [], instituciones: [], adjuntos: [] });
    expect(screen.getByRole('button', { name: 'Descargar evidencia de custodia (JSON)' })).toBeTruthy(); expect(screen.queryByRole('button', { name: 'Descargar registro institucional (JSON)' })).toBeNull();
    expect(screen.queryByRole('button', { name: /comprobante PDF/ })).toBeNull(); expect(screen.getByText('Registro institucional pendiente')).toBeTruthy();
    expect(Object.keys(localStorage)).toEqual([]); expect(Object.keys(sessionStorage)).toEqual([]); expect(JSON.stringify(window.history.state)).not.toMatch(/NOMBRE|Relato sintético/);
  });
  it('no confirma un envío fallido, impide editar y reintenta exactamente la misma clave y captura', async () => {
    api.estado.fallaEnvio = true; render(<NnaPage />); await userEvent.click(await completar());
    expect(await screen.findByRole('alert')).toBeTruthy(); expect(screen.queryByRole('heading', { name: 'Recibimos tu comunicación' })).toBeNull(); expect(screen.queryByRole('button', { name: /^Cambiar/ })).toBeNull();
    act(() => window.history.back()); await new Promise(r => setTimeout(r, 30)); await pulsar('Reintentar el mismo envío'); await recibida(); expect(api.envios).toHaveLength(2); expect(api.envios[0]).toEqual(api.envios[1]);
  });
  it('recupera una respuesta perdida sin duplicar el POST', async () => {
    api.estado.pierdeRespuesta = true; render(<NnaPage />); await userEvent.click(await completar());
    await userEvent.click(await screen.findByRole('button', { name: 'Comprobar recepción' })); await recibida(); expect(api.envios).toHaveLength(1);
  });
  it('desde la portada se escribe de inmediato, antes de que el servidor abra el recorrido', async () => {
    let abrir = () => {}; const espera = new Promise<void>(r => { abrir = r; }); api.estado.antes = async path => { if (path === '/api/formulario/actual') await espera; return null; };
    navegar(RUTA_INICIO); navegar(RUTA_NNA); render(<NnaPage />); await userEvent.type(screen.getByRole('textbox', { name: /^Cuéntanos qué pasó/ }), 'Escrito sin esperar'); expect(api.posts(/recorridos$/)).toHaveLength(0);
    abrir(); await waitFor(() => expect(api.posts(/recorridos$/)).toHaveLength(1)); await screen.findByText('Fotos o documentos'); expect((screen.getByRole('textbox', { name: /^Cuéntanos qué pasó/ }) as HTMLTextAreaElement).value).toBe('Escrito sin esperar');
  });
  it('si no se puede abrir, conserva lo escrito, distingue el límite antiabuso y permite reintentar', async () => {
    api.estado.antes = async (path, method) => path === '/api/formulario/recorridos' && method === 'POST' ? respuesta({}, 429) : null;
    navegar(RUTA_INICIO); navegar(RUTA_NNA); render(<NnaPage />); await userEvent.type(screen.getByRole('textbox', { name: /^Cuéntanos qué pasó/ }), 'Lo que escribí'); expect(await screen.findByText(/Se iniciaron muchos formularios/)).toBeTruthy(); expect(screen.getByText('Lo que escribiste sigue en esta página.')).toBeTruthy();
    api.estado.antes = async () => null; await pulsar('Reintentar'); await screen.findByText('Fotos o documentos'); expect((screen.getByRole('textbox', { name: /^Cuéntanos qué pasó/ }) as HTMLTextAreaElement).value).toBe('Lo que escribí');
  });
  it('recarga un recorrido recibido y recupera el estado sin mostrar ni reconstruir el formulario', async () => {
    Object.assign(api.estado, { existe: true, recibido: pending }); render(<NnaPage />); expect(screen.queryByRole('textbox')).toBeNull(); await recibida();
    expect(screen.queryByRole('textbox')).toBeNull(); expect(api.posts(/identificacion$/)).toHaveLength(0); expect(api.envios).toHaveLength(0);
  });
  it('«Terminar» cierra la sesión del dispositivo y vuelve a la portada', async () => {
    Object.assign(api.estado, { existe: true, recibido: pending }); render(<NnaPage />); await recibida(); await pulsar('Terminar'); await waitFor(() => expect(api.posts(/^\/auth\/logout$/)).toHaveLength(1)); await waitFor(() => expect(window.location.search).toBe('?vista=inicio'));
  });
  it('tras recargar un registro confirmado genera el PDF desde el resumen del servidor sin guardar datos en el navegador', async () => {
    const saved: { type: string; name: string }[] = [], original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = vi.fn((blob: Blob) => { saved.push({ type: blob.type, name: '' }); return 'blob:controlado'; }) as typeof URL.createObjectURL; URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.at(-1)!.name = this.download; });
    try {
      const story = 'Relato NNA sintético que debe aparecer íntegro.\nSegunda línea.';
      Object.assign(api.estado, { existe: true, recibido: registered, resumen: nnaSummary(registered, { 'nna-region': '13', 'nna-primary-method': 'unsafe', 'nna-story': story }) });
      render(<NnaPage />); await screen.findByRole('heading', { name: 'Comunicación registrada' }); await pulsar('Descargar comprobante PDF');
      await waitFor(() => expect(pdf.models).toHaveLength(1)); const model = pdf.models[0] as ReceiptDocument;
      expect(model.reference).toBe(registered.id); expect(model.folio).toBe('COM-000123'); expect(model.reduced).toBeNull(); expect(model.sections.find(section => section.title === 'Relato')?.rows[0].value).toBe(story);
      expect(api.solicitudes.some(s => s.path === `/api/formulario/comunicaciones/${registered.id}/resumen`)).toBe(true); expect(saved).toEqual([{ type: 'application/pdf', name: `comprobante-comunicacion-${registered.id}.pdf` }]); expect(api.envios).toHaveLength(0);
      expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })).not.toContain('Relato NNA');
      api.estado.resumen = null; await pulsar('Descargar comprobante PDF'); await waitFor(() => expect(pdf.models).toHaveLength(2)); const reduced = pdf.models[1] as ReceiptDocument;
      expect(reduced.reduced).toBe('NO_DISPONIBLE'); expect(reduced.folio).toBe('COM-000123'); expect(reduced.sections).toEqual([]); expect(reduced.evidence[0].json).toContain(registered.custodia.payload);
    } finally { URL.createObjectURL = original.create; URL.revokeObjectURL = original.revoke; }
  });
  it('recepción cerrada permite revisar sin inventar una confirmación ni enviar', async () => {
    api.estado.recepcion = false; render(<NnaPage />); await userEvent.click(await completar()); expect(screen.getByText(/Puedes revisar el formulario, pero no enviarlo/)).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toContain('La recepción está temporalmente cerrada'); expect(api.envios).toHaveLength(0); await pulsar('Volver al formulario'); await enEtapa('¿Cómo podemos contactarte?');
  });
  it('actualiza automáticamente el folio con el mismo GET sin nuevo POST', async () => {
    vi.useFakeTimers(); Object.assign(api.estado, { existe: true, recibido: pending }); await act(async () => { render(<StrictMode><NnaPage /></StrictMode>); }); await act(() => vi.advanceTimersByTimeAsync(10));
    expect(screen.getByRole('heading', { name: 'Recibimos tu comunicación' })).toBeTruthy(); expect(screen.queryByRole('button', { name: /comprobante PDF/ })).toBeNull(); api.estado.recibido = registered;
    await act(() => vi.advanceTimersByTimeAsync(4000)); expect(screen.getByText('COM-000123')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Descargar registro institucional (JSON)' })).toBeTruthy(); expect(screen.getByRole('button', { name: 'Descargar comprobante PDF' })).toBeTruthy(); expect(api.envios).toHaveLength(0);
    const previas = api.solicitudes.length; await act(() => vi.advanceTimersByTimeAsync(20000)); expect(api.solicitudes).toHaveLength(previas);
  });
  it('un ACK incoherente no muestra folio ni permite generar comprobantes institucionales', async () => {
    Object.assign(api.estado, { existe: true, recibido: { ...registered, registro: { registro: { folio: 'COM-000124' }, comprobante: pending.custodia } }, resumen: nnaSummary(registered, { 'nna-region': '13', 'nna-story': 'Relato.' }) });
    render(<NnaPage />); await screen.findByText('Registro institucional en verificación'); expect(screen.queryByText('COM-000124')).toBeNull(); expect(screen.queryByRole('heading', { name: 'Comunicación registrada' })).toBeNull();
    expect(screen.queryByRole('button', { name: /comprobante PDF/ })).toBeNull(); expect(screen.queryByRole('button', { name: 'Descargar registro institucional (JSON)' })).toBeNull(); expect(screen.getByRole('button', { name: 'Descargar evidencia de custodia (JSON)' })).toBeTruthy(); expect(pdf.models).toHaveLength(0); expect(api.envios).toHaveLength(0);
  });
  it('escribir por largo rato mantiene viva la sesión; sin actividad no se renueva', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); render(<NnaPage />); const campo = await screen.findByRole('textbox', { name: /^Cuéntanos qué pasó/ }), sesiones = () => api.solicitudes.filter(s => s.path === '/api/session').length, inicial = sesiones();
    await act(() => vi.advanceTimersByTimeAsync(15 * 60_000)); expect(sesiones()).toBe(inicial); await act(async () => { campo.dispatchEvent(new Event('input', { bubbles: true })); campo.dispatchEvent(new Event('input', { bubbles: true })); }); expect(sesiones()).toBe(inicial + 1);
  });
});
