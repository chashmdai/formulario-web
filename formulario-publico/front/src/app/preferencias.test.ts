import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reiniciarPreferencias, usePreferencias } from './preferencias';

function system(matches: Record<string, boolean>) {
  vi.stubGlobal('matchMedia', (media: string) => ({matches: !!matches[media], media, addEventListener: vi.fn(), removeEventListener: vi.fn()}));
}
beforeEach(() => reiniciarPreferencias());
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); delete document.documentElement.dataset.theme; });

/** Lee lo guardado y el sistema como en una carga nueva. */
function montar() { reiniciarPreferencias(); return renderHook(() => usePreferencias()); }

describe('preferencias visuales', () => {
  it('usa el modo claro por defecto aunque el sistema esté en modo oscuro, sin guardar una elección', () => {
    system({'(prefers-color-scheme: dark)': true});
    const {result} = montar();
    expect(result.current.tema).toBe('light');expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('siger:theme')).toBeNull();
  });
  it('respeta el modo oscuro solo cuando la persona lo eligió y guardó', () => {
    localStorage.setItem('siger:theme', 'dark');system({});
    expect(montar().result.current.tema).toBe('dark');
  });
  it('prioriza alto contraste del sistema y respeta una elección explícita posterior', () => {
    system({'(prefers-contrast: more)': true, '(prefers-color-scheme: dark)': true});
    const {result} = montar();
    expect(result.current.tema).toBe('contrast');
    act(() => result.current.elegirTema('light'));
    expect(result.current.tema).toBe('light');expect(localStorage.getItem('siger:theme')).toBe('light');
  });
  it('una elección guardada prevalece sobre el sistema', () => {
    localStorage.setItem('siger:theme', 'contrast');system({'(prefers-color-scheme: dark)': true});
    expect(montar().result.current.tema).toBe('contrast');
  });
  it('acota el tamaño del texto y guarda solo preferencias visuales', () => {
    system({});const {result} = montar();
    for (let i = 0; i < 5; i++) act(() => result.current.ajustarEscala(10));
    expect(result.current.escala).toBe(130);expect(document.documentElement.style.getPropertyValue('--escala')).toBe('1.3');
    act(() => result.current.ajustarEscala(-10));expect(localStorage.getItem('siger:font-scale')).toBe('1.2');
    expect(Object.keys(localStorage)).toEqual(['siger:font-scale']);
  });
});
