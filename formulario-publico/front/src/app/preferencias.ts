import { useCallback, useSyncExternalStore } from 'react';

/** Exclusivamente preferencias visuales: nunca identidad, captura ni comprobantes. */
export const TEMAS = ['light', 'dark', 'contrast'] as const;
export type Tema = typeof TEMAS[number];
export const ESCALA = { minima: 100, maxima: 130, paso: 10 } as const;
/** `--fondo` de cada tema: la barra del navegador en el teléfono continúa la página. */
const FONDO: Record<Tema, string> = { light: '#ffffff', dark: '#19171c', contrast: '#000000' };
const CLAVE_TEMA = 'siger:theme', CLAVE_ESCALA = 'siger:font-scale';

function leer(clave: string): string | null { try { return localStorage.getItem(clave); } catch { return null; } }
function guardar(clave: string, valor: string) { try { localStorage.setItem(clave, valor); } catch { /* Preferencias opcionales. */ } }
function consulta(media: string): boolean { try { return typeof window.matchMedia === 'function' && window.matchMedia(media).matches; } catch { return false; } }
const esTema = (valor: string | null): valor is Tema => TEMAS.includes(valor as Tema);
const acotar = (valor: number) => Math.min(ESCALA.maxima, Math.max(ESCALA.minima, valor));

/** Sin elección explícita: modo claro institucional; solo el alto contraste del sistema se adopta automáticamente. */
export function temaDelSistema(): Tema { return consulta('(prefers-contrast: more)') || consulta('(forced-colors: active)') ? 'contrast' : 'light'; }

interface Preferencias { tema: Tema; escala: number }
function cargar(): Preferencias {
  const tema = leer(CLAVE_TEMA), escala = Number(leer(CLAVE_ESCALA) || 1);
  return { tema: esTema(tema) ? tema : temaDelSistema(), escala: Number.isFinite(escala) ? acotar(Math.round(escala * 100)) : 100 };
}
let vigente: Preferencias | null = null;
const oyentes = new Set<() => void>();
const actual = () => vigente ??= cargar();
/** Aplica las preferencias al documento; se ejecuta antes del primer render para no destellar otro tema. */
export function aplicarPreferencias(valor: Preferencias = actual()) {
  document.documentElement.dataset.theme = valor.tema;
  document.documentElement.style.setProperty('--escala', String(valor.escala / 100));
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')?.setAttribute('content', FONDO[valor.tema]);
}
function cambiar(parcial: Partial<Preferencias>) {
  vigente = { ...actual(), ...parcial };
  aplicarPreferencias(vigente); oyentes.forEach(oyente => oyente());
}
/** Vuelve a leer lo guardado (primer arranque y pruebas). */
export function reiniciarPreferencias() { vigente = null; aplicarPreferencias(); oyentes.forEach(oyente => oyente()); }

function suscribir(oyente: () => void) {
  oyentes.add(oyente);
  const listas = typeof window.matchMedia === 'function' ? ['(prefers-contrast: more)', '(forced-colors: active)'].map(m => window.matchMedia(m)) : [];
  const alCambiar = () => { if (!esTema(leer(CLAVE_TEMA))) cambiar({ tema: temaDelSistema() }); };
  listas.forEach(lista => lista.addEventListener?.('change', alCambiar));
  return () => { oyentes.delete(oyente); listas.forEach(lista => lista.removeEventListener?.('change', alCambiar)); };
}
const inicial: Preferencias = { tema: 'light', escala: 100 };
export function usePreferencias() {
  const { tema, escala } = useSyncExternalStore(suscribir, actual, () => inicial);
  const elegirTema = useCallback((valor: string) => { const siguiente = esTema(valor) ? valor : 'light'; guardar(CLAVE_TEMA, siguiente); cambiar({ tema: siguiente }); }, []);
  const ajustarEscala = useCallback((delta: number) => { const siguiente = acotar(actual().escala + delta); guardar(CLAVE_ESCALA, String(siguiente / 100)); cambiar({ escala: siguiente }); }, []);
  return { tema, escala, elegirTema, ajustarEscala };
}
