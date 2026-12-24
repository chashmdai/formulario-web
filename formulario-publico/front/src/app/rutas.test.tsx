import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RUTA_INICIO, RUTA_NNA, cerrarPasos, interpretar, navegar, registrarPaso, salirHacia, useDireccion, usePasoRegistrado, volverAlPaso } from './rutas';
import { SITIO_NEUTRO, salirRapido, terminarSesion } from './salida';
import { useSalidaProtegida } from './useSalidaProtegida';

function Muestra({ sucio = false }: { sucio?: boolean }) {
  const dialogo = useSalidaProtegida(sucio);
  return <><output data-testid="url">{useDireccion()}</output><output data-testid="paso">{usePasoRegistrado() ?? 'ninguno'}</output><button onClick={() => salirHacia(RUTA_INICIO)}>Salir</button>{dialogo}</>;
}
const url = () => screen.getByTestId('url').textContent, paso = () => screen.getByTestId('paso').textContent;
const cierre = () => { const evento = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(evento); return evento.defaultPrevented; };

describe('Direcciones', () => {
  it('conserva las que usan el backend y ClaveÚnica', () => {
    expect(interpretar('/', '').vista).toBe('raiz'); expect(interpretar('/', '?auth=failed').vista).toBe('raiz');
    expect(interpretar('/', '?vista=inicio').vista).toBe('inicio'); expect(interpretar('/', '?vista=formulario-nna').vista).toBe('nna');
    expect(interpretar('/', '?vista=formulario-adulto&modo=cu')).toMatchObject({ vista: 'adulto', modo: 'cu' }); expect(interpretar('/', '?vista=formulario-adulto&modo=otro').modo).toBeUndefined();
    expect(interpretar('/antecedentes', '').vista).toBe('antecedentes'); expect(interpretar('/', '?formulario=nna').vista).toBe('provisional');
  });
});
describe('Historial y salida protegida', () => {
  it('«Atrás» vuelve al paso anterior y luego a la portada, sin datos en la dirección', async () => {
    render(<Muestra />); act(() => { navegar(RUTA_INICIO, { reemplazar: true }); navegar(RUTA_NNA); registrarPaso('relato', { reemplazar: true }); registrarPaso('sobre-ti'); });
    expect(paso()).toBe('sobre-ti'); expect(url()).toBe(RUTA_NNA);
    act(() => window.history.back()); await waitFor(() => expect(paso()).toBe('relato')); expect(url()).toBe(RUTA_NNA);
    act(() => registrarPaso('sobre-ti')); act(() => volverAlPaso('relato')); await waitFor(() => expect(paso()).toBe('relato'));
    act(() => window.history.back()); await waitFor(() => expect(url()).toBe(RUTA_INICIO));
  });
  it('con cambios sin enviar pregunta antes de salir, también con «Atrás», y seguir conserva la vista', async () => {
    render(<Muestra sucio />); act(() => { navegar(RUTA_INICIO, { reemplazar: true }); navegar(RUTA_NNA); registrarPaso('relato', { reemplazar: true }); });
    act(() => window.history.back()); await screen.findByRole('dialog', { name: '¿Quieres volver al inicio?' }); expect(url()).toBe(RUTA_NNA);
    await userEvent.click(screen.getByRole('button', { name: 'Seguir completando' })); expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(window.location.search).toBe('?vista=formulario-nna')); expect(paso()).toBe('relato');
    await userEvent.click(screen.getByRole('button', { name: 'Salir' })); await userEvent.click(await screen.findByRole('button', { name: 'Volver al inicio' })); expect(url()).toBe(RUTA_INICIO);
  });
  it('advierte cierre o recarga solo cuando hay información sin enviar', () => {
    const vista = render(<Muestra />); expect(cierre()).toBe(false);
    vista.rerender(<Muestra sucio />); expect(cierre()).toBe(true);
    vista.rerender(<Muestra />); expect(cierre()).toBe(false); vista.rerender(<Muestra sucio />); vista.unmount(); expect(cierre()).toBe(false);
  });
  it('un formulario cerrado no deja sus pasos en el historial', async () => {
    render(<Muestra />); act(() => { navegar(RUTA_INICIO, { reemplazar: true }); navegar(RUTA_NNA); registrarPaso('relato', { reemplazar: true }); registrarPaso('sobre-ti'); registrarPaso('contacto'); });
    act(() => cerrarPasos(RUTA_NNA)); await waitFor(() => expect(paso()).toBe('ninguno')); expect(url()).toBe(RUTA_NNA);
    act(() => window.history.back()); await waitFor(() => expect(url()).toBe(RUTA_INICIO));
  });
});
describe('Salir rápido', () => {
  it('oculta la página, cierra la sesión sin seguir la redirección y reemplaza la entrada, sin preguntar', async () => {
    render(<Muestra sucio />);
    const solicitudes = vi.spyOn(window, 'fetch').mockImplementation(async entrada => new Response(JSON.stringify(String(entrada) === '/api/csrf' ? { token: 't', parameterName: '_csrf', headerName: 'X-CSRF-TOKEN' } : {}), { status: 200 }));
    await terminarSesion(); expect(solicitudes).toHaveBeenLastCalledWith('/auth/logout', expect.objectContaining({ method: 'POST', redirect: 'manual', keepalive: true, headers: { 'X-CSRF-TOKEN': 't' } }));
    const replace = vi.fn(); salirRapido({ replace });
    expect(replace).toHaveBeenCalledExactlyOnceWith(SITIO_NEUTRO); expect(document.documentElement.classList.contains('saliendo')).toBe(true); expect(cierre()).toBe(false);
    document.documentElement.classList.remove('saliendo');
  });
});
