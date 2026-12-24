import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pending } from '../comprobante/fixtures.test-utils';
import { AccesoAdulto } from '../inicio/AccesoAdulto';
import { respuesta, simularApi } from '../test/api';
import { enEtapa, pulsar } from '../test/pasos';
import { Aplicacion } from './Aplicacion';
import { navegar } from './rutas';

let api: ReturnType<typeof simularApi>;
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); api = simularApi({ tipo: 'ADULTO_DECLARADO' }); });
const portada = () => screen.findByRole('heading', { name: 'Estamos aquí para escucharte.' });

describe('Portada', () => {
  it('ofrece las dos entradas y los números de emergencia sin esperar al servidor', () => {
    render(<Aplicacion />); expect(screen.getByRole('heading', { name: 'Estamos aquí para escucharte.' })).toBeTruthy(); expect(screen.getByRole('link', { name: /Soy niño, niña o adolescente/ }).getAttribute('href')).toBe('/?vista=formulario-nna');
    expect(screen.getByRole('link', { name: /Soy una persona adulta/ }).getAttribute('href')).toBe('/?vista=formulario-adulto'); expect(screen.getByRole('link', { name: /133/ }).getAttribute('href')).toBe('tel:133'); expect(screen.getByRole('link', { name: /147/ }).getAttribute('href')).toBe('tel:147');
  });
  it('abre cada vista en la misma página', async () => { render(<Aplicacion />); await userEvent.click(screen.getByRole('link', { name: /Soy niño/ })); await enEtapa('¿Qué quieres contarnos?'); expect(window.location.search).toBe('?vista=formulario-nna'); });
  it('explica un ingreso fallido con ClaveÚnica', async () => { navegar('/?auth=failed'); render(<Aplicacion />); expect((await screen.findByRole('alert')).textContent).toContain('No pudimos completar el ingreso con ClaveÚnica'); });
  it('ofrece retomar un recorrido adulto, pero no revela uno de NNA', async () => {
    Object.assign(api.estado, { existe: true, recibido: pending }); const vista = render(<Aplicacion />); await userEvent.click(await screen.findByRole('button', { name: 'Ver comprobante' })); await screen.findByRole('heading', { name: 'Recibimos tu comunicación' }); vista.unmount();
    api.estado.tipo = 'NNA'; navegar('/?vista=inicio'); const previas = api.solicitudes.length; render(<Aplicacion />); await portada(); await waitFor(() => expect(api.solicitudes.slice(previas).some(s => s.path === '/api/formulario/actual')).toBe(true)); await new Promise(r => setTimeout(r, 20)); expect(screen.queryByRole('button', { name: /Ver comprobante|Continuar/ })).toBeNull();
  });
  it('una sesión CU sin recorrido vigente permanece en la portada', async () => { api.estado.cu = true; render(<Aplicacion />); await waitFor(() => expect(api.solicitudes.some(s => s.path === '/api/formulario/actual')).toBe(true)); expect(await portada()).toBeTruthy(); expect(api.posts(/./)).toHaveLength(0); });
  it('en modo certificación no ofrece formularios', async () => {
    api.estado.antes = async path => path === '/api/session' ? respuesta({ authenticated: false, identity: null, environment: 'SANDBOX', loginAvailable: true, certificationMode: true }) : null; render(<Aplicacion />); await screen.findByRole('heading', { name: 'Certificación de ClaveÚnica' }); expect(screen.queryByRole('link', { name: /Soy niño/ })).toBeNull(); expect(api.posts(/./)).toHaveLength(0);
  });
  it('los ajustes de lectura cambian tema y tamaño, y Escape devuelve el foco', async () => {
    render(<Aplicacion />); const boton = screen.getByRole('button', { name: /Lectura/ }); await userEvent.click(boton); await userEvent.click(screen.getByRole('radio', { name: 'Alto contraste' })); expect(document.documentElement.dataset.theme).toBe('contrast');
    for (let i = 0; i < 5; i++) await userEvent.click(screen.getByRole('button', { name: 'Aumentar tamaño de texto' })); expect(document.documentElement.style.getPropertyValue('--escala')).toBe('1.3'); expect(Object.keys(localStorage).sort()).toEqual(['siger:font-scale', 'siger:theme']);
    await userEvent.keyboard('{Escape}'); expect(screen.queryByRole('radio', { name: 'Alto contraste' })).toBeNull(); expect(document.activeElement).toBe(boton);
  });
});
describe('Aviso y forma de ingreso adulto', () => {
  const montar = () => { const ir = vi.fn(), aceptada = vi.fn(); render(<AccesoAdulto onAceptada={aceptada} ir={ir} />); return { ir, aceptada }; };
  const aceptar = () => userEvent.click(screen.getByRole('radio', { name: /^Acepto/ }));
  it('ClaveÚnica registra el aviso y dirige al inicio OAuth oficial, sin inventar autenticación', async () => {
    const { ir, aceptada } = montar(); expect(screen.queryByRole('link', { name: 'Iniciar sesión con ClaveÚnica' })).toBeNull(); await aceptar(); const boton = screen.getByRole('link', { name: 'Iniciar sesión con ClaveÚnica' }); expect(boton.getAttribute('href')).toBe('/oauth2/authorization/claveunica'); expect(boton.className).toBe('btn-cu');
    await userEvent.click(boton); await waitFor(() => expect(ir).toHaveBeenCalledExactlyOnceWith('/oauth2/authorization/claveunica')); expect(api.posts(/recorridos$/).map(s => s.body)).toEqual([{ tipo: 'ADULTO_CU', avisoVersion: 'ADULTO_LAB_1', aceptaCanalDigital: true }]); expect(aceptada).not.toHaveBeenCalled(); expect({ ...sessionStorage }).toEqual({ 'ddn:ingreso-cu': '1' });
  });
  it('sin ClaveÚnica registra la aceptación y el tipo declarado', async () => { const { aceptada } = montar(); await aceptar(); await pulsar('No tengo ClaveÚnica'); await waitFor(() => expect(aceptada).toHaveBeenCalledOnce()); expect(api.posts(/recorridos$/).map(s => s.body)).toEqual([{ tipo: 'ADULTO_DECLARADO', avisoVersion: 'ADULTO_LAB_1', aceptaCanalDigital: true }]); });
  it('no fabrica un ingreso cuando el servicio o ClaveÚnica están cerrados', async () => {
    Object.assign(api.estado, { disponible: false }); const { aceptada, ir } = montar(); await aceptar(); await pulsar('No tengo ClaveÚnica'); expect(await screen.findByText('Este acceso está temporalmente cerrado. Inténtalo nuevamente más tarde.')).toBeTruthy(); Object.assign(api.estado, { disponible: true, ingresoCu: false });
    await userEvent.click(screen.getByRole('link', { name: 'Iniciar sesión con ClaveÚnica' })); expect(await screen.findByRole('alert')).toBeTruthy(); expect(api.posts(/./)).toHaveLength(0); expect(aceptada).not.toHaveBeenCalled(); expect(ir).not.toHaveBeenCalled();
  });
  it('distingue el límite antiabuso de un cierre del servicio', async () => {
    api.estado.antes = async (path, method) => method === 'POST' && path.endsWith('/recorridos') ? respuesta({}, 429) : null; montar(); await aceptar(); await pulsar('No tengo ClaveÚnica'); expect(await screen.findByText(/Se iniciaron muchos formularios desde esta conexión/)).toBeTruthy(); expect(screen.queryByText(/temporalmente cerrado/)).toBeNull();
  });
  it('al rechazar ofrece otros canales sin crear nada y permite cambiar la respuesta', async () => {
    montar(); await userEvent.click(screen.getByRole('radio', { name: /^No acepto/ })); expect(screen.getByRole('heading', { name: 'Otras formas de comunicarte' })).toBeTruthy(); expect(screen.getByRole('link', { name: /Atención de usuarios/ }).getAttribute('href')).toBe('tel:+56224979602'); expect(screen.queryByRole('button', { name: 'No tengo ClaveÚnica' })).toBeNull();
    await aceptar(); expect(screen.queryByRole('heading', { name: 'Otras formas de comunicarte' })).toBeNull(); expect(api.solicitudes).toHaveLength(0); expect(Object.keys(localStorage)).toEqual([]);
  });
});
