import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AntecedentesPage, { NO_DISPONIBLE_TEXTO } from './AntecedentesPage';
import * as api from './api';
import type { VistaAntecedentes } from './api';

vi.mock('./api', () => ({ canjear: vi.fn(), consultarEstado: vi.fn(), aportar: vi.fn() }));
vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), getCsrf: vi.fn().mockResolvedValue({ token: 't', headerName: 'X-CSRF-TOKEN', parameterName: '_csrf' }) }));
vi.mock('../ui/MediaAttachments', () => ({ MediaAttachments: ({ control }: { control: { journey: string } }) => <p>Adjuntos del recorrido {control.journey}</p> }));

const TOKEN = 'eptkMmcq6qgM_tRZkuEJJhF5jZspeaLvNmp29ZhLrqs';
const session = { authenticated: false, identity: null, environment: 'SANDBOX', loginAvailable: true };
const solo = (estado: VistaAntecedentes['estado']): VistaAntecedentes => ({ estado, textoSolicitado: null, folioSiger: null, venceEn: null, recorrido: null, avisoVersion: null, comprobante: null });
const lista: VistaAntecedentes = { estado: 'LISTA', textoSolicitado: 'Copia sintética del certificado.', folioSiger: 'COMA-123', venceEn: '2026-12-14T02:59:59Z', recorrido: '11111111-1111-4111-8111-111111111111', avisoVersion: 'ADULTO_1', comprobante: null };

describe('Aporte de antecedentes complementarios', () => {
  beforeEach(() => {
    vi.mocked(api.canjear).mockReset(); vi.mocked(api.consultarEstado).mockReset(); vi.mocked(api.aportar).mockReset();
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    window.history.replaceState(null, '', '/antecedentes');
  });

  it('retira el token de la dirección antes de cualquier solicitud y lo canjea solo en el cuerpo', async () => {
    window.history.replaceState(null, '', '/antecedentes#' + TOKEN);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    vi.mocked(api.canjear).mockImplementation(async () => { expect(window.location.hash).toBe(''); expect(window.location.href).not.toContain(TOKEN); });
    vi.mocked(api.consultarEstado).mockResolvedValue(solo('REQUIERE_CLAVEUNICA'));
    render(<AntecedentesPage initialSession={session} />);
    await screen.findByRole('heading', { name: 'Ingresa con tu ClaveÚnica' });
    expect(api.canjear).toHaveBeenCalledWith(TOKEN);
    expect(window.location.href).not.toContain(TOKEN);
    for (const call of fetchSpy.mock.calls) expect(String(call[0])).not.toContain(TOKEN);
    expect(screen.getByRole('link', { name: 'Iniciar sesión con ClaveÚnica' }).getAttribute('href')).toBe('/oauth2/authorization/claveunica');
    fetchSpy.mockRestore();
  });

  it('sin enlace no canjea y orienta a abrir el correo', async () => {
    vi.mocked(api.consultarEstado).mockResolvedValue(solo('SIN_ENLACE'));
    render(<AntecedentesPage initialSession={session} />);
    await screen.findByRole('heading', { name: 'Abre el enlace de tu correo' });
    expect(api.canjear).not.toHaveBeenCalled();
  });

  it('un enlace no disponible muestra siempre el mismo mensaje, sin lo solicitado ni el folio', async () => {
    vi.mocked(api.consultarEstado).mockResolvedValue(solo('NO_DISPONIBLE'));
    render(<AntecedentesPage initialSession={{ ...session, authenticated: true }} />);
    expect(await screen.findByText(NO_DISPONIBLE_TEXTO)).toBeTruthy();
    expect(screen.queryByText(/COMA-/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enviar antecedentes' })).toBeNull();
  });

  it('con la solicitud lista exige texto o archivo, pide el aviso de privacidad y muestra el comprobante', async () => {
    vi.mocked(api.consultarEstado).mockResolvedValue(lista);
    vi.mocked(api.aportar).mockResolvedValue({ ...solo('ENTREGADA'), comprobante: { id: lista.recorrido!, estado: 'PENDIENTE_REGISTRO_SIGER', recibidaEn: '2026-12-01T15:30:00Z', adjuntos: 0, conTexto: true } });
    const user = userEvent.setup();
    render(<AntecedentesPage initialSession={{ ...session, authenticated: true }} />);
    expect(await screen.findByText('Copia sintética del certificado.')).toBeTruthy();
    expect(screen.getByText('COMA-123')).toBeTruthy();
    expect(screen.getByText('13-12-2026 a las 23:59 horas')).toBeTruthy();
    expect(screen.getByText('Adjuntos del recorrido ' + lista.recorrido)).toBeTruthy();
    const send = screen.getByRole('button', { name: 'Enviar antecedentes' });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText(/Tus antecedentes/), '  Adjunto lo solicitado.  ');
    expect((send as HTMLButtonElement).disabled).toBe(false);
    await user.click(send);
    expect((await screen.findByRole('button', { name: 'Aceptar y enviar' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('radio', { name: /^Acepto/ }));
    await user.click(screen.getByRole('button', { name: 'Aceptar y enviar' }));
    await screen.findByRole('heading', { name: /Recibimos tus antecedentes/ });
    expect(api.aportar).toHaveBeenCalledWith('Adjunto lo solicitado.', 'ADULTO_1');
    expect(screen.getByText(lista.recorrido!)).toBeTruthy();
    expect(screen.getByText('Recibido; pendiente de registro por la Defensoría')).toBeTruthy();
  });

  it('un rechazo del envío conserva lo escrito y no muestra códigos', async () => {
    vi.mocked(api.consultarEstado).mockResolvedValue(lista);
    const { ApiError } = await import('../api');
    vi.mocked(api.aportar).mockRejectedValue(new ApiError(503));
    const user = userEvent.setup();
    render(<AntecedentesPage initialSession={{ ...session, authenticated: true }} />);
    await user.type(await screen.findByLabelText(/Tus antecedentes/), 'Texto sintético');
    await user.click(screen.getByRole('button', { name: 'Enviar antecedentes' }));
    expect((await screen.findByRole('button', { name: 'Aceptar y enviar' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('radio', { name: /^Acepto/ }));
    await user.click(screen.getByRole('button', { name: 'Aceptar y enviar' }));
    await waitFor(() => expect(screen.getAllByRole('alert').some(a => a.textContent?.includes('No pudimos enviar tus antecedentes'))).toBe(true));
    expect((screen.getByLabelText(/Tus antecedentes/) as HTMLTextAreaElement).value).toBe('Texto sintético');
    expect(document.body.textContent).not.toMatch(/503|ApiError/);
  });
});
