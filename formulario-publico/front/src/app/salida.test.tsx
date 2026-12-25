import { render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCsrf, getSession } from '../api';
import { getReceptionCapabilities } from '../formulario/submission';
import { respuesta, simularApi } from '../test/api';
import { concluirSalida, salidaPendiente } from './cierre';
import { SITIO_NEUTRO, alSalir, salirRapido, terminarSesion } from './salida';
import { useSalidaProtegida } from './useSalidaProtegida';

let api: ReturnType<typeof simularApi>;
beforeEach(() => { api = simularApi(); });
afterEach(() => { document.documentElement.classList.remove('saliendo'); alSalir(null); vi.restoreAllMocks(); });
const cierres = () => api.posts(/^\/auth\/logout$/).length;
const sinConexion = async () => { throw new TypeError('Failed to fetch'); };
const salir = () => { const replace = vi.fn(); salirRapido({ replace }); return replace; };

describe('Salir rápido', () => {
  it('vacía la página, interrumpe lo que estaba en curso, cierra la sesión y reemplaza la entrada sin preguntar', async () => {
    const interrumpida = vi.fn();
    function Formulario() { useEffect(() => interrumpida, []); return <><textarea defaultValue="Algo privado" />{useSalidaProtegida(true)}</>; }
    const vista = render(<Formulario />); alSalir(vista.unmount); await getCsrf();
    const replace = salir(), alCerrar = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(alCerrar);
    expect(replace).toHaveBeenCalledExactlyOnceWith(SITIO_NEUTRO); expect(document.body.childElementCount).toBe(0); expect(interrumpida).toHaveBeenCalledOnce(); expect(alCerrar.defaultPrevented).toBe(false); expect(document.title).toBe('Nueva pestaña');
    await waitFor(() => expect(salidaPendiente()).toBeNull()); expect(cierres()).toBe(1);
    expect(window.fetch).toHaveBeenLastCalledWith('/auth/logout', expect.objectContaining({ method: 'POST', redirect: 'manual', keepalive: true, headers: { 'X-CSRF-TOKEN': 'csrf-controlado' } }));
  });
  it('«Atrás» mientras el sitio neutro todavía carga no detiene la salida', () => {
    const replace = salir(); window.dispatchEvent(new PopStateEvent('popstate')); expect(replace.mock.calls).toEqual([[SITIO_NEUTRO], [SITIO_NEUTRO]]);
  });
  it('aunque la aplicación falle al retirarse, vacía la página y sale igual', () => {
    render(<p>Algo privado</p>); alSalir(() => { throw new Error('Falla controlada'); });
    const replace = vi.fn(); expect(() => salirRapido({ replace })).toThrow('Falla controlada'); expect(replace).toHaveBeenCalledWith(SITIO_NEUTRO); expect(document.body.childElementCount).toBe(0);
  });
  it('sin conexión sale igual, y ninguna solicitud posterior se atiende antes de cerrar la sesión', async () => {
    await getCsrf(); api.estado.antes = sinConexion; expect(salir()).toHaveBeenCalledOnce(); await Promise.resolve(); expect(salidaPendiente()).toBe('sitio');
    // Sigue sin red: la solicitud falla y nada se muestra.
    await expect(getReceptionCapabilities()).rejects.toThrow(); expect(salidaPendiente()).toBe('sitio');
    api.estado.antes = async () => null; api.solicitudes.length = 0; await Promise.all([getReceptionCapabilities(), getReceptionCapabilities()]);
    expect(api.solicitudes.map(s => s.path)).toEqual(['/api/session', '/api/csrf', '/auth/logout', '/api/session', ...Array(2).fill('/api/formulario/recepcion/capacidades')]); expect(salidaPendiente()).toBeNull();
  });
  it('sin token todavía no espera a la red: el cierre queda pendiente', () => { expect(salir()).toHaveBeenCalledOnce(); expect(cierres()).toBe(0); expect(salidaPendiente()).toBe('sitio'); });
  it('un cierre rechazado por el servidor no se da por hecho', async () => {
    salir(); api.estado.antes = async path => path === '/auth/logout' ? respuesta({}, 503) : null; await expect(concluirSalida()).rejects.toThrow(); expect(salidaPendiente()).toBe('sitio');
  });
  it('con ClaveÚnica, al volver completa también el cierre oficial antes de mostrar nada', async () => {
    api.estado.cu = true; await getSession(); await getCsrf(); salir(); await waitFor(() => expect(cierres()).toBe(1)); expect(salidaPendiente()).toBe('claveunica');
    const enviado: string[] = []; vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) { enviado.push(`${this.method} ${this.getAttribute('action')} ${new FormData(this).get('_csrf')}`); });
    const respondida = vi.fn(); void getReceptionCapabilities().then(respondida); await waitFor(() => expect(enviado).toEqual(['post /auth/logout csrf-controlado'])); expect(respondida).not.toHaveBeenCalled(); expect(salidaPendiente()).toBe('sitio');
  });
  it('«Terminar» sin conexión deja pendiente el cierre', async () => { await terminarSesion(); expect(cierres()).toBe(1); expect(salidaPendiente()).toBeNull(); api.estado.antes = sinConexion; await terminarSesion(); expect(salidaPendiente()).toBe('sitio'); expect(screen.queryByRole('dialog')).toBeNull(); });
});
