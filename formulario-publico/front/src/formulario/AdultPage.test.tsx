import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Aplicacion } from '../app/Aplicacion';
import { navegar, rutaAdulto } from '../app/rutas';
import { adultSummary, pending, registered } from '../comprobante/fixtures.test-utils';
import type { ReceiptDocument } from '../comprobante/receiptModel';
import { respuesta, simularApi } from '../test/api';
import { continuar, enEtapa, enRevision, porId, pulsar, revisar } from '../test/pasos';
import AdultPage from './AdultPage';

const pdf = vi.hoisted(() => ({ models: [] as unknown[] }));
vi.mock('../comprobante/pdf', () => ({ renderReceiptPdf: async (model: unknown) => { pdf.models.push(model); return new Uint8Array([37, 80, 68, 70, 45]); } }));
vi.mock('../comprobante/assets', () => ({ loadPdfAssets: async () => ({ fonts: {}, logoSvg: '' }) }));
let api: ReturnType<typeof simularApi>;
beforeEach(() => { pdf.models.length = 0; localStorage.clear(); sessionStorage.clear(); api = simularApi({ tipo: 'ADULTO_DECLARADO' }); });
afterEach(() => { if (vi.isFakeTimers()) { vi.clearAllTimers(); vi.useRealTimers(); } });
const recibida = () => screen.findByRole('heading', { name: 'Recibimos tu comunicación' });
async function aceptar() { await userEvent.click(await screen.findByRole('radio', { name: /^Acepto/ })); await pulsar('No tengo ClaveÚnica'); }
async function completar() {
  await enEtapa('¿En qué podemos ayudarte?'); await userEvent.click(porId('motivo-consulta')); await userEvent.click(porId('tema-general')); await userEvent.click(porId('consulta-confirmada')); await continuar();
  await enEtapa('Cuéntanos qué necesitas'); await userEvent.type(porId('consulta-general-detalle'), 'no'); await continuar(); await enEtapa('Tus datos');
  if (!api.estado.cu) {
    await userEvent.type(await screen.findByRole('textbox', { name: /^RUN/ }), '12345678'); await userEvent.type(screen.getByRole('textbox', { name: 'Dígito verificador del RUN' }), '5'); await pulsar('Revisar RUN');
    await userEvent.type(await screen.findByRole('textbox', { name: /^Primer nombre/ }), 'NOMBRE'); await userEvent.type(screen.getByRole('textbox', { name: /^Primer apellido/ }), 'APELLIDO');
  }
  await userEvent.selectOptions(porId('adult-region'), '13'); await userEvent.type(porId('email'), 'sintetico@example.test'); await revisar(); return enRevision();
}
describe('Página de personas adultas con API controlada', () => {
  it('exige el aviso antes de preguntar, revisa sin alterar el relato y recibe custodia sin folio inventado', async () => {
    render(<StrictMode><AdultPage /></StrictMode>); await screen.findByRole('radio', { name: /^Acepto/ }); expect(screen.queryByRole('textbox')).toBeNull(); expect(screen.queryByRole('button', { name: 'No tengo ClaveÚnica' })).toBeNull();
    await aceptar(); const enviar = await completar(); expect(screen.getByText('no', { selector: 'dd' })).toBeTruthy(); expect(api.envios).toHaveLength(0); await userEvent.click(enviar); await recibida();
    expect(api.envios).toHaveLength(1); expect(api.envios[0].body).toEqual({ campos: { motivo: 'consulta', tema: 'general', 'consulta-confirmada': 'true', 'consulta-general-detalle': 'no', 'adult-region': '13', email: 'sintetico@example.test' }, personas: [], instituciones: [], adjuntos: [] });
    expect(screen.queryByRole('button', { name: 'Descargar registro institucional (JSON)' })).toBeNull(); expect(screen.queryByRole('button', { name: /comprobante PDF/ })).toBeNull(); expect(Object.keys(localStorage)).toEqual([]); expect(window.location.search).toBe('?vista=formulario-adulto&modo=manual');
  });
  it('retoma CU desde el callback raíz y envía referencias sin autoafirmar identidad en el cuerpo', async () => {
    Object.assign(api.estado, { existe: true, cu: true, tipo: 'ADULTO_CU' }); render(<Aplicacion />); const enviar = await completar(); expect(screen.getByText('NOMBRE CU')).toBeTruthy();
    const cierre = screen.getByRole('button', { name: 'Cerrar sesión' }).closest('form')!; expect(cierre.getAttribute('action')).toBe('/auth/logout'); expect(cierre.method).toBe('post'); expect((cierre.elements.namedItem('_csrf') as HTMLInputElement).value).toBe('csrf-controlado');
    await userEvent.click(enviar); await recibida(); expect(JSON.stringify(api.envios[0].body)).not.toContain('NOMBRE CU'); expect(api.posts(/recorridos$/)).toHaveLength(0);
  });
  it('al volver de ClaveÚnica con red lenta espera el recorrido, sin mostrar otra vez el aviso ya aceptado', async () => {
    let seguir = () => {}; const espera = new Promise<void>(r => { seguir = r; }), aviso = vi.fn(), mirar = new MutationObserver(() => { if (document.querySelector('.acceso')) aviso(); }); mirar.observe(document.body, { childList: true, subtree: true });
    Object.assign(api.estado, { existe: true, cu: true, tipo: 'ADULTO_CU' }); api.estado.antes = async path => { if (path === '/api/formulario/recepcion/capacidades') await espera; return null; };
    render(<Aplicacion />); await waitFor(() => expect(api.solicitudes.some(s => s.path === '/api/formulario/recepcion/capacidades')).toBe(true)); expect(window.location.search).toBe('?vista=formulario-adulto&modo=cu'); expect(screen.getByRole('status').textContent).toBe('Estamos abriendo tu formulario…');
    seguir(); await enEtapa('¿En qué podemos ayudarte?'); mirar.disconnect(); expect(aviso).not.toHaveBeenCalled(); expect(api.posts(/recorridos$/)).toHaveLength(0);
  });
  it('un error no confirma recepción y el reintento conserva exactamente clave y cuerpo', async () => {
    Object.assign(api.estado, { existe: true, fallaEnvio: true }); render(<AdultPage />); await userEvent.click(await completar()); await screen.findByRole('alert'); expect(screen.queryByRole('heading', { name: 'Recibimos tu comunicación' })).toBeNull();
    await pulsar('Reintentar el mismo envío'); await recibida(); expect(api.envios).toHaveLength(2); expect(api.envios[0]).toEqual(api.envios[1]);
  });
  it('recupera la respuesta perdida sin repetir el envío', async () => {
    Object.assign(api.estado, { existe: true, pierdeRespuesta: true }); render(<AdultPage />); await userEvent.click(await completar()); await userEvent.click(await screen.findByRole('button', { name: 'Comprobar recepción' })); await recibida(); expect(api.envios).toHaveLength(1);
  });
  it('recepción cerrada permite revisar y volver sin emitir una comunicación', async () => {
    Object.assign(api.estado, { existe: true, recepcion: false }); render(<AdultPage />); await userEvent.click(await completar()); expect((await screen.findByRole('alert')).textContent).toContain('temporalmente cerrada'); expect(api.envios).toHaveLength(0); await pulsar('Volver al formulario'); await enEtapa('Tus datos');
  });
  it('restaura la recepción de la sesión sin reconstruir el formulario ni enviar otra vez', async () => {
    Object.assign(api.estado, { existe: true, recibido: pending }); render(<AdultPage />); await recibida(); expect(api.envios).toHaveLength(0); expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('si la sesión CU termina retira el formulario y exige autenticación de nuevo', async () => {
    Object.assign(api.estado, { existe: true, cu: true, tipo: 'ADULTO_CU' }); render(<AdultPage modo="cu" />); await enEtapa('¿En qué podemos ayudarte?'); api.estado.cu = false;
    await waitFor(() => { fireEvent(window, new Event('focus')); expect(screen.getByRole('heading', { name: 'Ingresa con tu ClaveÚnica' })).toBeTruthy(); }); expect(screen.queryByRole('heading', { name: '¿En qué podemos ayudarte?' })).toBeNull(); expect(api.envios).toHaveLength(0);
  });
  it('un recorrido de otro tipo no se adopta: vuelve a pedir el aviso', async () => {
    Object.assign(api.estado, { existe: true, tipo: 'NNA' }); render(<AdultPage />); await screen.findByRole('radio', { name: /^Acepto/ }); expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('aceptar antes de que termine la apertura conserva el recorrido recién creado', async () => {
    let seguir = () => {}; const espera = new Promise<void>(r => { seguir = r; }); api.estado.antes = async path => { if (path === '/api/formulario/recepcion/capacidades') await espera; return null; };
    navegar(rutaAdulto('manual')); render(<AdultPage />); await aceptar(); await enEtapa('¿En qué podemos ayudarte?'); seguir(); await act(async () => { await espera; }); await new Promise(r => setTimeout(r, 20)); expect(screen.getByRole('heading', { name: '¿En qué podemos ayudarte?' })).toBeTruthy(); expect(api.posts(/recorridos$/)).toHaveLength(1);
  });
  it('tras recargar un registro confirmado incorpora el folio validado y la identidad ClaveÚnica al PDF', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:controlado'); URL.revokeObjectURL = vi.fn(); vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const resumen = adultSummary(registered, { motivo: 'consulta', tema: 'general', 'consulta-confirmada': 'true', 'consulta-general-detalle': 'Consulta sintética', 'adult-region': '13' }, { tipo: 'ADULTO_CU', identidadAutenticada: { run: '12345678-5', nombres: 'NOMBRE CU', apellidos: 'APELLIDO CU' } });
    (resumen.contenido.personas[0] as { autenticada: boolean }).autenticada = true; Object.assign(api.estado, { existe: true, cu: true, tipo: 'ADULTO_CU', recibido: registered, resumen });
    render(<AdultPage modo="cu" />); await screen.findByRole('heading', { name: 'Comunicación registrada' }); expect(screen.getByText('COM-000123')).toBeTruthy(); await pulsar('Descargar comprobante PDF'); await waitFor(() => expect(pdf.models).toHaveLength(1));
    const model = pdf.models[0] as ReceiptDocument; expect(model.folio).toBe('COM-000123'); expect(model.registered).toBe(true); const identity = model.sections.find(section => section.title === 'Identificación')!; expect(identity.rows.map(r => r.value)).toEqual(expect.arrayContaining(['12.345.678-5', 'NOMBRE CU', 'APELLIDO CU']));
    expect(identity.description).toBe('Identidad autenticada con ClaveÚnica.'); expect(model.evidence.map(e => e.kind)).toEqual(['custodia', 'registro']); expect(api.envios).toHaveLength(0);
  });
  it('actualiza automáticamente el ACK restaurado sin repetir el envío y se recupera de un error GET', async () => {
    vi.useFakeTimers(); Object.assign(api.estado, { existe: true, recibido: pending }); await act(async () => { render(<StrictMode><AdultPage /></StrictMode>); }); await act(() => vi.advanceTimersByTimeAsync(10)); expect(screen.getByRole('heading', { name: 'Recibimos tu comunicación' })).toBeTruthy();
    let consultas = 0; api.estado.antes = async path => path.startsWith('/api/formulario/comunicaciones/') && ++consultas === 1 ? respuesta({}, 503) : null;
    await act(() => vi.advanceTimersByTimeAsync(4000)); expect(screen.getByRole('alert').textContent).toContain('No pudimos actualizar el estado'); expect(screen.getByRole('button', { name: 'Descargar evidencia de custodia (JSON)' })).toBeTruthy(); expect(screen.queryByRole('button', { name: /comprobante PDF/ })).toBeNull();
    api.estado.recibido = registered; await act(() => vi.advanceTimersByTimeAsync(4100)); expect(screen.getByText('COM-000123')).toBeTruthy(); expect(screen.getByRole('button', { name: 'Descargar comprobante PDF' })).toBeTruthy(); expect(screen.queryByRole('alert')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(20000)); expect(consultas).toBe(2); expect(api.envios).toHaveLength(0);
  });
});
