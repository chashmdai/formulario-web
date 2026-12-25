import { createContext, useContext, useSyncExternalStore } from 'react';
import type { FormErrors, FormValues } from './nnaRules';

/**
 * Estado del formulario fuera de React: cada campo se suscribe solo a su valor y a su error, de modo que escribir
 * en uno no vuelve a renderizar los demás. Vive en memoria mientras la vista está abierta; nunca se almacena.
 */
export interface Formulario {
  leer: () => { valores: FormValues; errores: FormErrors };
  suscribir: (oyente: () => void) => () => void;
  cambiar: (id: string, valor: string) => void;
  transformar: (cambio: (valores: FormValues) => Record<string, string>) => void;
  informar: (errores: FormErrors) => void;
  /** Agrega el problema de un solo campo o lo retira si el mensaje está vacío. */
  avisar: (id: string, mensaje: string) => void;
}
/** Consecuencias de un cambio (por ejemplo, limpiar la comuna al cambiar la región). */
type Reaccion = (id: string, valor: string, anteriores: FormValues) => Record<string, string>;

/** `resuelve`: problemas de un grupo que quedan atendidos al escribir en uno de sus campos. */
export function crearFormulario(reaccion: Reaccion = () => ({}), resuelve: (id: string) => string[] = () => []): Formulario {
  let estado: { valores: FormValues; errores: FormErrors } = { valores: {}, errores: {} };
  const oyentes = new Set<() => void>();
  const publicar = (siguiente: typeof estado) => { estado = siguiente; oyentes.forEach(oyente => oyente()); };
  const sin = (errores: FormErrors, ids: string[]) => ids.some(id => id in errores) ? Object.fromEntries(Object.entries(errores).filter(([id]) => !ids.includes(id))) : errores;
  return {
    leer: () => estado,
    suscribir: oyente => { oyentes.add(oyente); return () => { oyentes.delete(oyente); }; },
    cambiar(id, valor) {
      const cambios = { [id]: valor, ...reaccion(id, valor, estado.valores) };
      publicar({ valores: { ...estado.valores, ...cambios }, errores: sin(estado.errores, [...Object.keys(cambios), ...resuelve(id)]) });
    },
    transformar: cambio => publicar({ ...estado, valores: cambio(estado.valores) }),
    informar: errores => publicar({ ...estado, errores }),
    avisar: (id, mensaje) => publicar({ ...estado, errores: mensaje ? { ...estado.errores, [id]: mensaje } : sin(estado.errores, [id]) }),
  };
}

export interface ContextoFormulario {
  formulario: Formulario;
  obligatorios: (valores: FormValues) => readonly string[];
  largo: (id: string) => number;
  /** Mientras se guarda o envía, los campos conservan su contenido pero no admiten cambios. */
  bloqueado: boolean;
}
export const Contexto = createContext<ContextoFormulario | null>(null);
export function useFormulario(): ContextoFormulario {
  const contexto = useContext(Contexto);
  if (!contexto) throw new Error('Campo fuera de un formulario');
  return contexto;
}
/** El selector debe devolver un valor primitivo o una referencia estable. */
export function useSeleccion<T>(formulario: Formulario, seleccion: (estado: ReturnType<Formulario['leer']>) => T): T {
  return useSyncExternalStore(formulario.suscribir, () => seleccion(formulario.leer()));
}
export const useValor = (id: string) => useSeleccion(useFormulario().formulario, estado => estado.valores[id] || '');

export function useCampo(id: string) {
  const { formulario, obligatorios, largo, bloqueado } = useFormulario();
  return {
    valor: useSeleccion(formulario, estado => estado.valores[id] || ''),
    error: useSeleccion(formulario, estado => estado.errores[id] || ''),
    obligatorio: useSeleccion(formulario, estado => obligatorios(estado.valores).includes(id)),
    cambiar: (valor: string) => formulario.cambiar(id, valor),
    largo: largo(id), bloqueado,
  };
}
